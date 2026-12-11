"""W19 Stage P: `yawmi-rehearsal-restore.yml` (S4) and `yawmi-rehearsal-counts.yml` (S5, S8, ...).

Static rules (structure, the cluster guard, the queries of the task's "Count queries" section as
text, nothing printed but counts and fixed words) and the flow of each script run with stand-in
`psql` / `pg_restore` / `chown` (no database needed): what a reset deletes, what a refusal does
before any change, what the compare prints. The queries themselves run against a seeded database in
`test_counts_queries_on_local_pg` (another test file).
"""

import os
import re
import shutil
import stat
import subprocess
from pathlib import Path

import pytest
from rehearsal_harness import REHEARSAL, clean_env, compose, config, localise, run_dir

REPO = REHEARSAL.parents[1]
RESTORE = REHEARSAL / "yawmi-rehearsal-restore.yml"
COUNTS = REHEARSAL / "yawmi-rehearsal-counts.yml"
SH = shutil.which("sh")
DSN = "postgresql://postgres@127.0.0.1:1/x"
GUARD = "psql -d postgres -Atc 'SHOW cluster_name'"
PW_PERM = "0:10001 640"


def _flat(text: str) -> str:
    return " ".join(text.split())


def _service(path: Path) -> dict:
    (service,) = compose(path)["services"].values()
    return service


# The queries as the task's "Count queries" section gives them (whitespace is not compared).
Q1 = r"""SELECT table_schema || '.' || table_name || '|' ||
       (xpath('/row/c/text()',
              query_to_xml(format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name),
                           false, true, '')))[1]::text
FROM information_schema.tables
WHERE table_schema IN ('raqib', 'raqib_chat', 'yawmi') AND table_type = 'BASE TABLE'
ORDER BY table_schema, table_name;"""
Q2 = r"""SELECT c.table_name || '|owner=' ||
       (xpath('/row/o/text()', query_to_xml(format(
          'SELECT count(*) FILTER (WHERE user_id = %L) AS o FROM yawmi.%I',
          '00000000-0000-7000-8000-000000000001', c.table_name), false, true, '')))[1]::text
       || '|other=' ||
       (xpath('/row/x/text()', query_to_xml(format(
          'SELECT count(*) FILTER (WHERE user_id IS DISTINCT FROM %L) AS x FROM yawmi.%I',
          '00000000-0000-7000-8000-000000000001', c.table_name), false, true, '')))[1]::text
FROM information_schema.columns c
JOIN information_schema.tables t USING (table_schema, table_name)
WHERE c.table_schema = 'yawmi' AND c.column_name = 'user_id' AND t.table_type = 'BASE TABLE'
ORDER BY c.table_name;"""
Q3 = "string_agg(filename, ',' ORDER BY filename) FROM yawmi.schema_migrations;"
Q4 = r"""SELECT 'outcomes_unmapped|' || count(*) FROM raqib.goals g
 WHERE NOT EXISTS (SELECT 1 FROM yawmi.goal_ref_map m
                   WHERE m.user_id = '00000000-0000-7000-8000-000000000001' AND m.old_ref = g.code)
UNION ALL
SELECT 'cards_unmapped|' || count(*) FROM raqib.notion_cards c
 WHERE NOT EXISTS (SELECT 1 FROM yawmi.goal_ref_map m
                   WHERE m.user_id = '00000000-0000-7000-8000-000000000001' AND m.old_ref = c.page_id)
UNION ALL
SELECT 'milestones_unmapped|' || count(*) FROM raqib.notion_milestones n
 WHERE NOT EXISTS (SELECT 1 FROM yawmi.goal_ref_map m
                   WHERE m.user_id = '00000000-0000-7000-8000-000000000001' AND m.old_ref = n.page_id)
UNION ALL
SELECT 'outcomes_left_with_O_code|' || count(*) FROM yawmi.outcomes WHERE code !~ '^G-';"""
Q5 = (
    "SELECT 'goals|' || count(*) FROM raqib.goals UNION ALL SELECT 'cards|' || count(*) FROM "
    "raqib.notion_cards UNION ALL SELECT 'milestones|' || count(*) FROM raqib.notion_milestones "
    "UNION ALL SELECT 'cycles|' || count(*) FROM raqib.cycles UNION ALL SELECT 'kpis|' || count(*) "
    "FROM raqib.kpis UNION ALL SELECT 'kpi_readings|' || count(*) FROM raqib.kpi_readings;"
)
Q6 = r"""SELECT table_schema || '.' || table_name || '|md5=' ||
       (xpath('/row/h/text()', query_to_xml(format(
          'SELECT md5(coalesce(string_agg(to_jsonb(t)::text, chr(10) ORDER BY to_jsonb(t)::text COLLATE "C"), '''')) AS h FROM %I.%I t',
          table_schema, table_name), false, true, '')))[1]::text
FROM information_schema.tables
WHERE table_schema IN ('raqib', 'raqib_chat', 'yawmi') AND table_type = 'BASE TABLE'
  AND NOT (table_schema = 'yawmi' AND table_name = 'schema_migrations')
ORDER BY table_schema, table_name;"""
Q7 = r"""WITH s AS (
  SELECT n.nspname AS sch, c.relname AS tbl, a.attname AS col,
         pg_get_serial_sequence(format('%I.%I', n.nspname, c.relname), a.attname) AS seq
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  WHERE c.relkind IN ('r', 'p') AND n.nspname = 'yawmi')
SELECT 'q7 sequences=' || count(*) || ' behind=' || count(*) FILTER (WHERE
         coalesce(pg_sequence_last_value(seq::regclass), 0) <
         coalesce((xpath('/row/m/text()', query_to_xml(format('SELECT max(%I) AS m FROM %I.%I', col, sch, tbl),
                                                        false, true, '')))[1]::text::bigint, 0))
FROM s WHERE seq IS NOT NULL;"""
Q8 = "SELECT 'meditation=' || count(*) FROM yawmi.breath_sessions WHERE kind = 'meditation';"
Q10 = r"""SELECT 'm5=' || count(*) FROM yawmi.habits h
WHERE h.outcome IS NOT NULL AND h.outcome !~ '^G-[0-9a-f]{8}$'
  AND NOT EXISTS (SELECT 1 FROM yawmi.users u WHERE u.id = h.user_id AND u.is_owner);"""


# ---- S4 restore: static -----------------------------------------------------------------------


def test_restore_file_shape() -> None:
    data = compose(RESTORE)
    service = _service(RESTORE)
    assert data["name"] == "yawmi-rehearsal-step" and list(data["services"]) == ["step"]
    assert service["image"] == "postgres:16-alpine" and service["networks"] == [
        "yawmi_rehearsal_net"
    ]
    assert sorted(service["volumes"]) == [
        "yawmi_rehearsal_admin:/run/raqib",  # rw: the last step applies S3's owner and mode
        "yawmi_rehearsal_app:/run/yawmi:ro",
        "yawmi_rehearsal_daily:/daily",  # rw: a reset clears S6s/S14 dumps there (round 2)
        "yawmi_rehearsal_work:/work",
    ]
    # the only capabilities: read a 0400 file owned by uid 70, then chown and chmod it
    assert service["cap_drop"] == ["ALL"]
    assert sorted(service["cap_add"]) == ["CHOWN", "DAC_OVERRIDE", "FOWNER"]
    assert service["mem_limit"] == "256m" and service["cpus"] == 0.5
    env = service["environment"]
    assert env["PGHOST"] == "yawmi-rehearsal-pg" and env["PGUSER"] == "raqib_admin"
    assert env["REHEARSAL_ADMIN_PW_PERM"].startswith("${REHEARSAL_ADMIN_PW_PERM:?")
    assert env["REHEARSAL_RESET"] == "${REHEARSAL_RESET:-no}"
    assert not (set(env) & {"PGPASSWORD", "YAWMI_JWT_SECRET"})


def test_restore_guards_the_cluster_before_any_database_work() -> None:
    # the shell only: the heredocs at the top are the files it writes (q1.sql, roles.awk), not calls
    script = re.sub(r"<<'(END_\w+)'\n.*?\n\1\n", "\n", config(RESTORE, "run"), flags=re.DOTALL)
    assert (
        GUARD in script
        and '[ -s "$ERR" ] || echo guard=refused >>"$ERR"; echo guard=refused; exit 1;' in script
    )
    guard = script.index(GUARD)
    first_call = min(
        script.index(word)
        for word in ("DROP DATABASE", "pg_restore", "ALTER ROLE", "-f /tmp/q1.sql")
    )
    assert guard < first_call
    assert "echo cluster_name=yawmi_rehearsal" in script
    assert script.index("echo cluster_name=") > guard


def test_restore_changes_nothing_before_the_backup_and_globals_are_proven() -> None:
    script = config(RESTORE, "run")
    drop = script.index("DROP DATABASE")
    for proof in ("sha256sum -c", "globals.sql ] ||", "REHEARSAL_ADMIN_PW_PERM"):
        assert script.index(proof) < drop, proof


def test_restore_drops_only_the_two_rehearsal_databases_and_only_on_reset() -> None:
    script = config(RESTORE, "run")
    drops = re.findall(r"DROP DATABASE\s+(?:IF EXISTS\s+)?(\w+)", script)
    assert sorted(drops) == ["raqib", "yawmi"]
    assert not re.search(r"DROP\s+(?!DATABASE)\w+", script)
    reset = script.index('[ "$REHEARSAL_RESET" != yes ]')
    assert reset < script.index("else", reset) < script.index("DROP DATABASE")
    assert "CREATE DATABASE raqib OWNER raqib_admin" in script
    assert "refused=schema_yawmi_exists" in script


def test_restore_reset_deletes_exactly_the_work_files_the_task_lists() -> None:
    script = config(RESTORE, "run")
    patterns = re.findall(r"-name '([^']+)'", script)
    assert sorted(patterns) == ["counts-*.txt", "err-*.log", "yawmi-*.dump*"]
    assert "! -name err-restore.log" in script  # the running attempt's own error file
    assert "-delete" in script and "-maxdepth 1" in script
    # the fetched backup and the globals are not matched by any pattern
    for kept in ("raqib-2026-12-01.dump", "raqib-2026-12-01.sha256", "globals.sql"):
        assert not any(_glob(p, kept) for p in ("counts-*.txt", "yawmi-*.dump*", "err-*.log"))
    for deleted in ("counts-c0.txt", "err-fetch.log", "yawmi-pre-0005-20261201T010101Z.dump"):
        assert any(_glob(p, deleted) for p in ("counts-*.txt", "yawmi-*.dump*", "err-*.log"))


def _glob(pattern: str, name: str) -> bool:
    return re.fullmatch(re.escape(pattern).replace(r"\*", ".*"), name) is not None


def test_restore_password_step_silences_statement_logging_first() -> None:
    script = _flat(config(RESTORE, "run"))
    order = [
        "SET LOCAL log_statement = 'none'",
        "SET LOCAL log_min_error_statement = 'panic'",
        "SET LOCAL log_min_duration_statement = -1",
        "ALTER ROLE yawmi_api LOGIN PASSWORD :'yawmi_api_pw'",
    ]
    positions = [script.index(item) for item in order]
    assert positions == sorted(positions)
    assert "\\set yawmi_api_pw `cat /run/yawmi/yawmi_api_pw`" in script
    assert "BEGIN;" in script[: positions[0]] and "COMMIT;" in script[positions[-1] :]


def test_restore_count_query_is_the_backups_own() -> None:
    mine = config(RESTORE, "q1")  # the heredoc the inline script writes (read_only: no configs)
    assert _flat(mine) == _flat(Q1)
    plan = os.environ.get("YAWMI_PLAN_REPO")
    if not plan:
        return  # CI has no plan repo; the leader runs this with it set
    source = Path(plan) / "raqib" / "server" / "backup-restore.yml"
    theirs = compose(source)["configs"]["counts"]["content"]
    assert mine == theirs, "the count query is no longer byte-equal to the backup's"


def test_restore_applies_the_pg_restore_flags_of_the_task_and_verifies_the_rest() -> None:
    script = config(RESTORE, "run")
    assert 'pg_restore --single-transaction --exit-on-error -d raqib "$f"' in script
    assert "--no-owner" not in script and "--no-privileges" not in script
    for word in (
        "restore roles_created=",
        "restore pg_restore=",
        "restore counts=match file=",
        "restore ledger=",
        "restore admin_pw_perm=",
    ):
        assert word in script
    assert script.index("pg_restore --single") < script.index("restore counts=match")
    assert script.index("restore counts=match") < script.index('chown "')


# ---- S5 counts: static ------------------------------------------------------------------------


def test_counts_file_shape() -> None:
    data = compose(COUNTS)
    service = _service(COUNTS)
    assert data["name"] == "yawmi-rehearsal-step" and list(data["services"]) == ["step"]
    assert service["image"] == "postgres:16-alpine" and service["networks"] == [
        "yawmi_rehearsal_net"
    ]
    assert sorted(service["volumes"]) == [
        "yawmi_rehearsal_admin:/run/raqib:ro",
        "yawmi_rehearsal_work:/work",  # rw: writes /work/counts-<label>.txt
    ]
    # root, because it writes /work; DAC_READ_SEARCH only: admin_pw is 70:70 0400
    assert service["cap_drop"] == ["ALL"] and service["cap_add"] == ["DAC_READ_SEARCH"]
    assert service["mem_limit"] == "256m" and service["cpus"] == 0.5
    env = service["environment"]
    assert env["PGHOST"] == "yawmi-rehearsal-pg" and env["PGUSER"] == "raqib_admin"
    assert env["REHEARSAL_DB"].startswith("${REHEARSAL_DB:?")
    assert env["REHEARSAL_LABEL"].startswith("${REHEARSAL_LABEL:?")
    assert env["REHEARSAL_COMPARE_TO"] == "${REHEARSAL_COMPARE_TO:-}"
    script = config(COUNTS, "run")
    assert GUARD in script
    assert script.index(GUARD) < script.index("<<'SQL'")


def _counts_sql() -> str:
    """The SQL the script feeds to psql (the heredoc of the `run` config), whitespace collapsed."""
    script = config(COUNTS, "run")
    return _flat(script.split("<<'SQL'\n", 1)[1].split("\nSQL\n", 1)[0])


def test_counts_runs_the_tasks_queries_verbatim_in_one_read_only_transaction() -> None:
    sql = _counts_sql()
    assert sql.startswith(
        "BEGIN READ ONLY; SET TimeZone='UTC'; SET DateStyle='ISO, YMD'; "
        "SET IntervalStyle='postgres'; SET extra_float_digits=3;"
    )
    assert sql.endswith("COMMIT;")
    assert sql.count("BEGIN") == 1 and sql.count("COMMIT") == 1
    for name, query in {
        "Q1": Q1, "Q2": Q2, "Q4": Q4, "Q5": Q5, "Q6": Q6, "Q7": Q7, "Q8": Q8, "Q10": Q10,
    }.items():  # fmt: skip
        assert _flat(query) in sql, f"{name} is not in the counts file as the task gives it"
    assert "'ledger=' || " + _flat(Q3) in sql
    assert not re.search(r"\b(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|TRUNCATE|COPY)\b", sql)


def test_counts_skips_each_query_whose_objects_are_missing() -> None:
    sql = _counts_sql()
    for line in (
        "\\echo q2=skipped no user_id",
        "\\echo q4=skipped no raqib or user_id",
        "\\echo q5=skipped no raqib",
        "\\echo meditation=n/a",
        "\\echo m5=n/a",
    ):
        assert line in sql, line
    # the gates: Q2 and Q10 on any user_id (0005 adds users.is_owner in the same file), Q4 and Q5 on
    # schema raqib, Q8 on breath_sessions.kind, Q7 and Q9 on variables the script sets
    assert "bool_or(column_name = 'user_id') IS TRUE AS t" in sql
    assert "to_regnamespace('raqib') IS NOT NULL AS r" in sql
    assert "bool_or(table_name = 'breath_sessions' AND column_name = 'kind') IS TRUE AS k" in sql
    assert "SELECT :'r'::bool AND :'t'::bool AS q4 \\gset" in sql
    for gate in ("\\if :t", "\\if :q4", "\\if :r", "\\if :k", "\\if :q7", "\\if :q9"):
        assert gate in sql, gate
    assert sql.count("\\if ") == sql.count("\\endif")


def test_counts_script_decides_q7_q9_and_refuses_bad_names_before_any_query() -> None:
    script = config(COUNTS, "run")
    assert '[ "$REHEARSAL_DB" = yawmi ]' in script and '[ "$REHEARSAL_LABEL" = r9 ]' in script
    refusals = script[: script.index("<<'SQL'")]
    for text in ("REHEARSAL_DB is raqib or yawmi", "REHEARSAL_LABEL", "no counts file"):
        assert text in refusals
    assert "diff=none" in script and "awk '" in script


# ---- both: nothing but counts and fixed words is printed --------------------------------------

SCRIPTS = {"restore": RESTORE, "counts": COUNTS}


@pytest.mark.parametrize("name", sorted(SCRIPTS))
def test_scripts_print_no_content(name: str) -> None:
    run = config(SCRIPTS[name], "run")
    printed = [x for x in run.splitlines() if x.lstrip().startswith(("echo", "printf", "cat "))]
    for line in printed:  # only fixed words, counts, lengths: never a secret or a file's content
        if '>>"$ERR"' in line:
            continue  # a refusal text for the error file
        assert not re.search(r"\$\{?(PGPASSWORD|yawmi_api_pw)|cat /run/|globals\.sql", line), line
    assert "cat /work/globals.sql" not in run
    for number, line in enumerate(run.splitlines(), 1):
        code = line.split("#", 1)[0]
        if not re.search(r"\b(psql|pg_restore|pg_dump)\b", code):
            continue
        if code.lstrip().startswith(("echo", "P=")) or "SHOW cluster_name" in code:
            continue  # the guard's stderr is the container's own, and its stdout is compared
        assert '2>>"$ERR"' in code, (name, number, line)
    assert "VERBOSITY=terse" in run and "ON_ERROR_STOP=1" in run
    assert re.search(r'echo "exit=\$1 class=\$\(c "\$ERR"\)"', run)
    assert re.search(r'echo "exit=0 class=\$\(c "\$ERR"\)"', run)


def test_the_classifier_and_the_guard_are_the_generators() -> None:
    import importlib.util

    spec = importlib.util.spec_from_file_location(
        "build_rehearsal", REPO / "deploy" / "tools" / "build_rehearsal.py"
    )
    assert spec and spec.loader
    build = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(build)
    for path in (RESTORE, COUNTS):
        script = config(path, "run")
        assert build.PG_GUARD.replace("$$", "$").strip() in script
    # restore carries the generators' full word list; the 8192-character limit left the counts job a
    # subset (it raises none of the refusals, only the generic words), each word one of the list
    full = build.CLASSIFY.replace("$$", "$")
    assert "\n".join(x.strip() for x in full.splitlines()) in "\n".join(
        x.strip() for x in config(RESTORE, "run").splitlines()
    )
    words = re.findall(r"'(\w+):", config(COUNTS, "run").split("c() {", 1)[1].split("}\n", 1)[0])
    assert words and set(words) <= set(re.findall(r"'(\w+):", full))


# ---- the flow, with stand-ins -----------------------------------------------------------------

STAND_INS = {
    "psql": r"""#!/bin/sh
echo "psql $*" >> "$FAKE_DIR/calls.log"
case "$*" in
  *"SHOW cluster_name"*) echo "${FAKE_CLUSTER:-yawmi_rehearsal}"; exit 0 ;;
  *"to_regnamespace('yawmi')"*) echo "${FAKE_SCHEMA:-f}"; exit 0 ;;
  *"FROM pg_roles"*) printf 'raqib_admin\npostgres\n'; exit 0 ;;
  *"DROP DATABASE"*) exit 0 ;;
  *"string_agg(filename"*) echo "0001_a.sql,0004_local_goals.sql"; exit 0 ;;
  *"-f /tmp/q1.sql"*|*"-f tmp/q1.sql"*) cat "$FAKE_DIR/restored.counts"; exit 0 ;;
  *"-f tmp/globals.new"*) cp tmp/globals.new "$FAKE_DIR/globals.applied"; exit 0 ;;
esac
cat > "$FAKE_DIR/stdin.sql"
[ -f "$FAKE_DIR/out.txt" ] && cat "$FAKE_DIR/out.txt"
exit "${FAKE_QRC:-0}"
""",
    "pg_restore": '#!/bin/sh\necho "pg_restore $*" >> "$FAKE_DIR/calls.log"\nexit "${FAKE_RESTORE_RC:-0}"\n',
    "pg_isready": "#!/bin/sh\nexit 0\n",
    "chown": '#!/bin/sh\necho "$1" > "$FAKE_DIR/owner"\n',
    "chmod": '#!/bin/sh\necho "$1" > "$FAKE_DIR/mode"\n',
    "stat": '#!/bin/sh\necho "$(cat "$FAKE_DIR/owner") $(cat "$FAKE_DIR/mode")"\n',
}
GLOBALS = """SET default_transaction_read_only = off;
CREATE ROLE yawmi_api;
ALTER ROLE yawmi_api WITH NOSUPERUSER INHERIT NOCREATEROLE NOCREATEDB LOGIN NOREPLICATION NOBYPASSRLS;
CREATE ROLE yawmi_owner;
ALTER ROLE yawmi_owner WITH NOSUPERUSER INHERIT NOCREATEROLE NOCREATEDB NOLOGIN NOREPLICATION NOBYPASSRLS;
CREATE ROLE postgres;
ALTER ROLE raqib_admin WITH SUPERUSER INHERIT CREATEROLE CREATEDB LOGIN REPLICATION BYPASSRLS;
GRANT yawmi_owner TO yawmi_api GRANTED BY raqib_admin;
GRANT pg_monitor TO postgres GRANTED BY raqib_admin;
"""
COUNTS_FILE = "raqib.goals|3\nyawmi.habits|7\n"
STALE = (
    "counts-c0.txt",
    "err-fetch.log",
    "err-counts.log",
    "yawmi-pre-0005-20261201T010101Z.dump",
    "yawmi-pre-0005-20261201T010101Z.dump.sha256",
    "yawmi-move-20261201T020202Z.dump",
    "yawmi-raqib-20261201T030303Z.dump",
    "yawmi-yawmi-20261201T040404Z.dump",
)
KEPT = (
    "globals.sql",
    "raqib-2026-12-01.dump",
    "raqib-2026-12-01.sha256",
    "raqib-2026-12-01.counts",
    "raqib-2026-12-01.counts.after",
)


def _prepare(path: Path, tmp_path: Path) -> tuple[Path, Path, Path]:
    """The scratch run directory with the file's inline script written as `cfg/run.sh` (its
    heredocs write the other files into the scratch `tmp/` when it runs)."""
    if SH is None:
        pytest.skip("sh not on PATH")
    run = run_dir(tmp_path)
    (run / "cfg" / "run.sh").write_text(
        localise(config(path, "run")), encoding="utf-8", newline="\n"
    )
    fake = tmp_path / "fake"
    shims = tmp_path / "bin"
    fake.mkdir(parents=True, exist_ok=True)
    shims.mkdir(parents=True, exist_ok=True)
    for name, body in STAND_INS.items():
        shim = shims / name
        shim.write_text(body, encoding="utf-8", newline="\n")
        shim.chmod(shim.stat().st_mode | stat.S_IXUSR)
    return run, fake, shims


def _run(
    path: Path, tmp_path: Path, **env: str
) -> tuple[subprocess.CompletedProcess[str], Path, Path]:
    run, fake, shims = _prepare(path, tmp_path)
    full = clean_env(DSN, FAKE_DIR=fake.as_posix(), **env)
    full["PATH"] = os.pathsep.join([str(shims), full["PATH"]])
    assert SH is not None
    done = subprocess.run(
        [SH, "cfg/run.sh"],
        cwd=run,
        env=full,
        check=False,
        capture_output=True,
        encoding="utf-8",
        errors="replace",
    )
    return done, run, fake


def _seed_restore(tmp_path: Path, *, sha_ok: bool = True) -> Path:
    import hashlib

    run = run_dir(tmp_path)
    work = run / "work"
    dump = b"a stand-in for a dump"
    digest = hashlib.sha256(dump).hexdigest() if sha_ok else "0" * 64
    (work / "raqib-2026-12-01.dump").write_bytes(dump)
    (work / "raqib-2026-12-01.sha256").write_text(
        f"{digest}  raqib-2026-12-01.dump\n", newline="\n"
    )
    (work / "raqib-2026-12-01.counts").write_text(COUNTS_FILE, newline="\n")
    (work / "globals.sql").write_text(GLOBALS, newline="\n")
    return work


def _restore(tmp_path: Path, **env: str):
    env.setdefault("REHEARSAL_RESET", "no")
    fake = tmp_path / "fake"
    fake.mkdir(parents=True, exist_ok=True)
    (fake / "restored.counts").write_text(COUNTS_FILE, newline="\n")
    return _run(
        RESTORE,
        tmp_path,
        PGDATABASE="postgres",
        REHEARSAL_ADMIN_PW_PERM=env.pop("PW_PERM", PW_PERM),
        **env,
    )


def test_restore_happy_path_prints_fixed_lines_and_applies_only_new_roles(tmp_path: Path) -> None:
    _seed_restore(tmp_path)
    done, _, fake = _restore(tmp_path)
    assert done.returncode == 0, done.stdout + done.stderr
    assert done.stdout.splitlines() == [
        "cluster_name=yawmi_rehearsal",
        "restore roles_created=2",
        "restore pg_restore=0",
        "restore counts=match file=counts tables=2",
        "restore ledger=0001_a.sql,0004_local_goals.sql",
        f"restore admin_pw_perm={PW_PERM}",
        "exit=0 class=none",
    ]
    applied = (fake / "globals.applied").read_text()
    assert "CREATE ROLE yawmi_api;" in applied and "CREATE ROLE yawmi_owner;" in applied
    assert "postgres" not in applied and "ALTER ROLE raqib_admin" not in applied  # existing roles
    assert "GRANT yawmi_owner TO yawmi_api" in applied and "NOLOGIN" in applied
    assert "WITH SUPERUSER" not in applied
    calls = (fake / "calls.log").read_text()
    assert "DROP DATABASE" not in calls  # no reset asked
    assert (
        "pg_restore --single-transaction --exit-on-error -d raqib work/raqib-2026-12-01.dump"
        in calls
    )
    stdin = (fake / "stdin.sql").read_text()
    assert stdin.index("SET LOCAL log_statement") < stdin.index("ALTER ROLE yawmi_api")
    for text in (done.stdout, done.stderr):
        assert "yawmi_api_pw" not in text and "j" * 12 not in text


def test_restore_prefers_counts_after_when_the_dump_drifted(tmp_path: Path) -> None:
    work = _seed_restore(tmp_path)
    (work / "raqib-2026-12-01.counts").write_text("raqib.goals|1\n", newline="\n")
    (work / "raqib-2026-12-01.counts.after").write_text(COUNTS_FILE, newline="\n")
    done, _, _ = _restore(tmp_path)
    assert done.returncode == 0, done.stdout + done.stderr
    assert "restore counts=match file=counts.after tables=2" in done.stdout.splitlines()


def test_restore_counts_mismatch_stops_before_the_password_perm(tmp_path: Path) -> None:
    work = _seed_restore(tmp_path)
    (work / "raqib-2026-12-01.counts").write_text("raqib.goals|4\nyawmi.habits|7\n", newline="\n")
    done, _, fake = _restore(tmp_path)
    assert done.returncode == 7
    assert "restore counts=mismatch" in done.stdout and "admin_pw_perm" not in done.stdout
    assert not (fake / "owner").exists()


def test_restore_refuses_an_existing_schema_without_reset(tmp_path: Path) -> None:
    work = _seed_restore(tmp_path)
    (work / "counts-c0.txt").write_text("raqib.goals|3\n", newline="\n")
    done, _, fake = _restore(tmp_path, FAKE_SCHEMA="t")
    assert done.returncode == 1
    assert done.stdout.splitlines() == [
        "cluster_name=yawmi_rehearsal",
        "restore refused=schema_yawmi_exists",
        "exit=1 class=other",
    ]
    assert (work / "counts-c0.txt").exists()
    assert "DROP DATABASE" not in (fake / "calls.log").read_text()
    assert not (fake / "globals.applied").exists()


def test_restore_reset_clears_work(tmp_path: Path) -> None:
    work = _seed_restore(tmp_path)
    for name in STALE:
        (work / name).write_text("x", newline="\n")
    done, _, fake = _restore(tmp_path, FAKE_SCHEMA="t", REHEARSAL_RESET="yes")
    assert done.returncode == 0, done.stdout + done.stderr
    assert f"restore reset_cleared={len(STALE)}" in done.stdout.splitlines()
    left = sorted(p.name for p in work.iterdir() if p.is_file())
    assert left == sorted((*KEPT[:4], "err-restore.log"))
    for name in STALE:
        assert not (work / name).exists(), name
    calls = (fake / "calls.log").read_text()
    drops = [line for line in calls.splitlines() if "DROP DATABASE" in line]
    assert len(drops) == 1 and calls.index("DROP DATABASE") < calls.index("pg_restore")
    assert "DROP DATABASE IF EXISTS raqib WITH (FORCE)" in drops[0]
    assert "DROP DATABASE IF EXISTS yawmi WITH (FORCE)" in drops[0]
    assert "CREATE DATABASE raqib OWNER raqib_admin" in drops[0]


def test_restore_reset_clears_the_daily_volume_too(tmp_path: Path) -> None:
    """S6s's staged backup and S14's move dump live in the daily volume (70:70, D-132): a reset
    clears them there too, so no plaintext dump of an earlier attempt is left behind."""
    service = next(iter(compose(RESTORE)["services"].values()))
    assert "yawmi_rehearsal_daily:/daily" in service["volumes"]
    _seed_restore(tmp_path)
    daily = run_dir(tmp_path) / "daily"
    daily.mkdir(exist_ok=True)
    old = ("yawmi-pre-0005-20261201T010101Z.dump", "yawmi-move-20261201T020202Z.dump")
    for name in old:
        (daily / name).write_text("x", newline="\n")
    done, _, _ = _restore(tmp_path, FAKE_SCHEMA="t", REHEARSAL_RESET="yes")
    assert done.returncode == 0, done.stdout + done.stderr
    assert f"restore reset_cleared={len(old)}" in done.stdout.splitlines()
    assert sorted(p.name for p in daily.iterdir()) == []


def test_restore_refuses_before_any_change(tmp_path: Path) -> None:
    # another cluster: the guard refuses, nothing else runs
    _seed_restore(tmp_path)
    done, _, fake = _restore(tmp_path, FAKE_CLUSTER="production", FAKE_SCHEMA="t")
    assert done.returncode == 1 and done.stdout.strip() == "guard=refused"
    assert "DROP DATABASE" not in (fake / "calls.log").read_text()


def test_restore_refuses_a_sha_mismatch_and_a_bad_perm_before_dropping(tmp_path: Path) -> None:
    _seed_restore(tmp_path, sha_ok=False)
    done, _, fake = _restore(tmp_path, FAKE_SCHEMA="t", REHEARSAL_RESET="yes")
    assert done.returncode == 1 and done.stdout.splitlines()[-1] == "exit=1 class=sha_mismatch"
    assert "DROP DATABASE" not in (fake / "calls.log").read_text()
    bad, _, _ = _restore(tmp_path / "b", PW_PERM="rw-r-----", REHEARSAL_RESET="yes")
    assert bad.returncode == 1 and "REHEARSAL_ADMIN_PW_PERM is <uid>:<gid> <mode>" in bad.stdout


def test_restore_a_failed_pg_restore_stops_and_says_so(tmp_path: Path) -> None:
    _seed_restore(tmp_path)
    done, _, _ = _restore(tmp_path, FAKE_RESTORE_RC="1")
    assert done.returncode == 1
    assert done.stdout.splitlines()[-2:] == ["restore pg_restore=1", "exit=1 class=none"]
    assert "counts=" not in done.stdout and "admin_pw_perm" not in done.stdout


# ---- counts: the flow -------------------------------------------------------------------------

OUT = (
    "yawmi.habits|7\nyawmi.users|1\nyawmi.schema_migrations|20\nyawmi.habits|md5=aaaa\n"
    "ledger=0001_a.sql,0004_local_goals.sql\nq2=skipped no user_id\nm5=n/a\n"
)


def _counts(tmp_path: Path, out: str, **env: str):
    fake = tmp_path / "fake"
    fake.mkdir(parents=True, exist_ok=True)
    (fake / "out.txt").write_text(out, newline="\n")
    env.setdefault("REHEARSAL_DB", "raqib")
    return _run(COUNTS, tmp_path, **env)


def test_counts_writes_the_file_prints_it_and_compares(tmp_path: Path) -> None:
    done, run, _ = _counts(tmp_path, OUT, REHEARSAL_LABEL="c0")
    assert done.returncode == 0, done.stdout + done.stderr
    text = (run / "work" / "counts-c0.txt").read_text()
    assert text.splitlines()[0] == "counts db=raqib label=c0" and OUT in text
    assert done.stdout == text + "exit=0 class=none\n"
    assert not (run / "work" / "counts-c0.txt.part").exists()
    # same numbers: diff=none; one count and one hash changed: one line each
    same, _, _ = _counts(tmp_path, OUT, REHEARSAL_LABEL="c1", REHEARSAL_COMPARE_TO="c0")
    assert same.returncode == 0, same.stdout + same.stderr
    assert same.stdout.splitlines()[-2:] == ["diff=none", "exit=0 class=none"]
    changed = OUT.replace("yawmi.habits|7", "yawmi.habits|8").replace("aaaa", "bbbb")
    changed = changed.replace("0004_local_goals.sql", "0005_x.sql")
    diff, _, _ = _counts(tmp_path, changed, REHEARSAL_LABEL="c2", REHEARSAL_COMPARE_TO="c0")
    lines = diff.stdout.splitlines()
    assert "diff yawmi.habits q1 7 8" in lines and "diff yawmi.habits q6 aaaa bbbb" in lines
    assert "diff=none" not in lines
    assert sum(1 for line in lines if line.startswith("diff ")) == 2
    assert lines[-1] == "exit=0 class=none"


def test_counts_compares_yawmi_lines_only_across_databases(tmp_path: Path) -> None:
    _counts(tmp_path, OUT + "raqib.goals|3\nraqib.goals|md5=cccc\n", REHEARSAL_LABEL="c3")
    other = OUT.replace("aaaa", "zzzz") + "q9 yawmi_user|table_grants=4|usage=yes|connect=yes\n"
    done, _, _ = _counts(
        tmp_path, other, REHEARSAL_DB="yawmi", REHEARSAL_LABEL="c4", REHEARSAL_COMPARE_TO="c3"
    )
    lines = done.stdout.splitlines()
    assert "diff yawmi.habits q6 aaaa zzzz" in lines
    assert "side yawmi.habits q1 7 7" in lines and "side yawmi.habits q6 aaaa zzzz" in lines
    compared = [x for x in lines if x.startswith(("diff ", "side "))]
    assert compared and not any("raqib.goals" in x or " q9 " in x for x in compared)
    assert lines[-1] == "exit=0 class=none"


def test_counts_refuses_bad_input_before_touching_the_database(tmp_path: Path) -> None:
    for env, text in (
        ({"REHEARSAL_LABEL": "C0!"}, "REHEARSAL_LABEL"),
        ({"REHEARSAL_LABEL": "c1", "REHEARSAL_COMPARE_TO": "nope"}, "no counts file"),
        ({"REHEARSAL_LABEL": "c1", "REHEARSAL_DB": "postgres"}, "REHEARSAL_DB is raqib or yawmi"),
    ):
        done, run, _ = _counts(tmp_path, OUT, **env)
        assert done.returncode == 1 and text in done.stdout, env
        assert not list((run / "work").glob("counts-*"))
    done, run, _ = _counts(tmp_path, OUT, REHEARSAL_LABEL="c0", FAKE_CLUSTER="production")
    assert done.returncode == 1 and done.stdout.strip() == "guard=refused"
    assert not list((run / "work").glob("counts-*"))


def test_counts_failed_query_leaves_no_file(tmp_path: Path) -> None:
    done, run, _ = _counts(tmp_path, OUT, REHEARSAL_LABEL="c0", FAKE_QRC="3")
    assert done.returncode == 3 and done.stdout.splitlines()[-1].startswith("exit=3 class=")
    assert not list((run / "work").glob("counts-*"))
