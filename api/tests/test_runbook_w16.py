"""The RUNBOOK steps W16 adds (12 to 18) and the text it rewrites (4و, step 7, appendix أ).

What these tests protect: the sequence the owner types on the server (backup, migrate in the legacy
order, move, switch, restore, alerts) names the files, the variables and the printouts the code
really has, so a rename or a changed message fails here and not on the server. Nothing runs here.
"""

import re
import shutil
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
RUNBOOK = (REPO / "deploy" / "RUNBOOK.md").read_text(encoding="utf-8")
MIGRATE_PY = (REPO / "api" / "yawmi" / "db" / "migrate.py").read_text(encoding="utf-8")
COMPOSE = REPO / "deploy" / "compose"
BASELINE_UPTO_VALUE = re.search(r'BASELINE_UPTO = "(\d{4})"', MIGRATE_PY)[1]
APPROVAL = "يحتاج موافقة المالك المستقلة"
NEW_STEPS = range(12, 19)


def _steps() -> dict[int, str]:
    parts = re.split(r"^## الخطوة (\d+) · ", RUNBOOK, flags=re.MULTILINE)
    return {int(n): body for n, body in zip(parts[1::2], parts[2::2], strict=True)}


def _step(number: int) -> str:
    return _steps()[number].split("\n## ", 1)[0]  # the last step runs into the appendices


def _variables_table() -> str:
    return RUNBOOK.split("### متغيرات المشروع", 1)[1].split("### عناوين العملاء", 1)[0]


# --- every new step is a server step ---------------------------------------------------------------


@pytest.mark.parametrize("number", NEW_STEPS)
def test_each_new_step_asks_for_separate_approval_and_has_an_output_and_a_rollback(
    number: int,
) -> None:
    body = _step(number)
    assert APPROVAL in body
    assert "المطبوع المتوقع" in body
    assert "التراجع" in body


def test_the_order_table_lists_every_new_step_after_step_11() -> None:
    table = RUNBOOK.split("## 1. الترتيب", 1)[1].split("## الخطوة 0", 1)[0]
    rows = {int(m[1]) for m in re.finditer(r"^\| (\d+) \|", table, re.MULTILINE)}
    assert rows == set(range(19))


def test_the_new_variables_are_in_the_variables_table_by_name() -> None:
    table = _variables_table()
    for name in (
        "YAWMI_BACKUP_AGE_RECIPIENT",
        "YAWMI_BACKUP_AT",
        "YAWMI_BACKUP_KEEP",
        "YAWMI_BACKUP_REMOTE",
        "YAWMI_BACKUP_REMOTE_KEEP_DAYS",
        "YAWMI_BACKUP_FILE",
        "YAWMI_BACKUP_SHA256",
        "YAWMI_MIGRATE_ARGS",
        "YAWMI_SOURCE_DB",
        "YAWMI_TARGET_DB",
        "YAWMI_MOVE_DUMP",
        "YAWMI_MOVE_SHA256",
        "YAWMI_MOVE_COMPARE_ONLY",
        "YAWMI_RATE_IP_PER_MIN",
        "YAWMI_RATE_USER_PER_MIN",
        "YAWMI_ALERT_WEBHOOK_FILE",
        "YAWMI_ALERT_ERRORS_PER_5MIN",
        "YAWMI_ERROR_DSN_FILE",
    ):
        assert f"`{name}`" in table, name


def test_the_db_name_default_is_yawmi_and_old_databases_set_raqib_explicitly() -> None:
    row = next(r for r in _variables_table().splitlines() if r.startswith("| `YAWMI_DB_NAME`"))
    assert "`yawmi`" in row and "`raqib`" in row
    assert "YAWMI_DB_NAME=raqib" in _step(7)  # the project before the move
    appendix = RUNBOOK.split("## ملحق أ", 1)[1].split("## ملحق ب", 1)[0]
    assert "YAWMI_DB_NAME=raqib" in appendix  # an image update on the old database
    assert "YAWMI_DB_NAME=raqib" in _step(12)  # the backup project, until the move


# --- 12 and 13: the backup image and one backup with its fingerprint ------------------------------


def test_step_12_builds_the_backup_image_by_the_owner_and_never_installs_at_run_time() -> None:
    body = _step(12)
    for needle in (
        "deploy/backup/Dockerfile",
        "yawmi-backup.yml",
        "yawmi_backup_cfg",
        "rclone.conf",
        "YAWMI_BACKUP_AGE_RECIPIENT",
        "ينتظر المالك",  # the image is built and published by the owner only
    ):
        assert needle in body, needle
    assert "المفتاح الخاص" in body and "المالك وحده" in body  # the age private key is the owner's


def _docker_run_lines(body: str) -> list[str]:
    return [line.strip() for line in body.splitlines() if line.strip().startswith("docker run")]


def test_step_12_hands_the_daily_volume_and_the_config_files_to_uid_70_with_a_closed_mode() -> None:
    """The container runs as uid 70 (the owner of `raqib_secrets/admin_pw`), so a volume or a file
    left to root by the hand-made commands would be unreadable or unwritable for it."""
    body = _step(12)
    assert "yawmi_backup_daily" in body
    runs = _docker_run_lines(body)
    volume = [r for r in runs if "yawmi_backup_daily:/backups" in r]
    assert volume and all(
        "chown 70:70 /backups" in r and "chmod 0700 /backups" in r for r in volume
    )
    config = [
        r for r in runs if "yawmi_backup_cfg:/cfg" in r and "rclone.conf" in r and "chown" in r
    ]
    assert config and all(
        "chown 70:70 /cfg/rclone.conf" in r and "chmod 0400 /cfg/rclone.conf" in r for r in config
    )
    assert "chmod 600" not in body  # the old root-owned file would be unreadable for uid 70
    assert "70:70" in body and "0:0" not in body  # the text says who the container is now


def test_step_14_reads_the_backup_from_the_daily_volume_as_uid_70() -> None:
    body = _step(14)
    assert "yawmi_backup_daily" in body and "70:70" in body
    # since D-132 the move dump is 70:70's, in the daily volume: not a root-owned file
    assert "وملفات الانتقال غير المشفّرة) فمالكها الجذر" not in body
    assert "yawmi-move-*.dump" in body


# --- 12: the backup job reaches the remote and the alert receiver ----------------------------------

EGRESS_CHECK = r"""docker exec yawmi-backup sh -c 'rclone lsf "$YAWMI_BACKUP_REMOTE"'"""
TEST_ALERT = (
    r"""docker exec yawmi-backup sh -c 'printf "url = \"%s\"\n" "$(cat "$YAWMI_ALERT_WEBHOOK_FILE")" """
    r"""| curl -sS -m 10 -K - -H "Content-Type: application/json" -d "{\"kind\":\"test\"}" """
    r"""-o /dev/null -w "%{http_code}\n"'"""
)


def test_step_12_creates_the_egress_network_by_hand_and_never_internal() -> None:
    """`raqib_internal` is `internal: true`: no route out. The backup job gets a second network of
    its own, a plain bridge made by hand, never `--internal` and never n8n's."""
    body = _step(12)
    created = [line for line in body.splitlines() if "docker network create" in line]
    assert [line.strip() for line in created] == ["docker network create yawmi_backup_egress"]
    assert "--internal" not in " ".join(created)
    assert "docker network inspect yawmi_backup_egress --format '{{.Internal}}'" in body
    assert "docker network rm yawmi_backup_egress" in body  # the rollback
    assert "وليست شبكة n8n" in body  # the text says the network is not n8n's
    rules = RUNBOOK.split("## 1. الترتيب", 1)[0]
    assert "yawmi_backup_egress" in rules  # the rule "raqib_internal only" names the exception


def test_step_12_sends_a_test_alert_and_step_13_finds_its_file_off_the_server() -> None:
    """The variable is expanded inside the container (the host has no YAWMI_BACKUP_REMOTE), and
    the test alert reads the URL from the file into curl's stdin, never onto a command line. The
    remote is listed only after step 13's first copy, so a good setup with an empty remote passes:
    `rclone lsf` must show that run's `.dump.age`."""
    twelve, thirteen = _step(12), _step(13)
    assert TEST_ALERT in twelve
    assert "rclone lsd" not in twelve and EGRESS_CHECK not in twelve
    assert twelve.index("docker network create yawmi_backup_egress") < twelve.index(TEST_ALERT)
    assert EGRESS_CHECK in thirteen
    assert thirteen.index("backup.sh") < thirteen.index(EGRESS_CHECK)
    check = thirteen[thirteen.index(EGRESS_CHECK) :]
    assert "yawmi-<التاريخ والوقت>.dump.age" in check.split("\n- ", 1)[0]
    assert "docker exec yawmi-backup rclone" not in RUNBOOK  # never expanded on the host
    assert "فحص الخروج" in twelve and "فحص الخروج" in thirteen
    assert TEST_ALERT in _step(18)  # repeated once the webhook file exists
    for line in (EGRESS_CHECK, TEST_ALERT):
        assert chr(10) not in line


def test_step_12_says_why_the_daily_volume_exists_without_the_plaintext_argument() -> None:
    """`yawmi_backup_daily` also holds the plaintext move dump for a short time (step 15), so
    "yawmi_backups holds unencrypted copies" is no longer a reason; root's ownership is."""
    body = _step(12)
    assert "وفيه نسخ غير مشفّرة" not in body
    assert "ملف الانتقال غير المشفّر (الخطوة 15)" in body
    text = (COMPOSE / "yawmi-backup.yml").read_text(encoding="utf-8")
    assert "and for a short time the plaintext move dump (step 15)" in text


def test_step_18_gives_the_backup_job_its_webhook_file_as_uid_70_read_only_to_it() -> None:
    body = _step(18)
    mine = [r for r in _docker_run_lines(body) if "yawmi_backup_cfg:/cfg" in r]
    assert mine and all(
        "chown 70:70 /cfg/alert_webhook" in r and "chmod 0400 /cfg/alert_webhook" in r for r in mine
    )


def test_step_13_takes_one_backup_by_hand_and_keeps_its_fingerprint_for_step_14() -> None:
    body = _step(13)
    for needle in ("backup.sh", "ok file=", "sha256=", ".counts", "YAWMI_BACKUP_FILE"):
        assert needle in body, needle
    assert "الخطوة 1" in body  # the raqib backup is the way back past convert-mirror
    assert "ok file=" in (REPO / "deploy" / "backup" / "backup.sh").read_text(encoding="utf-8")


def test_backup_file_names_in_the_runbook_carry_the_time_like_the_script() -> None:
    """A manual backup (step 13) and the scheduled one of the same day get different names."""
    script = (REPO / "deploy" / "backup" / "backup.sh").read_text(encoding="utf-8")
    assert "%Y%m%dT%H%M%S" in script
    for number in (13, 17):
        body = _step(number)
        assert "yawmi-[0-9]{8}T[0-9]{6}" in body, number
        assert "yawmi-[0-9]{8}\\." not in body, number  # the date-only pattern is gone
    assert "alert=backup_failed" in _step(13)  # a name that exists is never replaced


MOVE_DUMP_RM = "docker exec yawmi-backup rm /backups/yawmi-move-<ts>.dump"


def test_the_plaintext_move_dump_is_deleted_in_step_15_and_the_old_schema_has_an_end_date() -> None:
    """The move writes every user's data unencrypted into `yawmi_backup_daily`: it is deleted by
    name right after move 2 prints `counts equal` (the source `raqib` is the way back, not this
    file), and the rollback gives the same exact command. The schema kept in `raqib` gets a dated
    drop: an account deleted later (W15) must not stay readable there without limit."""
    fifteen, sixteen = _step(15), _step(16)
    item = fifteen[fifteen.index("\n4. ") : fifteen.index("- **المطبوع المتوقع:**")]
    assert MOVE_DUMP_RM in item and "counts equal" in item
    assert fifteen.index("yawmi-db-move-2-restore.yml") < fifteen.index(MOVE_DUMP_RM)
    rollback = fifteen.split("- **التراجع:**", 1)[1]
    assert MOVE_DUMP_RM in rollback
    assert "yawmi-move" not in sixteen  # nothing left to delete at step 16
    for number in (15, 16):  # neither written to nor deleted from the root-owned volume
        for stale in ("إلى `yawmi_backups`", "من `yawmi_backups`"):
            assert stale not in _step(number), (number, stale)
    assert "DROP SCHEMA yawmi" in sixteen  # a dated drop of the old copy, separately approved
    assert "موافقة مستقلة" in sixteen


def test_the_restore_test_database_is_closed_to_public_before_the_restore() -> None:
    body = _step(17)
    assert "REVOKE CONNECT ON DATABASE yawmi_restore FROM PUBLIC" in body
    assert body.index("REVOKE CONNECT ON DATABASE yawmi_restore") < body.index(
        "pg_restore --no-owner"
    )


def test_step_14_one_off_commands_each_fit_on_one_line() -> None:
    """A newline inside a single-quoted argument breaks when pasted into a shell (PS2 prompt):
    the secret's filter is written with the two characters backslash and n, never with a literal
    line break."""
    body = _step(14)
    assert body.count('tr -d "' + chr(92) + 'n="') == 3
    assert 'tr -d "' + chr(10) not in body


def test_step_7_names_the_owner_not_the_person() -> None:
    """M3: the sections W16 touches say «المالك»."""
    first_name = "".join(
        chr(c) for c in (0x639, 0x628, 0x62F, 0x627, 0x644, 0x644, 0x647)
    )  # not written here
    assert f"بيد {first_name} وحده" not in _step(7)
    assert "الأسرار منها بيد المالك وحده" in _step(7)


# --- 14: migrate, guards (a) to (e), and the legacy production order (M4) -------------------------


def test_step_14_names_the_five_guards_with_their_real_messages() -> None:
    body = _step(14)
    for letter in "abcde":
        assert f"({letter})" in body, letter
    assert "yawmi_api has" in body and "open sessions" in body  # (a), as loader 5 says it
    assert "--backup-sha256" in body or "YAWMI_BACKUP_SHA256" in body  # (b)
    assert "lock_timeout" in body and "YAWMI_MIGRATE_LOCK_TIMEOUT" in body  # (c)
    assert "log_statement" in body and "--param-file" in body  # (d)
    assert "grants=verify-only" in body  # (e) on the legacy database: verification only
    # the messages quoted above are the code's own
    assert "open sessions: stop yawmi-api first" in MIGRATE_PY
    assert "does not match --backup-sha256" in MIGRATE_PY
    assert "set_config('lock_timeout', $1, true)" in MIGRATE_PY  # transaction-local, as SET LOCAL
    assert "SET LOCAL log_statement = 'none'" in MIGRATE_PY


def test_step_14_gives_the_legacy_order_to_0009_then_convert_then_the_rest() -> None:
    body = _step(14)
    first = body.index("--to 0009")
    convert = body.index("convert-mirror", first)
    rest = body.index("--to 0020", convert)
    assert first < convert < rest
    assert "0010" in body[convert:rest] or "0010" in body[rest:]
    assert "BASELINE_UPTO" in body  # why `--to 0020`: the move refuses any other set
    assert "docker exec yawmi-api" not in body  # a running yawmi_api session refuses guard (a)
    assert "yawmi_secrets" in body  # the one-off convert-mirror run logs in as yawmi_api
    assert "لا تُشغَّل الصورة الجديدة" in body  # the product project waits for the last file
    assert "ينتظر المالك" in body  # the tag bump
    assert "/run/raqib/admin_pw" in body  # the operator password file and who may read it


def test_the_printouts_step_14_quotes_are_the_ones_the_code_prints() -> None:
    body = _step(14)
    for literal in (
        "backup sha256=",
        "database=legacy target=",
        "grants=verify-only",
        "verify=ok",
        "applied ",
        "plan: up ",
    ):
        assert literal in body, literal
        assert literal.split("=")[0] in MIGRATE_PY or literal in MIGRATE_PY, literal


def test_the_stale_4و_is_replaced_by_the_order_that_works_with_the_api_stopped() -> None:
    section = RUNBOOK.split("**4و ·", 1)[1].split("- **ترحيل `0013`", 1)[0]
    assert "الخطوة 14" in section
    assert "نص فقط في هذه الجولة" not in section  # W3 is merged: the text is stale
    assert (
        "docker exec yawmi-api /usr/local/bin/yawmi-entrypoint yawmi-admin convert-mirror"
        not in section
    )
    ordered = section.split("**الترتيب", 1)[1].split("**بعد", 1)[0]
    assert "نشر" not in ordered  # the new image is not deployed before the conversion
    assert ordered.index("--to 0009") < ordered.index("--to 0020")
    assert "--to 0009" in section


# --- 15: the move -----------------------------------------------------------------------------------


def test_step_15_runs_the_three_files_in_order_and_quotes_their_counts() -> None:
    body = _step(15)
    one = body.index("yawmi-db-move-1-dump.yml")
    baseline = body.index("--baseline", one)
    two = body.index("yawmi-db-move-2-restore.yml", baseline)
    assert one < baseline < two
    for needle in (
        "YAWMI_MOVE_DUMP",
        "YAWMI_MOVE_SHA256",
        "counts equal",
        "count mismatch",
        "المصدر `raqib` لا يُحذف ولا يُعدَّل",
        "YAWMI_DB_NAME=raqib",
    ):
        assert needle in body, needle
    for file, literal in (
        ("yawmi-db-move-1-dump.yml", "dump $$(basename"),
        ("yawmi-db-move-2-restore.yml", "counts equal for"),
        ("yawmi-db-move-2-restore.yml", "count mismatch:"),
    ):
        assert literal in (COMPOSE / file).read_text(encoding="utf-8"), (file, literal)


def _step_15_item(number: int) -> str:
    """One numbered bullet of step 15 (they start at the line start and end at the next blank line)."""
    body = _step(15)
    start = body.index(f"\n{number}. ") + 1
    return body[start:].split("\n\n", 1)[0]


def test_step_15_baseline_takes_the_step_13_encrypted_backup_not_the_plaintext_move_dump() -> None:
    """Guard (b) of `--baseline` fingerprints the file it is given. Since D-132 the move dump sits
    in `yawmi_backup_daily` too, and `yawmi-migrate` could read it, but it is plaintext and is
    deleted after the move; the recovery point is the step-13 `.dump.age` file (encrypted, its
    trial restore passed) and the first field of its `.sha256`, exactly as step 17 restores it."""
    item = _step_15_item(2)
    assert "yawmi-migrate.yml" in item and "--baseline" in item
    assert "الخطوة 13" in item and ".dump.age" in item and ".sha256" in item
    assert "yawmi-move-" not in item  # the move dump is not the file guard (b) fingerprints
    assert "في الـvolume نفسه" not in item
    assert "yawmi_backup_daily" in item
    assert "غير مشفّر" in item  # the true reason: the move dump is plaintext
    # the old reason (a root-owned 0600 file in yawmi_backups) is false since D-132
    assert "yawmi_backups" not in item and "0600" not in item


def test_step_15_precondition_hands_the_latest_step_13_file_to_the_baseline() -> None:
    body = _step(15)
    assert "أحدث ملف" in body.split("1. **", 1)[0]  # said before the numbered list, with the order


def test_step_15_move_files_run_as_70_70_on_the_daily_volume_as_d_132_decided() -> None:
    """D-132: the two move files `cat` the 70:70 0400 `admin_pw` with every capability dropped, so
    they run as 70:70 (no `cap_add`, no readable copy of the secret, no root helper) and keep their
    dump in `yawmi_backup_daily`, owned by 70:70; the runbook says so and no longer holds a blocker."""
    yaml = pytest.importorskip("yaml")
    body = _step(15)
    assert "عائق معروف" not in body and "سؤال مفتوح للقائد" not in body
    assert "D-132" in body and "70:70" in body and "yawmi_backup_daily" in body
    for file, daily in (
        ("yawmi-db-move-1-dump.yml", "yawmi_backup_daily:/backups"),
        ("yawmi-db-move-2-restore.yml", "yawmi_backup_daily:/backups:ro"),
    ):
        text = (COMPOSE / file).read_text(encoding="utf-8")
        data = yaml.safe_load(text)
        service = data["services"]["yawmi-move"]
        assert "cat /run/raqib/admin_pw" in text, file
        assert service["user"] == "70:70", file
        assert service["cap_drop"] == ["ALL"] and "cap_add" not in service, file
        assert service["read_only"] is True, file
        assert "no-new-privileges:true" in service["security_opt"], file
        assert daily in service["volumes"], file
        assert not [v for v in service["volumes"] if v.startswith("yawmi_backups:")], file
        assert data["volumes"]["yawmi_backup_daily"] == {
            "name": "yawmi_backup_daily",
            "external": True,
        }, file
        assert "yawmi_backups" not in data["volumes"], file


def test_the_move_dump_in_the_daily_volume_is_neither_pruned_nor_copied_off_the_server() -> None:
    """The plaintext move dump now shares `yawmi_backup_daily` with the daily job: its retention
    pattern and its rclone include must never match a `yawmi-move-*.dump`, and step 15 says so."""
    script = (REPO / "deploy" / "backup" / "backup.sh").read_text(encoding="utf-8")
    prune = re.search(r"grep -E '([^']+)'", script.split("# retention", 1)[1])
    assert prune is not None
    pattern = re.compile(prune.group(1))
    assert pattern.search("yawmi-20261209T031000.dump.age")
    assert not pattern.search("yawmi-move-20261209T001000Z.dump")
    assert 'rclone copy --include "$name.*"' in script  # only this run's three files
    assert 'name="yawmi-$stamp"' in script  # and $name is never `yawmi-move-…`
    body = _step(15)
    assert "rclone" in body and "yawmi-move-*.dump" in body


def test_step_15_runs_before_any_project_update_that_carries_the_new_default() -> None:
    assert "قبل أي تحديث" in _step(15)
    assert _step(15).index("قبل أي تحديث") < _step(15).index("yawmi-db-move-1-dump.yml")


# --- 16, 17, 18 ------------------------------------------------------------------------------------


def test_step_16_switches_both_projects_and_checks_readiness() -> None:
    body = _step(16)
    assert "YAWMI_DB_NAME=yawmi" in body
    assert "yawmi-api" in body and "yawmi-backup" in body
    assert "/v1/health/ready" in body
    assert "YAWMI_DB_NAME=raqib" in body  # the way back


def test_step_17_restores_with_counts_tests_age_d_each_quarter_and_names_the_deletion_gap() -> None:
    body = _step(17)
    for needle in (
        "age -d",
        "sha256sum",
        ".counts",
        "yawmi_restore",
        "كل ثلاثة أشهر",
        "المالك وحده",
        "finish-deletions",
        "سؤال مفتوح",
        "لا سجل",  # W15 left a tombstone and `finish-deletions`, not a ledger
    ):
        assert needle in body, needle
    # the private key is typed into a memory-only file and removed; it is never in a volume
    assert "/tmp/age.key" in body and "rm -f /tmp/age.key" in body


def test_step_18_sets_the_alert_hook_and_the_uptime_monitor_without_a_secret() -> None:
    body = _step(18)
    for needle in (
        "YAWMI_ALERT_WEBHOOK_FILE",
        "YAWMI_ALERT_ERRORS_PER_5MIN",
        "YAWMI_ERROR_DSN_FILE",
        "alert=",
        "/v1/health/live",
        "/v1/health/ready",
        "backup_failed",
        "offsite_missing",
        "restore_check_failed",
        "ready_failed",
        "error_rate",
    ):
        assert needle in body, needle
    assert "يرفض الإقلاع" in body  # an unreadable or empty YAWMI_ERROR_DSN_FILE stops the start


def test_step_18_has_the_owner_write_the_error_dsn_into_a_secret_file() -> None:
    """C-48 (D-151): the owner creates the Sentry project and writes the DSN into the secrets
    volume; it is a file the API reads, never a value in a variable or in the repository."""
    body = _step(18)
    for needle in (
        "Sentry",
        "/cfg/error_dsn",
        "chown 0:10001 /cfg/error_dsn; chmod 0640 /cfg/error_dsn",
        "YAWMI_ERROR_DSN_FILE=/run/yawmi/error_dsn",
        "yawmi error tracking test",
        "نص الخصوصية",
    ):
        assert needle in body, needle
    assert "sentry.io/" not in body  # no DSN or project address is written down


def test_step_18_adds_a_second_monitor_on_ready_because_nothing_else_polls_it() -> None:
    """`ready_failed` fires only when something calls `/v1/health/ready`; the compose and image
    healthchecks ask `/live`, so without a second external check the alert never fires."""
    body = _step(18)
    [line] = [text for text in body.splitlines() if "مراقب ثانٍ" in text]
    assert "/v1/health/ready" in line and "ready_failed" in line
    assert "/v1/health/live" in line  # it says why: the healthchecks ask /live only


# --- the owner is «المالك» in what W16 writes, and no date lacks its Hijri date -------------------


def test_the_new_steps_and_the_rewritten_4و_do_not_carry_the_owner_s_first_name() -> None:
    first_name = "".join(
        chr(c) for c in (0x639, 0x628, 0x62F, 0x627, 0x644, 0x644, 0x647)
    )  # not written here
    rewritten = RUNBOOK.split("**4و ·", 1)[1].split("- **ترحيل `0013`", 1)[0]
    texts = [_step(n) for n in NEW_STEPS] + [rewritten, RUNBOOK.split("\n## 0.", 1)[0]]
    for text in texts:
        assert first_name not in text
    assert APPROVAL in RUNBOOK.split("\n## 0.", 1)[0]  # the header line says it too


def test_no_new_prose_carries_a_gregorian_date_without_its_hijri_date() -> None:
    for number in NEW_STEPS:
        for match in re.finditer(r"\b\d{4}-\d{2}-\d{2}\b", _step(number)):
            line = next(line for line in _step(number).splitlines() if match[0] in line)
            assert "هـ" in line, (number, match[0])


# --- commands that must work on the server as written -----------------------------------------------


def test_the_api_webhook_file_is_readable_by_the_api_user_and_the_step_says_what_happens_if_not() -> (
    None
):
    body = _step(18)
    assert "chown 0:10001" in body and "chmod 0640" in body  # as the JWT secret file
    assert "alert webhook not used" in body  # the log line when the file is unreadable
    assert "alert webhook not used" in (REPO / "api" / "yawmi" / "alerts.py").read_text("utf-8")


def test_the_one_off_admin_commands_do_not_depend_on_the_hostinger_jwt_file() -> None:
    body = _step(14)
    # a project made from yawmi-api.api.yml keeps the secret as a project variable, not as a file:
    # these two commands issue no token, so a throwaway value generated inside the container serves
    assert "/run/yawmi/yawmi_jwt_secret" not in body
    assert "/dev/urandom" in body and "لا تُصدِر رمزاً" in body


def test_step_17_restore_says_who_creates_the_database_and_what_feeds_guard_b() -> None:
    restore = _step(17).split("**ب · استرجاع فعلي", 1)[1]
    assert "createdb" in restore  # the new database is created by the owner, with approval
    assert "YAWMI_BACKUP_SHA256" in restore and "YAWMI_BACKUP_FILE" in restore  # guard (b)
    assert ".sha256" in restore  # the fingerprint is the one written next to the encrypted file


def test_the_variables_table_says_which_migrate_variables_have_no_default() -> None:
    row = next(r for r in _variables_table().splitlines() if "`YAWMI_MIGRATE_ARGS`" in r)
    assert "الثلاثة بلا افتراضي" not in row
    assert "فارغ" in row  # the arguments default to empty: everything pending is applied


def test_step_17_states_the_recovery_targets_and_asks_the_quarterly_test_to_time_itself() -> None:
    body = _step(17)
    assert (
        "RPO" in body and "RTO" in body
    )  # disaster-recovery skill: targets are stated, not implied
    assert "object lock" in body  # immutability of the off-server copy is the provider's option


# --- operator walk-through round (re-review of 22bc500) --------------------------------------------

MOVE_LEFT = """docker exec yawmi-backup sh -c 'ls -1 /backups | grep -c "^yawmi-move-"'"""
MOVE_LIST = """docker exec yawmi-backup sh -c 'ls -1 /backups | grep "^yawmi-move-"'"""
RESTORE_FAILED = (
    'echo "yawmi-move: the data restore failed in table $$t (no data row was restored; '
    "the baseline's owner row was removed, so file 3 can be re-run once the cause is fixed)\""
)
TABLE_ONLY = r"""sed -n 's/^pg_restore: error: COPY failed for table "\([a-z_][a-z0-9_]*\)": .*/\1/p' /tmp/restore.err | head -1"""
CLEAN_17 = "docker exec yawmi-backup sh -c 'rm -f /tmp/age.key /tmp/restore.dump /tmp/toc.txt /tmp/admin_pw'"
DROP_TARGET = (
    """docker exec "$YAWMI_DB_HOST" psql -U raqib_admin -d raqib -c 'DROP DATABASE yawmi'"""
)


def test_move_2_restore_prints_no_row_and_neither_does_step_17() -> None:
    """A rejected row makes Postgres print DETAIL/CONTEXT (`Failing row contains (...)`, a key, a
    COPY line): user data in a log. Every data restore the RUNBOOK runs is silenced and says only
    that it failed."""
    text = (COMPOSE / "yawmi-db-move-2-restore.yml").read_text(encoding="utf-8")
    restore = [line for line in text.splitlines() if "pg_restore -L" in line]
    assert len(restore) == 1
    # stdout dropped, stderr only to a tmpfs file the trap removes; one strict name is read from it
    assert "> /dev/null 2> /tmp/restore.err" in restore[0]
    assert TABLE_ONLY.replace("$", "$$") in text or TABLE_ONLY in text
    assert RESTORE_FAILED in text and "exit 1" in text
    assert "/tmp/restore.err" in text.split("trap '", 1)[1].split("' EXIT", 1)[0]
    item = _step_15_item(3)
    assert "the data restore failed in table" in item
    for source in (RUNBOOK, text):  # DELETE FROM yawmi.users commits before the restore
        assert "target unchanged" not in source
    # a restore into a database (`age -d` on the decrypt line is not one)
    restores = [
        line for line in _step(17).splitlines() if re.search(r"pg_restore\b[^|;&]*\s-d\s", line)
    ]
    assert len(restores) == 2  # (a) the test restore and (b) 3. the real data-only restore
    for line in restores:
        assert "> /dev/null 2>&1" in line, line
        assert "restore failed" in line and "exit 1; })" in line, line
        assert ") && " in line or line.rstrip().endswith("})'"), line  # 17a's form in both


def test_step_15_never_leaves_a_plaintext_move_dump_behind() -> None:
    """A retry deletes the previous dump by name before move 1 runs again; the step and its rollback
    end by counting `yawmi-move-*` files (0); a dump whose name was never printed (stop or OOM
    skips the trap) is found by listing the folder."""
    body = _step(15)
    failed = body.split("- **إن فشل:**", 1)[1].split("\n- **", 1)[0]
    assert MOVE_DUMP_RM in failed
    assert failed.index(MOVE_DUMP_RM) < failed.index("تُعاد الثلاثة")
    item = body[body.index("\n4. ") : body.index("- **المطبوع المتوقع:**")]
    assert item.index(MOVE_DUMP_RM) < item.index(MOVE_LEFT)
    assert "يطبع `0`" in item
    rollback = body.split("- **التراجع:**", 1)[1]
    assert MOVE_LIST in rollback and MOVE_LEFT in rollback
    assert rollback.index(MOVE_LIST) < rollback.index(MOVE_LEFT)
    assert "يطبع `0`" in rollback


def test_step_15_file_2_updates_the_existing_move_project_and_compare_only_ends_at_item_4() -> None:
    item = _step_15_item(3)
    assert "تحديث لمشروع `yawmi-move` القائم" in item and "لا مشروع جديد" in item
    assert "YAWMI_MOVE_DUMP" in item and "YAWMI_MOVE_SHA256" in item
    assert "`YAWMI_MOVE_COMPARE_ONLY` غير متاح بعد البند 4" in _step(15)


def test_step_12_states_the_dump_size_ceiling_the_remote_kind_and_what_leaves_unencrypted() -> None:
    body = _step(12)
    assert "سقف حجم النسخة" in body and "128" in body and "256" in body
    assert "mem_limit" in body
    assert "سقف حجم النسخة" in _step(17)
    for name in ("S3", "B2", "R2", "OAuth"):
        assert name in body, name
    assert "RCLONE_CACHE_DIR" in body
    assert "ملف `.counts` (عدد صفوف كل جدول) يخرج من الخادم غير مشفّر" in body


def test_one_off_commands_that_take_a_secret_from_the_keyboard_log_nothing() -> None:
    """`docker run -it` records what the container prints, and a TTY echoes what is typed. A secret
    typed into a one-off container goes with `--log-driver none`; the webhook is read on stdin
    with `-i` only (no TTY to echo it)."""
    lines = [
        line.strip()
        for line in RUNBOOK.splitlines()
        if line.strip().startswith("docker run") and ("rclone" in line or "alert_webhook;" in line)
    ]
    config = [line for line in lines if " config --config " in line]
    hooks = [line for line in lines if "cat > /cfg/alert_webhook" in line]
    assert len(config) == 1 and len(hooks) == 2
    for line in config + hooks:
        assert "--log-driver none" in line, line
    for line in hooks:
        assert " -i " in line and " -it " not in line, line


def test_rollbacks_name_their_exact_delete_commands() -> None:
    twelve = _step(12).split("- **التراجع:**", 1)[1]
    assert "docker volume rm yawmi_backup_cfg" in twelve and "يُلغي المفتاح" in twelve
    thirteen = _step(13).split("- **التراجع:**", 1)[1]
    assert (
        "docker exec yawmi-backup sh -c 'cd /backups && rm yawmi-<التاريخ والوقت>.dump.age "
        "yawmi-<التاريخ والوقت>.sha256 yawmi-<التاريخ والوقت>.counts'"
    ) in thirteen
    assert (
        """docker exec yawmi-backup sh -c 'rclone delete "$YAWMI_BACKUP_REMOTE" """
        """--include "yawmi-<التاريخ والوقت>.*"'"""
    ) in thirteen
    eighteen = _step(18).split("- **التراجع:**", 1)[1]
    for volume in ("yawmi_backup_cfg", "yawmi_secrets"):
        assert (
            f"docker run --rm --user 0 -v {volume}:/cfg --entrypoint rm "
            "ghcr.io/nexgen94/yawmi-backup:0.1.0 /cfg/alert_webhook"
        ) in eighteen, volume


def test_step_16_item_1_and_its_rollback_agree_on_the_image_on_raqib() -> None:
    body = _step(16)
    assert "ولا تُشغَّل على `raqib` بعد الترحيلات" not in body
    assert "الصورة الجديدة نفسها" in body.split("1. ", 1)[1].split("\n2. ", 1)[0]
    assert "الصورة الجديدة نفسها" in body.split("- **التراجع:**", 1)[1]


def test_step_17b_brings_the_schema_to_the_backups_last_file_before_the_data() -> None:
    """`--baseline` builds up to BASELINE_UPTO; a backup taken after a later migration has columns
    the baseline lacks. Its last ledger file is read from the dump (file names only) and migrate
    `--to` it runs before the data restore."""
    body = _step(17)
    b = body.split("**ب · ", 1)[1]
    two = b.split("\n2. ", 1)[1].split("\n3. ", 1)[0]
    assert "--baseline" in two and "--to <آخر ملف في دفتر النسخة>" in two
    assert "pg_restore --data-only -n yawmi -t schema_migrations -f - /tmp/restore.dump" in two
    assert two.index("--baseline") < two.index("--to <آخر ملف في دفتر النسخة>")
    assert f"BASELINE_UPTO` (اليوم `{BASELINE_UPTO_VALUE}`" in two


# Every `pg_restore` that can print a row is silenced; the others are allowed by name, with why.
PG_RESTORE_ALLOWED = {
    "--list": "prints the table of contents: object names, never a row",
    "-t schema_migrations -f -": "ledger rows are migration file names, and grep -o keeps only those",
    '--data-only -f - "$work/dump" 2> /dev/null': "stdout feeds awk, which prints per-table counts",
    "> /dev/null 2> /tmp/restore.err": (
        "stderr goes to a tmpfs file the trap removes; only one strict table name is read from it"
    ),
    # W19: yawmi-restore-dump.yml (P11 (f)) keeps the run's stderr for its exit line
    '> /dev/null 2>>"$$ERR"': (
        "stderr goes to the run's error file on tmpfs (/tmp); only one class word is printed from it"
    ),
}
_PG_RESTORE_CALL = re.compile(r"pg_restore\s+-")
_COMMAND_END = re.compile(r"\|\|?|&&|;|`|'")


def _pg_restore_calls() -> list[tuple[str, int, str]]:
    sources = [REPO / "deploy" / "RUNBOOK.md"]
    sources += sorted(COMPOSE.glob("*.yml"))
    sources += sorted((REPO / "deploy" / "backup").glob("*.sh"))
    calls = []
    for path in sources:
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
            for match in _PG_RESTORE_CALL.finditer(line):
                rest = line[match.end() :]
                end = _COMMAND_END.search(rest)
                calls.append(
                    (
                        path.name,
                        number,
                        line[match.start() : match.end()] + rest[: end.start() if end else None],
                    )
                )
    return calls


def _pg_restore_problems(sources: list[Path]) -> tuple[list[str], set[str]]:
    yaml = pytest.importorskip("yaml")
    used: set[str] = set()
    loud: list[str] = []
    for path in sources:
        text = path.read_text(encoding="utf-8")
        for number, line in enumerate(text.splitlines(), start=1):
            for match in _PG_RESTORE_CALL.finditer(line):
                rest = line[match.end() :]
                end = _COMMAND_END.search(rest)
                call = line[match.start() : match.end()] + rest[: end.start() if end else None]
                if "> /dev/null 2>&1" in call:
                    continue
                allowed = [token for token in PG_RESTORE_ALLOWED if token in call]
                if allowed:
                    used.update(allowed)
                    if '> /dev/null 2>>"$$ERR"' in allowed:
                        if path.suffix != ".yml" or not re.search(
                            r"^\s*ERR=/tmp/\S+", text, re.MULTILINE
                        ):
                            loud.append(f"{path.name}:{number}: ERR must be /tmp/... for {call}")
                            continue
                        services = (yaml.safe_load(text) or {}).get("services") or {}
                        has_tmpfs = any(
                            any(
                                t == "/tmp" or str(t).startswith("/tmp:")
                                for t in (s.get("tmpfs") or [])
                            )
                            for s in services.values()
                        )
                        if not has_tmpfs:
                            loud.append(f"{path.name}:{number}: /tmp must be tmpfs for {call}")
                    continue
                loud.append(f"{path.name}:{number}: {call}")
    return loud, used


def test_every_pg_restore_is_silenced_or_allowed_by_name() -> None:
    """A restore that hits a rejected row prints DETAIL/CONTEXT with the row itself; so every
    `pg_restore` in RUNBOOK.md, deploy/compose and deploy/backup sends stdout and stderr to
    /dev/null, or is one of the read-only forms above that cannot print a row."""
    calls = _pg_restore_calls()
    assert len(calls) >= 10
    sources = [REPO / "deploy" / "RUNBOOK.md"]
    sources += sorted(COMPOSE.glob("*.yml"))
    sources += sorted((REPO / "deploy" / "backup").glob("*.sh"))
    loud, used = _pg_restore_problems(sources)
    assert not loud, loud
    assert used == set(PG_RESTORE_ALLOWED)  # no stale allowance


def test_pg_restore_err_on_volume_or_without_tmpfs_fails_the_check(tmp_path: Path) -> None:
    base = (COMPOSE / "yawmi-restore-dump.yml").read_text(encoding="utf-8")
    on_volume = tmp_path / "bad-vol.yml"
    on_volume.write_text(
        base.replace("ERR=/tmp/err-restore.log", "ERR=/backups/err-restore.log"), encoding="utf-8"
    )
    loud, _ = _pg_restore_problems([on_volume])
    assert loud and "ERR must be /tmp/" in loud[0]
    no_tmpfs = tmp_path / "bad-tmpfs.yml"
    no_tmpfs.write_text(base.replace("    tmpfs:\n      - /tmp\n", ""), encoding="utf-8")
    loud2, _ = _pg_restore_problems([no_tmpfs])
    assert loud2 and "/tmp must be tmpfs" in loud2[0]


def test_step_4_last_resort_restore_says_what_a_failure_leaves() -> None:
    """The pre-0005 restore runs after item 2 dropped schema yawmi: a failed single transaction
    restores nothing, so the database is not "unchanged", it is left without the schema."""
    body = RUNBOOK.split("**الملاذ الأخير: الاسترجاع من النسخة المسبقة**", 1)[1].split(
        "\n  4. ", 1
    )[0]
    assert "> /dev/null 2>&1" in body
    assert (
        "yawmi-restore: the restore failed (nothing restored; schema yawmi stays dropped)" in body
    )
    assert "target unchanged" not in body


# --- round 4 ---------------------------------------------------------------------------------------


def _step_17_parts() -> tuple[str, str]:
    body = _step(17)
    a = body.split("**أ · ", 1)[1].split("**ب · ", 1)[0]
    b = body.split("**ب · ", 1)[1].split("- **الأهداف وقياسها:**", 1)[0]
    return a, b


def test_step_17_removes_the_key_and_the_plaintext_inside_the_container_on_every_path() -> None:
    """A bare `rm -f /tmp/...` typed at the server shell deletes nothing: the age private key and
    the decrypted dump live in the tmpfs of `yawmi-backup`. Every cleanup runs there, covers every
    /tmp file the part writes, and (b) runs it before the projects move, on failure and on rollback."""
    body = _step(17)
    for line in body.splitlines():
        if "rm -f /tmp/" in line:
            head = line.split("rm -f /tmp/", 1)[0]
            assert "docker exec yawmi-backup sh -c '" in head, line
    a, b = _step_17_parts()
    for part, wrote in ((a, set()), (b, {"/tmp/age.key", "/tmp/restore.dump"})):
        wrote = wrote | set(re.findall(r"(?:> |-o )(/tmp/[\w.]+)", part))
        cleanups = [line for line in part.splitlines() if "rm -f /tmp/" in line]
        assert cleanups, part[:80]
        for path in wrote:
            assert all(path in line for line in cleanups), (path, cleanups)
    assert "/tmp/toc.txt" in CLEAN_17 and "/tmp/admin_pw" in CLEAN_17  # (b) item 1, C-13
    four = b.split("\n4. ", 1)[1].split("\n5. ", 1)[0]
    assert four.index(CLEAN_17) < four.index("YAWMI_DB_NAME=<القاعدة الجديدة>")
    failed = body.split("- **إن فشل (ب):**", 1)[1].split("\n- **", 1)[0]
    assert CLEAN_17 in failed
    rollback = body.split("- **التراجع:**", 1)[1].split("\n- **", 1)[0]
    assert CLEAN_17 in rollback.split("وفي (ب)", 1)[1]


def test_step_12_ceiling_counts_two_plaintext_copies_and_step_17_keeps_away_from_the_hour() -> None:
    twelve = _step(12)
    assert "نسختين غير مشفّرتين" in twelve and "50 ميغابايت" in twelve
    assert "YAWMI_BACKUP_AT" in twelve.split("سقف حجم النسخة", 1)[1].split("\n- **", 1)[0]
    a, _ = _step_17_parts()
    assert "بعيداً عن `YAWMI_BACKUP_AT`" in a


def test_step_17b_applies_only_to_a_backup_that_reaches_the_baseline() -> None:
    _, b = _step_17_parts()
    two = b.split("\n2. ", 1)[1].split("\n3. ", 1)[0]
    assert "لا يصلح (ب) إلا لنسخة يبلغ دفترها `BASELINE_UPTO`" in two
    assert "نسخة `raqib` الكاملة من الخطوة 1" in two


def test_step_15_names_the_rejecting_table_the_retry_path_and_the_exact_drop() -> None:
    body = _step(15)
    failed = body.split("- **إن فشل:**", 1)[1].split("\n- **", 1)[0]
    assert "the data restore failed in table <جدول>" in failed
    assert "يُعاد الملف الثالث وحده" in failed and "المحاولة الكاملة" in failed
    rollback = body.split("- **التراجع:**", 1)[1]
    for part in (failed, rollback):
        assert DROP_TARGET in part
        assert "قبل الخطوة 16" in part


# --- round 5: every shell block parses, and the table name comes from pg_restore's own line ---------


def _shell_blocks() -> list[str]:
    """Every ```sh block of the RUNBOOK, with `<placeholder>` made a word (a command may span
    lines with a backslash or `do … done`, so a block is parsed whole)."""
    blocks = re.findall(r"```sh\n(.*?)```", RUNBOOK, flags=re.DOTALL)
    return [re.sub(r"<[^<>\n]*>", "PLACEHOLDER", block) for block in blocks]


def test_every_runbook_shell_block_parses() -> None:
    """A quote inside `sh -c '...'` (an apostrophe in a message) ends the argument early, and the
    server shell refuses the whole line in the middle of a restore. `bash -n` reads, runs nothing."""
    bash = shutil.which("bash")
    if bash is None:
        pytest.skip("bash is not on PATH")
    blocks = _shell_blocks()
    assert len(blocks) > 20  # the blocks were found
    bad = []
    for block in blocks:
        result = subprocess.run(
            [bash, "-n", "-c", block], capture_output=True, text=True, check=False, timeout=20
        )
        if result.returncode != 0:
            bad.append(result.stderr.strip()[-200:])
    assert not bad, bad


def test_the_table_name_is_read_from_pg_restore_s_own_line_only() -> None:
    """The pattern is anchored at pg_restore's prefix, so a value quoted later on the same line
    (a type error repeats the rejected value) can never choose the printed name."""
    sed = shutil.which("sed")
    if sed is None:
        pytest.skip("sed is not on PATH")
    expr = TABLE_ONLY.split("sed -n '", 1)[1].split("' /tmp/", 1)[0]
    line = (
        'pg_restore: error: COPY failed for table "notes": ERROR:  invalid input syntax for '
        'type integer: "COPY failed for table "leak""'
    )
    out = subprocess.run(
        [sed, "-n", expr],
        input=line + "\n",
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
        timeout=20,
    ).stdout
    assert out.strip() == "notes"


def test_step_15_says_what_an_unknown_table_means() -> None:
    failed = _step(15).split("- **إن فشل:**", 1)[1].split("\n- **", 1)[0]
    assert "in table unknown" in failed
