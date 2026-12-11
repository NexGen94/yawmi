#!/bin/sh
# One backup run (W16, E). Daily from scheduler.sh; also by hand:
#   docker exec <container> /bin/sh /opt/yawmi-backup/backup.sh
#
# 0. one run at a time: a lock folder under YAWMI_TMP (a second run, say the manual one of RUNBOOK
#    step 13 while the schedule is running, refuses and touches nothing);
# 1. refuse without a recipient: this job never writes an unencrypted backup;
# 2. pg_dump of schema yawmi only (never the other product's schema), into a scratch folder under
#    YAWMI_TMP (a tmpfs in the container);
# 3. restore test BEFORE encryption: restore into a scratch database and compare per-table counts
#    with the dump's own (counted in the dump, so a row the API writes while the job runs is not a
#    difference), drop it; a mismatch raises alert=restore_check_failed and keeps no file;
# 4. age -r <public key> into the volume; the plaintext is removed on every way out (trap);
# 5. write the fingerprint (.sha256) and the counts (.counts, the dump's); keep the newest
#    YAWMI_BACKUP_KEEP (at least 1) by the date and time in the name, never by modification time;
# 6. the off-server hook: rclone copy to YAWMI_BACKUP_REMOTE and prune it after
#    YAWMI_BACKUP_REMOTE_KEEP_DAYS; with no remote the run still succeeds locally and raises
#    alert=offsite_missing every time.
# Any failure raises alert=backup_failed. An alert is a line `alert=<kind>` on stderr and, when
# YAWMI_ALERT_WEBHOOK_FILE holds an https URL, a POST of {"kind","time"} and nothing else.
#
# Env (names only): PGHOST, PGUSER (the operator role), YAWMI_ADMIN_PW_FILE (default
# /run/raqib/admin_pw), YAWMI_DB_NAME (yawmi), YAWMI_BACKUP_DIR (/backups), YAWMI_TMP (/tmp),
# YAWMI_BACKUP_AGE_RECIPIENT (required, a public key), YAWMI_BACKUP_KEEP (14),
# YAWMI_BACKUP_REMOTE, YAWMI_BACKUP_REMOTE_KEEP_DAYS (56, at least 1), RCLONE_CONFIG,
# YAWMI_ALERT_WEBHOOK_FILE.
set -u
umask 077

DB="${YAWMI_DB_NAME:-yawmi}"
DIR="${YAWMI_BACKUP_DIR:-/backups}"
TMPROOT="${YAWMI_TMP:-/tmp}"
KEEP="${YAWMI_BACKUP_KEEP:-14}"
REMOTE_KEEP_DAYS="${YAWMI_BACKUP_REMOTE_KEEP_DAYS:-56}"
CHECK_DB=yawmi_restore_check
LOCK="$TMPROOT/yawmi-backup.lock"
locked=0
work=""
partial=""

alert() {
    echo "alert=$1" >&2
    hook="${YAWMI_ALERT_WEBHOOK_FILE:-}"
    [ -n "$hook" ] && [ -e "$hook" ] || return 0
    # the job is uid 70: a file the owner left to root with mode 0600 is there but unreadable, and
    # the alert must not vanish without a word (RUNBOOK step 18 hands the file to 70:70)
    url=$(cat "$hook" 2> /dev/null) || {
        echo "yawmi-backup: the alert webhook file could not be read by uid $(id -u)" >&2
        return 0
    }
    case "$url" in
        https://*) ;;
        *)
            echo "yawmi-backup: the alert webhook file does not hold an https URL" >&2
            return 0
            ;;
    esac
    body="{\"kind\":\"$1\",\"time\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"}"
    # the URL carries a token: curl reads it from stdin (-K -), so it is never in a command line
    printf 'url = "%s"\n' "$url" | curl -sS -m 10 -K - -H 'Content-Type: application/json' -d "$body" -o /dev/null > /dev/null 2>&1 \
        || echo "yawmi-backup: the alert could not be delivered" >&2
}

cleanup() {
    [ -z "$partial" ] || rm -f "$partial"
    [ -z "$work" ] || rm -rf "$work"
    # only the run that holds the lock touches the scratch database or the lock: a refused second
    # run must not drop the copy the first one is checking
    [ "$locked" = 1 ] || return 0
    if [ -n "${PGPASSWORD:-}" ]; then
        psql -d "$DB" --no-psqlrc -q -c "DROP DATABASE IF EXISTS $CHECK_DB WITH (FORCE)" > /dev/null 2>&1 || true
    fi
    rm -rf "$LOCK"
}
trap cleanup EXIT

fail() {
    echo "yawmi-backup: $2" >&2
    alert "$1"
    exit 1
}

case "${YAWMI_BACKUP_AGE_RECIPIENT:-}" in
    age1* | ssh-*) ;;
    *) fail backup_failed "YAWMI_BACKUP_AGE_RECIPIENT is not set to a public key: refusing to run (no backup is ever written unencrypted)" ;;
esac
case "$KEEP" in
    '' | *[!0-9]*) fail backup_failed "YAWMI_BACKUP_KEEP must be a number" ;;
    *) ;;
esac
case "$REMOTE_KEEP_DAYS" in
    '' | *[!0-9]*) fail backup_failed "YAWMI_BACKUP_REMOTE_KEEP_DAYS must be a number" ;;
    *) ;;
esac
# 0 would pass the checks above and then delete every local backup (the one just written too) or
# prune every off-server copy, and the run would still print ok
[ "$KEEP" -ge 1 ] 2> /dev/null || fail backup_failed "YAWMI_BACKUP_KEEP must be at least 1"
[ "$REMOTE_KEEP_DAYS" -ge 1 ] 2> /dev/null || fail backup_failed "YAWMI_BACKUP_REMOTE_KEEP_DAYS must be at least 1"

# the job is uid 70 (deploy/backup/Dockerfile): a volume still owned by root cannot be written, and
# that is said here, before a lock, a dump or a scratch database exists (RUNBOOK step 12)
{ [ -d "$DIR" ] && [ -w "$DIR" ]; } || fail backup_failed "$DIR is not a folder this user can write (uid $(id -u)): the volume must belong to 70:70, see RUNBOOK step 12"

# one run at a time (the scratch database has one name). A lock whose run is gone (killed before
# its trap ran) is taken over.
if ! mkdir "$LOCK" 2> /dev/null; then
    holder=$(cat "$LOCK/pid" 2> /dev/null || true)
    if [ -z "$holder" ] || kill -0 "$holder" 2> /dev/null; then
        fail backup_failed "another run is in progress: nothing was changed"
    fi
    rm -rf "$LOCK"
    mkdir "$LOCK" 2> /dev/null || fail backup_failed "another run is in progress: nothing was changed"
fi
locked=1
echo "$$" > "$LOCK/pid"

PGPASSWORD="$(cat "${YAWMI_ADMIN_PW_FILE:-/run/raqib/admin_pw}")" || fail backup_failed "the operator password file is unreadable"
export PGPASSWORD
# (tr: a psql built for Windows ends its lines with CR; on Linux it removes nothing)
q() {
    out=$(psql -d "$1" -v ON_ERROR_STOP=1 -v VERBOSITY=terse --no-psqlrc -At -c "$2") || return 1
    printf '%s\n' "$out" | tr -d '\r'
}

n=0
until pg_isready -q; do
    n=$((n + 1))
    [ "$n" -lt 30 ] || fail backup_failed "the database is not ready"
    sleep 2
done

work=$(mktemp -d "$TMPROOT/yawmi-backup.XXXXXX") || fail backup_failed "no scratch folder"
# the name carries the Mecca date and time (UTC+3), so a run after midnight UTC still names its day
# and two runs on one day (a manual backup before a migration, then the scheduled one) never share
# a file; a name that already exists is never replaced
stamp=$(date -u -d "@$(($(date -u +%s) + 10800))" +%Y%m%dT%H%M%S)
name="yawmi-$stamp"
[ ! -e "$DIR/$name.dump.age" ] || fail backup_failed "$name.dump.age already exists: a backup is never replaced"

pg_dump -d "$DB" -n yawmi -Fc -f "$work/dump" || fail backup_failed "pg_dump failed"

q "$DB" "DROP DATABASE IF EXISTS $CHECK_DB WITH (FORCE)" > /dev/null || fail restore_check_failed "the scratch database could not be dropped"
q "$DB" "CREATE DATABASE $CHECK_DB" > /dev/null || fail restore_check_failed "the scratch database could not be created"
# closed to every other login of the shared server while the copy exists (--no-owner leaves its
# SECURITY DEFINER functions owned by the operator)
q "$DB" "REVOKE CONNECT ON DATABASE $CHECK_DB FROM PUBLIC" > /dev/null || fail restore_check_failed "the scratch database could not be closed"
pg_restore --no-owner --exit-on-error -d "$CHECK_DB" "$work/dump" > /dev/null 2>&1 || fail restore_check_failed "the dump does not restore"
# The expected counts are the dump's own: the rows of each COPY block in it. The live source is NOT
# read: it is read after the dump, the API keeps writing, and any write in that window would look
# like a lost row and discard a good backup. (A COPY data line is one row; a data line that reads
# `\.` cannot occur, COPY writes it escaped. tr: a pg_restore built for Windows ends lines with CR.)
pg_restore --data-only -f - "$work/dump" 2> /dev/null | tr -d '\r' | awk '
    !inside && /^COPY / { t = $2; sub(/^yawmi\./, "", t); gsub(/"/, "", t); n[t] = 0; inside = 1; next }
    inside && /^\\\.$/ { inside = 0; next }
    inside { n[t]++ }
    END { for (t in n) print t, n[t] }
' > "$work/dumpcounts"
restored=$(q "$CHECK_DB" "SELECT relname FROM pg_class WHERE relnamespace = 'yawmi'::regnamespace AND relkind = 'r'") || fail backup_failed "no table list"
# every table the dump holds or the copy has, so one missing on either side is a difference
tables=$({ printf '%s\n' "$restored"; cut -d' ' -f1 "$work/dumpcounts"; } | sed '/^$/d' | sort -u)
: > "$work/counts"
bad=0
for t in $tables; do
    a=$(awk -v t="$t" '$1 == t { print $2 }' "$work/dumpcounts")
    a=${a:-0}
    b=$(q "$CHECK_DB" "SELECT count(*) FROM yawmi.$t" 2> /dev/null) || b=missing
    [ "$a" = "$b" ] || {
        echo "yawmi-backup: restore check: count mismatch in $t (dump $a, restored $b)" >&2
        bad=1
    }
    echo "$t $a" >> "$work/counts"
done
q "$DB" "DROP DATABASE IF EXISTS $CHECK_DB WITH (FORCE)" > /dev/null || true
[ "$bad" = 0 ] || fail restore_check_failed "the restored copy differs from the dump"

partial="$DIR/$name.dump.age.partial"
age -r "$YAWMI_BACKUP_AGE_RECIPIENT" -o "$partial" "$work/dump" || fail backup_failed "age failed"
sha=$(sha256sum "$partial" | cut -d' ' -f1)
mv "$partial" "$DIR/$name.dump.age" || fail backup_failed "the encrypted file could not be placed"
partial=""
echo "$sha  $name.dump.age" > "$DIR/$name.sha256"
cp "$work/counts" "$DIR/$name.counts"

# retention: the newest KEEP by the date in the name; older ones go with their two companions
ls -1 "$DIR" | grep -E '^yawmi-[0-9]{8}T[0-9]{6}\.dump\.age$' | sort -r | tail -n +"$((KEEP + 1))" | while read -r old; do
    stem=${old%.dump.age}
    rm -f "$DIR/$stem.dump.age" "$DIR/$stem.sha256" "$DIR/$stem.counts"
done

# the off-server hook: a remote the owner configures in an rclone config in a volume
if [ -z "${YAWMI_BACKUP_REMOTE:-}" ]; then
    alert offsite_missing
else
    rclone copy --include "$name.*" "$DIR" "$YAWMI_BACKUP_REMOTE" || fail backup_failed "rclone copy failed"
    rclone delete "$YAWMI_BACKUP_REMOTE" --min-age "${REMOTE_KEEP_DAYS}d" --include "yawmi-*" || fail backup_failed "the off-server prune failed"
fi

echo "yawmi-backup: ok file=$name.dump.age sha256=$sha tables=$(echo "$tables" | wc -w)"
