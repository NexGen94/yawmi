#!/bin/sh
# The scheduler loop of the backup container: the Docker Manager has no cron, so the container
# sleeps until YAWMI_BACKUP_AT (HH:MM, Mecca time = UTC+3, fixed: this is an operations clock, not
# a user's time zone), runs backup.sh, and sleeps again. A failed run is reported by backup.sh
# itself (alert=backup_failed) and the loop goes on to the next day.
#
#   YAWMI_BACKUP_AT              default 03:30
#   YAWMI_SCHEDULER_PRINT_WAIT   1: print the seconds to wait and exit (tests)
#   YAWMI_NOW_EPOCH              tests: the clock, in epoch seconds
set -u

AT="${YAWMI_BACKUP_AT:-03:30}"
case "$AT" in
    [01][0-9]:[0-5][0-9] | 2[0-3]:[0-5][0-9]) ;;
    *)
        echo "yawmi-backup: YAWMI_BACKUP_AT must look like 03:30 (Mecca time)" >&2
        exit 1
        ;;
esac
MECCA_OFFSET=10800

wait_seconds() {
    now="${YAWMI_NOW_EPOCH:-$(date -u +%s)}"
    hours=$(echo "${AT%%:*}" | sed 's/^0//')
    minutes=$(echo "${AT##*:}" | sed 's/^0//')
    hours="${hours:-0}"
    minutes="${minutes:-0}"
    target=$(( (hours * 3600 + minutes * 60 - MECCA_OFFSET + 86400) % 86400 ))
    here=$(( now % 86400 ))
    echo $(( (target - here + 86400) % 86400 ))
}

if [ "${YAWMI_SCHEDULER_PRINT_WAIT:-}" = 1 ]; then
    wait_seconds
    exit 0
fi

echo "yawmi-backup: scheduler started, daily at $AT Mecca time"
while :; do
    sleep "$(wait_seconds)"
    /bin/sh /opt/yawmi-backup/backup.sh || echo "yawmi-backup: the run failed; the next one is tomorrow" >&2
    sleep 61 # past the minute, so one run is never taken twice
done
