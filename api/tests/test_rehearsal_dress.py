"""W19 Stage P item 4: the local dress rehearsal, on synthetic data only.

The scripts of S3..S20, L0..L5, R2, RF, R3..R6 and R9 run in the order of the task, each from its
own compose file (the copy of a production file, or the hand-written one), against the test
cluster: a legacy database at 0004 with the raqib stub and a seeded mirror stands for production,
`pg_dump` of it for the backup, and the steps then restore it, migrate it, convert it, move it to
`yawmi`, serve it, probe it, link an account, dump and restore it and return it to 0004. Every
printout goes to the log file (`YAWMI_DRESS_LOG`, else the temp folder) with the step id, and the
acceptance rows that can be checked here are asserted. Not covered locally (server-only): the
Docker Manager behaviour (V), the production-tag images, the teardown and the real GHCR pull.
Where the server has no libxml, `rehearsal_harness` stands in for `query_to_xml`/`xpath`.
"""

import asyncio
import contextlib
import hashlib
import os
import re
import socket
import subprocess
import tempfile
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import asyncpg
import pytest
import rehearsal_rows as rows
from conversion_world import seed_mirror
from migrate_harness import needs_db, require_dsn
from rehearsal_harness import (
    REHEARSAL,
    compose,
    compose_script,
    config,
    interpolate,
    need_tools,
    run_compose,
    run_dir,
    run_script,
    start_script,
    stop_process,
    xml_options,
)
from test_p11_oneoffs import _exec, _legacy

from yawmi.db.migrate import BASELINE_UPTO, MIGRATIONS_DIR, file_number

R = REHEARSAL
CONVERT_SOURCE = (Path(__file__).parents[1] / "yawmi" / "convert_mirror.py").read_text(
    encoding="utf-8"
)
OWNER = "00000000-0000-7000-8000-000000000001"
DAY = "raqib-2026-12-09"
ENV = {"api": "yawmi-rehearsal-api.yml", "e2e": "yawmi-rehearsal-e2e.yml"}


class Dress:
    """One run: its scratch folder, the step log and the values one step hands the next."""

    def __init__(self, work: Path, dsn: str) -> None:
        self.work, self.dsn, self.log, self.v = work, dsn, [], {}

    def step(self, sid: str, path: str, *, ok: bool = True, api: bool = False, **env: str) -> str:
        file = R / path if not path.startswith("/") else Path(path)
        done = run_compose(file, self.work, self.dsn, api=api, rehearse=True, **env)
        self.log.append(f"== {sid} {file.name} {env} rc={done.returncode}\n{done.stdout.rstrip()}")
        if done.stderr.strip():
            self.log.append(f"stderr: {done.stderr.strip()[:300]}")
        if ok:
            assert done.returncode == 0, f"{sid}: {done.stdout}{done.stderr}"
        return done.stdout

    def counts(self, sid: str, label: str, db: str = "raqib", compare: str = "") -> str:
        return self.step(
            sid, "yawmi-rehearsal-counts.yml", REHEARSAL_DB=db, REHEARSAL_LABEL=label,
            REHEARSAL_COMPARE_TO=compare,
        )  # fmt: skip

    def migrate(self, sid: str, db: str, args: str, *, ok: bool = True) -> str:
        out = self.step(
            sid, "copy-yawmi-migrate.yml", api=True, ok=ok, YAWMI_DB_NAME=db,
            YAWMI_BACKUP_FILE=self.v["backup_file"], YAWMI_BACKUP_SHA256=self.v["backup_sha"],
            YAWMI_MIGRATE_ARGS=args,
        )  # fmt: skip
        if ok:
            assert f"backup sha256={self.v['backup_sha']}" in out, out
        return out

    def migrate_to_head(self, sid: str, db: str) -> None:
        """`migrate` with no `--to` on a database at the baseline, dry run then real, by the same
        file and guards as every other migrate step: every file after the baseline is applied."""
        later = [
            path.name
            for path in sorted(MIGRATIONS_DIR.glob("[0-9][0-9][0-9][0-9]_*.sql"))
            if file_number(path.name) > BASELINE_UPTO
        ]
        assert later, "no migration after the baseline: this step has nothing to apply"
        plan = self.migrate(f"{sid}a", db, "--dry-run")
        _line(plan, rf"^plan: up {re.escape(' '.join(later))}$")
        done = self.migrate(f"{sid}b", db, "")
        for name in later:
            _line(done, rf"^applied {re.escape(name)}$")
        _line(done, r"^verify=ok$")

    def counts_file(self, label: str) -> str:
        return (run_dir(self.work) / "work" / f"counts-{label}.txt").read_text(encoding="utf-8")


def _port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def _up(url: str, seconds: int = 40) -> bool:
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        try:
            if urllib.request.urlopen(url, timeout=2).status == 200:
                return True
        except OSError:
            time.sleep(0.5)
    return False


class _Web(BaseHTTPRequestHandler):
    """Stands for the web container: `/` with a Content-Security-Policy header."""

    def do_GET(self) -> None:
        self.send_response(200)
        self.send_header("Content-Security-Policy", "default-src 'self'")
        self.end_headers()
        self.wfile.write(b"ok")

    def log_message(self, *args: object) -> None:
        return


def _line(out: str, pattern: str) -> re.Match[str]:
    match = re.search(pattern, out, re.MULTILINE)
    assert match, f"{pattern!r} not in:\n{out}"
    return match


def holds(row: str, problems: list[str]) -> None:
    """An acceptance row of the task: the problems it finds are the failure message."""
    assert not problems, f"{row}: {problems}"


def _cluster(dsn: str, *sql: str) -> None:
    asyncio.run(_exec(dsn, *sql))


@needs_db
def test_dress_rehearsal(tmp_path: Path) -> None:
    dsn = require_dsn()
    base = dsn.rsplit("/", 1)[0]
    d = Dress(tmp_path, dsn)
    api_file = R / ENV["api"]
    _cluster(
        dsn,
        "DROP DATABASE IF EXISTS yawmi WITH (FORCE)",
        "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'raqib_admin')"
        " THEN CREATE ROLE raqib_admin SUPERUSER LOGIN; END IF; END $$",
    )
    app: list = []
    web = ThreadingHTTPServer(("127.0.0.1", 0), _Web)
    threading.Thread(target=web.serve_forever, daemon=True).start()

    def start_app(sid: str, db: str) -> int:
        port = _port()
        script, resolved = compose_script(
            api_file, tmp_path, dsn, service="api", rehearse=True, YAWMI_DB_NAME=db,
            rewrite={
                "/usr/local/bin/yawmi-entrypoint": "yawmi-entrypoint",
                "--host 0.0.0.0": "--host 127.0.0.1",
                "--port 8000": f"--port {port}",
            },
        )  # fmt: skip
        proc = start_script(script, tmp_path, dsn, api=True, **resolved)
        app.append((proc, port))
        up = _up(f"http://127.0.0.1:{port}/v1/health/live")
        d.log.append(f"== {sid} app on {db}: live={'200' if up else 'down'}")
        assert up, stop_process(*app.pop())[-500:]
        return port

    def stop_app(sid: str) -> None:
        proc, port = app.pop()
        out = stop_process(proc, port)
        d.log.append(
            f"== {sid} app stopped; error_lines={len(re.findall(r'ERROR', out))}"
            f" legacy_raqib_schema_lines={len(re.findall('legacy raqib schema', out))}"
        )

    def probe(sid: str, mode: str, label: str, db: str, port: int, *, green: bool = True) -> str:
        rewrite = {
            '"http://yawmi-rehearsal-" + ("web:8080" if web else "api:8000")': (
                f'"http://127.0.0.1:" + ("{web.server_port}" if web else "{port}")'
            ),
            "PACE = 0.6": "PACE = 0.05",
        }
        done = run_compose(
            R / ENV["e2e"], tmp_path, dsn, api=True, rehearse=True, rewrite=rewrite,
            REHEARSAL_PROBE=mode, REHEARSAL_COUNTS=label, YAWMI_DB_NAME=db,
        )  # fmt: skip
        d.log.append(f"== {sid} e2e {mode} {label} rc={done.returncode}\n{done.stdout.rstrip()}")
        if done.returncode != (0 if green else 1):
            tail = stop_process(*app.pop())[-2000:] if app else ""
            pytest.fail(f"{done.stdout}{done.stderr}\napp tail:\n{tail}")
        return done.stdout

    try:
        # -- production stand-in: a legacy database at 0004 with a seeded mirror and two habits
        _legacy("0004")

        async def seed() -> None:
            conn = await asyncpg.connect(dsn)
            try:
                await seed_mirror(conn)
                # production's raqib schema has `facts`, which loader 2's denied probe reads; the
                # stub does not
                await conn.execute("CREATE TABLE IF NOT EXISTS raqib.facts (id int)")
                await conn.execute(
                    "INSERT INTO yawmi.habits (code, title_ar, kind, target_per_period, period,"
                    " start_day, created_by) VALUES ('h1', 'x', 'boolean', 1, 'day', current_date,"
                    " 'user'), ('h2', 'y', 'count', 3, 'week', current_date, 'user')"
                )
            finally:
                await conn.close()

        asyncio.run(seed())
        work = run_dir(tmp_path)
        backup = work / "backup"
        backup.mkdir(exist_ok=True)
        dump = backup / f"{DAY}.dump"
        pg = subprocess.run(
            ["pg_dump", "-h", "127.0.0.1", "-p", dsn.rsplit(":", 1)[1].split("/")[0], "-U", "postgres",
             "-Fc", "-n", "raqib", "-n", "yawmi", "-n", "yawmi_ro", "-f", str(dump), "raqib"],
            capture_output=True, text=True, check=False,
        )  # fmt: skip
        assert pg.returncode == 0, pg.stderr
        sha = hashlib.sha256(dump.read_bytes()).hexdigest()
        (backup / f"{DAY}.sha256").write_text(f"{sha}  {DAY}.dump\n", newline="\n")
        (backup / "latest").write_text(f"{DAY}\n", newline="\n")
        q1 = config(R / "yawmi-rehearsal-restore.yml", "q1")
        (work / "cfg").mkdir(exist_ok=True)
        (work / "cfg" / "q1.sql").write_text(q1, newline="\n")
        counts = run_script(
            "psql -d raqib -At -f cfg/q1.sql",
            tmp_path,
            dsn,
            rehearse=True,
            PGOPTIONS=xml_options(dsn),
        )
        (backup / f"{DAY}.counts").write_text(counts.stdout, newline="\n")

        # -- S3 fetch, S4 restore (reset path), S5 counts c0 and P11 (c)
        out = d.step("S3", "yawmi-rehearsal-fetch.yml")
        _line(out, rf"^fetch dump={DAY}\.dump bytes=\d+ sha256=ok counts_after=no$")
        perm = _line(out, r"^fetch admin_pw_perm=(\S+ \S+)$").group(1)
        out = d.step(
            "S4", "yawmi-rehearsal-restore.yml", REHEARSAL_ADMIN_PW_PERM=perm, REHEARSAL_RESET="yes"
        )
        for pattern in (r"^restore pg_restore=0$", r"^restore counts=match file=counts tables=\d+$", r"^restore reset_cleared=\d+$",
                        r"^restore ledger=.*0004_local_goals\.sql$"):  # fmt: skip
            _line(out, pattern)
        c0 = d.counts("S5", "c0")
        for pattern in (r"^q2=skipped", r"^m5=n/a$", r"^meditation=n/a$", r"^yawmi\.habits\|2$"):
            _line(c0, pattern)
        holds(
            "row 9 S5p",
            rows.row9_problems(d.step("S5p", "copy-yawmi-counts.yml", YAWMI_DB_NAME="raqib"), c0),
        )

        # -- S6d the pre-flight backup by W20 S2.3's own file (stays in work for R5, never migrate)
        out = d.step("S6d", "copy-yawmi-db-5-backup.yml", YAWMI_DB_NAME="raqib")
        d.v["pre_file"] = _line(
            out, r"pre-flight dump \S*/(yawmi-pre-0005-\S+\.dump) objects="
        ).group(1)
        d.v["pre_sha"] = _line(out, r"^([0-9a-f]{64}) [ *]\S*/yawmi-pre-0005-").group(1)
        assert not (run_dir(d.work) / "daily" / d.v["pre_file"]).exists()
        # -- S12k & S13b: rehearse RUNBOOK steps 12 and 13 (D-136) in place of S6s
        need_tools("age", "age-keygen")
        key_out = d.step("S12k", "yawmi-rehearsal-backup-key.yml")
        recipient = _line(key_out, r"^backup_key recipient=(age1\S+)$").group(1)
        assert (run_dir(d.work) / "work" / "rehearsal-age.key").is_file()
        # Stage backup.sh under /yawmi/ so localise() does not rewrite `/work`/`/yawmi/` in CI's checkout path
        staged_backup_sh = run_dir(d.work) / "cfg" / "backup.sh"
        staged_backup_sh.parent.mkdir(parents=True, exist_ok=True)
        staged_backup_sh.write_bytes(
            (REHEARSAL.parents[1] / "deploy" / "backup" / "backup.sh").read_bytes()
        )
        backed = d.step(
            "S13b",
            "yawmi-rehearsal-backup.yml",
            rewrite={
                "/opt/yawmi-backup/backup.sh": "/yawmi/backup.sh",
                "YAWMI_TMP=/tmp": "YAWMI_TMP=/tmp/.",
            },
            YAWMI_BACKUP_AGE_RECIPIENT=recipient,
            YAWMI_DB_NAME="raqib",
        )
        assert "alert=offsite_missing" in backed, backed
        ok_backup = _line(
            backed,
            r"^yawmi-backup: ok file=(yawmi-\S+\.dump\.age) sha256=([0-9a-f]{64}) tables=\d+$",
        )
        d.v["backup_file"] = ok_backup.group(1)
        d.v["backup_sha"] = ok_backup.group(2)
        stem = d.v["backup_file"].removesuffix(".dump.age")
        daily = run_dir(d.work) / "daily"
        for ext in (".dump.age", ".sha256", ".counts"):
            assert (daily / f"{stem}{ext}").is_file(), ext
        assert (daily / f"{stem}.sha256").read_text(encoding="utf-8").split()[0] == d.v[
            "backup_sha"
        ]

        # -- S7 migrate to 0009, S8 c1, S7c/S7d --to 0004 (a finding), re-up, S8b c1b
        d.migrate("S7a", "raqib", "--dry-run --to 0009")
        d.migrate("S7b", "raqib", "--to 0009")
        c1 = d.counts("S8", "c1", compare="c0")
        holds("row 2 S8", rows.row2_problems(c0, c1))
        d.migrate("S7c", "raqib", "--dry-run --to 0004", ok=False)
        down = d.migrate("S7d", "raqib", "--to 0004", ok=False)
        d.v["to_0004_exit"] = _line(down, r"^exit=(\d+) class=").group(1)
        d.counts("S8c", "c1r", compare="c0")
        d.migrate("S7e", "raqib", "--dry-run --to 0009")
        d.migrate("S7f", "raqib", "--to 0009")
        c1b = d.counts("S8b", "c1b", compare="c0")
        holds("row 2 S8b", rows.row2_problems(c0, c1b))

        # -- S9/S10/S10b conversion, S11 c2, S11p
        dry = d.step(
            "S9",
            "copy-yawmi-convert-mirror.yml",
            api=True,
            YAWMI_DB_NAME="raqib",
            YAWMI_CONVERT_MODE="dry",
        )
        real = d.step(
            "S10",
            "copy-yawmi-convert-mirror.yml",
            api=True,
            YAWMI_DB_NAME="raqib",
            YAWMI_CONVERT_MODE="real",
        )
        assert re.findall(r"^[a-z_.]+=\d+$", dry, re.MULTILINE) == re.findall(
            r"^[a-z_.]+=\d+$", real, re.MULTILINE
        )
        again = d.step(
            "S10b",
            "copy-yawmi-convert-mirror.yml",
            api=True,
            YAWMI_DB_NAME="raqib",
            YAWMI_CONVERT_MODE="real",
        )
        assert "من قبل" in again and not re.search(r"\.(created|written)=", again), again
        c2 = d.counts("S11", "c2", compare="c1b")
        holds("row 3 S11", rows.row3_problems(c1b, c2, real, CONVERT_SOURCE))
        for pattern in (r"^outcomes_unmapped\|0$", r"^cards_unmapped\|0$", r"^milestones_unmapped\|0$",
                        r"^outcomes_left_with_O_code\|0$", r"^m5=0$"):  # fmt: skip
            _line(c2, pattern)
        p11 = d.step("S11p", "copy-yawmi-counts.yml", YAWMI_DB_NAME="raqib")
        holds("row 9 S11p", rows.row9_problems(p11, c2))
        assert rows.M5.search(p11)[1] == "0" and rows.M5.search(c2)[1] == "0"  # row 10
        c2b = d.counts("S11b", "c2b", compare="c2")
        assert "diff=none" in c2b

        # -- S12 post-conversion migrations, S13 c3
        d.migrate("S12a", "raqib", "--dry-run --to 0020")
        d.migrate("S12b", "raqib", "--to 0020")
        c3 = d.counts("S13", "c3", compare="c2")
        holds("row 4 S13", rows.row4_problems(c2, c3))

        # -- S14 move dump, S15 baseline into yawmi, S16 move restore, S17 c4
        out = d.step("S14", "copy-yawmi-db-move-1-dump.yml")
        move_file = _line(out, r"dump (\S+\.dump) objects=").group(1)
        move_sha = _line(out, r"sha256=([0-9a-f]{64})").group(1)
        assert (run_dir(d.work) / "daily" / Path(move_file).name).is_file()  # 70:70's volume
        # RUNBOOK 15.2: guard (b) fingerprints the point of return, never the move dump; and
        # `--to 0020`, since the move restores only onto the baseline's set (0021 comes after)
        for sid, args in (
            ("S15a", "--dry-run --baseline --to 0020"),
            ("S15b", "--baseline --to 0020"),
        ):
            d.migrate(sid, "yawmi", args)
        d.step(
            "S16",
            "copy-yawmi-db-move-2-restore.yml",
            YAWMI_MOVE_DUMP=move_file,
            YAWMI_MOVE_SHA256=move_sha,
        )
        c4 = d.counts("S17", "c4", db="yawmi", compare="c3")
        holds("row 5 S17", rows.row5_problems(c3, c4, c4))
        holds(
            "row 9 S17p",
            rows.row9_problems(d.step("S17p", "copy-yawmi-counts.yml", YAWMI_DB_NAME="yawmi"), c4),
        )

        # -- S17m the files after the baseline (0021 onward) on yawmi, before any app starts on
        # it: the image reads their columns (0026's devices.prev_refresh_hash), and an app on a
        # database below its head answers 500. After c4 and S17p, which compare the move itself
        d.migrate_to_head("S17m", "yawmi")

        # -- S18 app on yawmi, S19 E2 full
        port = start_app("S18", "yawmi")
        e2e = probe("S19", "full", "c4", "yawmi", port)
        assert re.findall(r"^e2e \w+=(\w+)", e2e, re.MULTILINE) and "=fail" not in e2e
        # the red twin on the real app: one expected habits count off by one
        counts = d.counts_file("c4")
        off = re.sub(
            r"^(habits\|owner=)(\d+)",
            lambda m: f"{m[1]}{int(m[2]) + 1}",
            counts,
            flags=re.MULTILINE,
        )
        assert off != counts
        (run_dir(tmp_path) / "work" / "counts-c4bad.txt").write_text(off, newline="\n")
        red = probe("S19r", "read", "c4bad", "yawmi", port, green=False)
        failed_lines = re.findall(r"^e2e .+=fail.*$", red, re.MULTILINE)
        assert failed_lines == ["e2e habits=fail count"], red
        assert re.findall(r"^e2e \w+=ok", red, re.MULTILINE), red
        stop_app("S18r")

        # -- S20 rollback of the move: the app on raqib, the read journey. The same image, so
        # raqib first goes to the same head as yawmi did at S17m (S20m); R3 later takes it to 0005
        d.migrate_to_head("S20m", "raqib")
        port = start_app("S20a", "raqib")
        probe("S20b", "read", "c3", "raqib", port)
        stop_app("S20c")

        # -- L: a synthetic account, link-user dry/real/real, c5
        c4e = d.counts("L0", "c4e", db="yawmi")
        port = start_app("L0a", "yawmi")
        made = d.step("L1", "yawmi-rehearsal-account.yml", REHEARSAL_DB="yawmi")
        users = rows.q1(c4e)["yawmi.users"] + 1
        assert re.search(rf"^account created=1 users={users} devices=1$", made, re.MULTILINE), made
        raw = compose(R / "yawmi-rehearsal-account.yml")["services"]["step"]["environment"]
        sub = interpolate(raw["REHEARSAL_SYNTH_SUB"], {})
        counted = []
        for sid, mode in (("L2", "dry"), ("L3", "real"), ("L4", "real")):
            out = d.step(
                sid,
                "copy-yawmi-link-user.yml",
                api=True,
                YAWMI_DB_NAME="yawmi",
                YAWMI_LINK_SUB=sub,
                YAWMI_LINK_MODE=mode,
            )
            assert "@" not in out and "email=" not in out
            counted.append(
                re.findall(r"^devices=1 active_devices=\d+ pairing_codes=0$", out, re.MULTILINE)
            )
            assert out.rstrip().endswith("exit=0 class=none"), out
        assert len(counted[0]) == 1 and counted[1] == counted[0]  # L2 and L3: the count line, equal
        assert counted[2] == []  # L4: already linked, no count line
        stop_app("L4b")
        c5 = d.counts("L5", "c5", db="yawmi", compare="c4e")
        holds("L5", rows.l5_problems(c5))

        # -- R2 dump, RF restore, RFc compare
        out = d.step("R2", "copy-yawmi-dump.yml", YAWMI_DB_NAME="yawmi")
        r2_file = _line(out, r"^dump file=(\S+) bytes=\d+ sha256=").group(1)
        r2_sha = _line(out, r"sha256=([0-9a-f]{64})").group(1)
        assert (run_dir(d.work) / "daily" / r2_file).is_file()
        rf = d.step(
            "RF",
            "copy-yawmi-restore-dump.yml",
            YAWMI_DB_NAME="yawmi",
            YAWMI_RESTORE_FILE=r2_file,
            YAWMI_RESTORE_SHA256=r2_sha,
        )
        c5f = d.counts("RFc", "c5f", db="yawmi", compare="c5")
        # row 8: RF's own per-table counts are c5's Q1, diff=none on Q1/Q6, Q3, Q7 and Q9 equal
        assert "diff=none" in c5f, c5f
        assert rows.q1(rf) == rows.q1(c5) and rows.ledger(rf) == rows.ledger(c5), rf
        assert rows.ledger(c5f) == rows.ledger(c5) and "behind=0" in c5f
        q9 = lambda text: re.findall(r"^q9 .*$", text, re.MULTILINE)
        assert q9(c5) and q9(c5f) == q9(c5)

        # -- R3 migrate down to 0005 on raqib, R5a/R4/R5b/R6, R9
        d.counts("R3a", "r3")
        d.migrate("R3b", "raqib", "--dry-run --to 0005")
        d.migrate("R3c", "raqib", "--to 0005")
        d.counts("R3d", "r3d")
        out = d.step(
            "R5a", "yawmi-rehearsal-lastresort.yml", ok=False, REHEARSAL_BACKUP_FILE=d.v["pre_file"],
            REHEARSAL_BACKUP_SHA256=d.v["pre_sha"],
        )  # fmt: skip
        assert "lastresort sha256=ok" in out and not re.search(r"lastresort drop=exit=0\b", out), (
            out
        )
        # 0015_down's WARNING does not reach stderr: the role count is what shows it. Before the
        # drop the four roles are there (yawmi_account_delete kept: `yawmi` still grants it)
        assert "lastresort roles_before=4 account_delete=yes" in out.splitlines(), out
        assert "diff=none" in d.counts("R5ac", "r5a", compare="r3d")
        out = d.step("R4", "copy-yawmi-drop-db.yml", YAWMI_DROP_DB="yawmi")
        assert "yawmi=dropped" in out or "dropped" in out, out
        out = d.step(
            "R5b", "yawmi-rehearsal-lastresort.yml", REHEARSAL_BACKUP_FILE=d.v["pre_file"],
            REHEARSAL_BACKUP_SHA256=d.v["pre_sha"],
        )  # fmt: skip
        for pattern in (
            r"^lastresort ledger_last=0004_local_goals\.sql$",
            r"^lastresort habits=2$",
        ):
            _line(out, pattern)
        # RUNBOOK 4د drops `yawmi_account_delete` first (W18): R5b leaves no role of the plan
        assert "lastresort roles_left=0 account_delete=no" in out.splitlines(), out
        for sid, name in (("R6a", "2-role"), ("R6b", "3-web"), ("R6c", "4-goals")):
            d.step(sid, f"copy-yawmi-db-{name}.yml")
        r9 = d.counts("R9", "r9", compare="c0")
        d.log.append(f"== chain R row 7 (R9 vs c0): {'diff=none' if 'diff=none' in r9 else 'DIFF'}")
        assert "diff=none" in r9, r9
    finally:
        for proc, port in app:
            stop_process(proc, port)
        web.shutdown()
        text = "\n".join(d.log)
        log = os.environ.get("YAWMI_DRESS_LOG") or str(
            Path(tempfile.gettempdir()) / "yawmi-dress.log"
        )
        Path(log).write_text(text, encoding="utf-8", newline="\n")
        _cluster(
            dsn,
            "DROP DATABASE IF EXISTS yawmi WITH (FORCE)",
            "DROP DATABASE IF EXISTS yawmi_restore_check WITH (FORCE)",
            "ALTER DATABASE raqib OWNER TO postgres",
        )
        for db in ("raqib", "template1"):
            with contextlib.suppress(Exception):
                _cluster(
                    base + "/" + db,
                    "DROP SCHEMA IF EXISTS yawmi CASCADE",
                    "DROP OWNED BY raqib_admin",
                )
        _cluster(dsn, "DROP ROLE IF EXISTS raqib_admin")
