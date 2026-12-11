"""Run the inline scripts of the one-off compose files (W20 P11, W19 rehearsal) on the test cluster.

A compose file's script runs here as its container runs it: the same text, the same environment
names, with only the container paths moved into a scratch folder (`/run/raqib`, `/run/yawmi`,
`/backups`, `/work`, `/tmp`) and the readiness wait skipped, as the loader tests do. The API
image's `yawmi-entrypoint` is `api/docker/entrypoint.sh` itself (a shim on `PATH`), so the DSN is
built from the password file exactly as in the container. `psql`, `pg_dump` and `pg_restore` come
from `PATH` (locally the uv cache's `pgserver/pginstall/bin`); without them the tests skip, and CI
(which sets `CI`) fails instead.
"""

import asyncio
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

import asyncpg
import pytest

REPO = Path(__file__).resolve().parents[2]
COMPOSE = REPO / "deploy" / "compose"
REHEARSAL = REPO / "deploy" / "rehearsal"
ENTRYPOINT = REPO / "api" / "docker" / "entrypoint.sh"
PG_TOOLS = ("sh", "psql", "pg_dump", "pg_restore")
OWNER = "00000000-0000-7000-8000-000000000001"
# container path -> folder under the scratch run directory (longest first)
PATHS = (
    ("/run/raqib", "raqib"),
    ("/run/yawmi", "yawmi"),
    ("/backups", "backups"),
    ("/backup", "backup"),
    ("/work", "work"),
    ("/daily", "daily"),
    ("/tmp/", "tmp/"),
    ("/yawmi/", "cfg/"),
)


def compose(path: Path) -> dict:
    yaml = pytest.importorskip("yaml")
    return yaml.safe_load(path.read_text(encoding="utf-8"))


def inline_script(service: dict) -> str | None:
    """The shell text of a service that runs one: a `sh -c` entrypoint's or command's third item,
    or the one command item after `entrypoint: ["/bin/sh", "-c"]` (the read_only form: a
    `configs: content:` file cannot be copied into a read_only container, docker/compose#12031)."""
    entry, command = service.get("entrypoint") or [], service.get("command") or []
    for seq in (entry, command):
        if seq[:1] in (["sh"], ["/bin/sh"]) and seq[1:2] == ["-c"] and len(seq) > 2:
            return seq[2]
    if entry == ["/bin/sh", "-c"] and len(command) == 1:
        return command[0]
    return None


def config(path: Path, name: str) -> str:
    """The text of config `name` as the container sees it (`$$` is compose's escape for `$`). A
    read_only file has no configs: its `run` (or `fetch`) is the service's inline script, and any
    other file the quoted heredoc `<<'END_<NAME>'` in that script writes to /tmp."""
    data = compose(path)
    if name in (data.get("configs") or {}):
        return data["configs"][name]["content"].replace("$$", "$")
    (service,) = data["services"].values()
    script = inline_script(service)
    assert script is not None, f"{path.name}: no config {name} and no inline script"
    if name in ("run", "fetch"):
        return script.replace("$$", "$")
    tag = f"END_{name.upper()}"
    found = re.search(rf"<<'{tag}'\n(.*?\n){tag}\n", script, re.DOTALL)
    assert found, f"{path.name}: no heredoc {tag}"
    return found[1].replace("$$", "$")


def need_tools(*names: str) -> dict[str, str]:
    found = {name: shutil.which(name) for name in (names or PG_TOOLS)}
    missing = [name for name, where in found.items() if where is None]
    if missing:
        if os.environ.get("CI"):
            pytest.fail(f"{', '.join(missing)} must be on PATH in CI")
        pytest.skip(f"{', '.join(missing)} not on PATH")
    return {name: where for name, where in found.items() if where}


def localise(
    script: str, *, one_work: bool = False, root: str = "", backups: str | None = None
) -> str:
    """The container paths moved into the scratch folder (one pass, so a replacement is never
    replaced again); with `one_work`, `/backups` and `/work` are one folder, unless `backups`
    names the folder `/backups` is (the volume the file mounts there: see `backups_folder`)."""
    where = {
        container: root + ("work" if one_work and local == "backups" else local)
        for container, local in PATHS
    }
    if backups:
        where["/backups"] = root + backups
    pattern = "|".join(re.escape(container) for container in where)
    script = re.sub(pattern, lambda m: where[m.group(0)], script)
    return script.replace("until pg_isready -q", "until true")


def backups_folder(service: dict) -> str | None:
    """`daily` for a service that mounts the rehearsal daily volume at `/backups` (migrate and the
    move files, 70:70, D-132), so a step that looks in the wrong volume finds nothing; else the
    default (`/backups` is the work volume, one folder with `/work`)."""
    mounts = [v for v in service.get("volumes") or [] if isinstance(v, str)]
    return "daily" if any(v.startswith("yawmi_rehearsal_daily:/backups") for v in mounts) else None


def run_dir(work: Path) -> Path:
    """The scratch run directory with the container's folders and, the first time, stand-in secret
    files (a test may remove one afterwards: it is not written again)."""
    run = work / "run"
    if run.exists():
        return run
    for _, local in PATHS:
        (run / local.rstrip("/")).mkdir(parents=True, exist_ok=True)
    (run / "cfg").mkdir(exist_ok=True)
    for path, text in (
        (run / "raqib" / "admin_pw", "unused-with-trust-auth"),
        (run / "yawmi" / "yawmi_api_pw", "unused-with-trust-auth"),
        (run / "yawmi" / "yawmi_jwt_secret", "j" * 48),
    ):
        path.write_text(text, encoding="utf-8", newline="\n")
    return run


def _shims(work: Path) -> Path:
    """`yawmi-entrypoint` as the image installs it: the repository's entrypoint script."""
    shims = work / "shims"
    shims.mkdir(exist_ok=True)
    shim = shims / "yawmi-entrypoint"
    shim.write_text(f'#!/bin/sh\nexec sh "{ENTRYPOINT.as_posix()}" "$@"\n', newline="\n")
    shim.chmod(0o755)
    return shims


# The standing-in the dress rehearsal needs on a developer machine (never in a compose text):
# this Windows build of Postgres ends output lines with CRLF and has no libxml; a CI runner runs
# the scripts as they are. `rehearse=True` turns it all on: the guard expects the test cluster's own
# name, `/backups` and `/work` are one folder (one Docker volume), `chown` is a no-op (not root),
# `psql` output loses its CR, and, without libxml, `query_to_xml`/`xpath` are stood in by two
# functions in schema `shim` (in template1 and the test database), reached by a search_path option.
SHIM_PATH = "-c search_path=shim,pg_catalog,public"
GUARD_PG = "= yawmi_rehearsal ]"
GUARD_API = "n!='yawmi_rehearsal'"
SHIM_SQL = """
CREATE SCHEMA IF NOT EXISTS shim;
CREATE OR REPLACE FUNCTION shim.query_to_xml(q text, n boolean, t boolean, ns text) RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE j jsonb; k text;
BEGIN
  EXECUTE format('SELECT to_jsonb(shim_q) FROM (%s) shim_q', q) INTO j;
  SELECT key INTO k FROM jsonb_object_keys(j) AS key LIMIT 1;
  RETURN '<row><' || k || '>' || coalesce(j ->> k, '') || '</' || k || '></row>';
END $f$;
CREATE OR REPLACE FUNCTION shim.xpath(p text, doc text) RETURNS text[]
LANGUAGE sql IMMUTABLE AS $f$
  SELECT coalesce(regexp_match(doc, '<[a-z_0-9]+>([^<]+)</'), ARRAY[]::text[])
$f$;
"""


async def _install_shim(dsn: str) -> bool:
    """True when the server has no libxml and the stand-in is now in place."""
    conn = await asyncpg.connect(dsn)
    try:
        try:
            await conn.fetchval("SELECT xmlelement(name a)::text")
            return False
        except asyncpg.FeatureNotSupportedError:
            pass
        await conn.execute(SHIM_SQL)
    finally:
        await conn.close()
    template = urlsplit(dsn)._replace(path="/template1").geturl()
    conn = await asyncpg.connect(template)
    try:
        await conn.execute(SHIM_SQL)
    finally:
        await conn.close()
    return True


async def _cluster_name(dsn: str) -> str:
    conn = await asyncpg.connect(dsn)
    try:
        return await conn.fetchval("SHOW cluster_name")
    finally:
        await conn.close()


def standin_for_xml(dsn: str) -> bool:
    """Install the `shim` functions once per test session when the server lacks libxml."""
    if dsn not in _STANDIN:
        _STANDIN[dsn] = asyncio.run(_install_shim(dsn))
    return _STANDIN[dsn]


_STANDIN: dict[str, bool] = {}


def xml_options(dsn: str) -> str:
    """`PGOPTIONS` for a `psql` run whose file (not its script) calls `query_to_xml`."""
    return SHIM_PATH if standin_for_xml(dsn) else ""


def as_cluster(script: str, name: str) -> str:
    """The cluster guards of the generator's texts expecting the test cluster's own name."""
    return script.replace(GUARD_PG, f'= "{name}" ]').replace(GUARD_API, f"n!='{name}'")


def _rehearse_shims(work: Path) -> Path:
    shims = work / "shims"
    shims.mkdir(exist_ok=True)
    _shim(shims / "chown", "exit 0")
    real = shutil.which("psql")
    if real and os.name == "nt":
        body = (
            f'o=$(mktemp); "{Path(real).as_posix()}" "$@" >"$o"; rc=$?; '
            'tr -d \'\\015\' <"$o"; rm -f "$o"; exit $rc'
        )
        _shim(shims / "psql", body)
    return shims


def _shim(path: Path, body: str) -> None:
    path.write_text("#!/bin/sh\n" + body + "\n", newline="\n")
    path.chmod(0o755)


def clean_env(dsn: str, **env: str) -> dict[str, str]:
    """The outer environment without any YAWMI_/PG variable, then the cluster and `env`."""
    url = urlsplit(dsn)
    base = {k: v for k, v in os.environ.items() if not k.startswith(("YAWMI_", "PG"))}
    # the test cluster's host, port and superuser stand in for the server's (no raqib_admin here)
    return {
        **base,
        **env,
        "PGHOST": url.hostname or "127.0.0.1",
        "PGPORT": str(url.port or 5432),
        "PGUSER": url.username or "postgres",
    }


def _prepared(
    script: str,
    work: Path,
    dsn: str,
    api: bool,
    rehearse: bool,
    env: dict[str, str],
    entry: bool = False,
    backups: str | None = None,
    tools: tuple[str, ...] = (),
) -> tuple[list[str], Path, dict[str, str]]:
    sh = need_tools(*tools)["sh"]
    run = run_dir(work)
    if rehearse:
        script = as_cluster(script, asyncio.run(_cluster_name(dsn)))
    root = f"{run.as_posix()}/" if rehearse else ""
    text = localise(script, one_work=rehearse, root=root, backups=backups)
    (run / "script.sh").write_text(text, encoding="utf-8", newline="\n")
    full = clean_env(dsn, **env)
    if rehearse:
        full["PATH"] = os.pathsep.join([str(_rehearse_shims(work)), full["PATH"]])
        if "query_to_xml" in text and standin_for_xml(dsn):
            full["PGOPTIONS"] = f"{full.get('PGOPTIONS', '')} {SHIM_PATH}".strip()
    if api:
        url = urlsplit(dsn)
        venv = Path(sys.executable).parent
        full["PATH"] = os.pathsep.join([str(_shims(work)), str(venv), full["PATH"]])
        full["YAWMI_DB_HOST"] = url.hostname or "127.0.0.1"
        full["YAWMI_DB_PORT"] = str(url.port or 5432)
        full["YAWMI_DB_PASSWORD_FILE"] = "yawmi/yawmi_api_pw"
    cmd = [sh, "-c", "exec yawmi-entrypoint sh script.sh"] if entry else [sh, "script.sh"]
    return cmd, run, full


def run_script(
    script: str,
    work: Path,
    dsn: str,
    *,
    api: bool = False,
    rehearse: bool = False,
    entry: bool = False,
    backups: str | None = None,
    **env: str,
) -> subprocess.CompletedProcess[str]:
    """`script` as its container runs it. `api` adds the API image's tools to `PATH` and the
    entrypoint's connection variables (host, port, password file moved into the scratch folder).
    `rehearse` is the dress rehearsal's mode (see the comment above `SHIM_PATH`)."""
    cmd, run, full = _prepared(script, work, dsn, api, rehearse, env, entry, backups)
    return subprocess.run(
        cmd,
        cwd=run,
        env=full,
        check=False,
        capture_output=True,
        encoding="utf-8",
        errors="replace",
    )


_LOGS: dict[int, Path] = {}


def start_script(
    script: str, work: Path, dsn: str, *, api: bool = False, rehearse: bool = False, **env: str
) -> subprocess.Popen[str]:
    """The same, left running (the API service); stdout/stderr go to a file in the run folder so
    output past the OS pipe buffer never deadlocks before `stop_process` reads it."""
    cmd, run, full = _prepared(script, work, dsn, api, rehearse, env, tools=("sh",))
    with tempfile.NamedTemporaryFile(dir=run, prefix="proc-", suffix=".log", delete=False) as tmp:
        log = Path(tmp.name)
    handle = log.open("wb")
    try:
        proc = subprocess.Popen(cmd, cwd=run, env=full, stdout=handle, stderr=subprocess.STDOUT)
    finally:
        handle.close()
    _LOGS[proc.pid] = log
    return proc


def stop_process(proc: subprocess.Popen[str], port: int | None = None) -> str:
    """Stop a service started by `start_script` with everything it spawned; its output. On Windows
    the shell's child is not in its process tree, so the listener of `port` is stopped by id."""
    if os.name == "nt":
        pids = {str(proc.pid)}
        if port:
            found = subprocess.run(["netstat", "-ano"], capture_output=True, text=True, check=False)
            for line in found.stdout.splitlines():
                parts = line.split()
                if len(parts) >= 5 and parts[1].endswith(f":{port}") and parts[3] == "LISTENING":
                    pids.add(parts[4])
        for pid in pids:
            subprocess.run(["taskkill", "/PID", pid, "/T", "/F"], capture_output=True, check=False)
    else:
        proc.terminate()
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()
    log = _LOGS.pop(proc.pid, None)
    if log is not None and log.exists():
        return log.read_text(encoding="utf-8", errors="replace")
    return ""


def compose_script(
    path: Path,
    work: Path,
    dsn: str,
    service: str | None = None,
    rewrite: dict[str, str] | None = None,
    rehearse: bool = False,
    **env: str,
) -> tuple[str, dict[str, str]]:
    """The script of the (one) service of `path` and its resolved environment; every config the
    service mounts under `/yawmi/` is written to the scratch `cfg/` folder. The script is the
    entrypoint's mounted file, else the text of a `sh -c` entrypoint or command. `rewrite` swaps
    text in the script and the configs (a test's port for a container's host name, nothing else)."""
    data = compose(path)
    service = data["services"][service] if service else next(iter(data["services"].values()))
    project = {"YAWMI_DB_HOST": urlsplit(dsn).hostname or "127.0.0.1", **env}
    resolved = {k: interpolate(str(v), project) for k, v in service.get("environment", {}).items()}
    run = run_dir(work)
    cluster = asyncio.run(_cluster_name(dsn)) if rehearse else ""

    def swap(text: str) -> str:
        for old, new in (rewrite or {}).items():
            text = text.replace(old, new)
        return text

    script = None
    entry = service.get("entrypoint") or []
    for item in service.get("configs", []):
        text = swap(data["configs"][item["source"]]["content"].replace("$$", "$"))
        if rehearse:
            text = as_cluster(text, cluster)
        target = item["target"]
        if entry and target == entry[-1]:
            script = text
        local = run / "cfg" / target.removeprefix("/yawmi/")
        local.parent.mkdir(parents=True, exist_ok=True)
        scratch = f"{run.as_posix()}/" if rehearse else ""
        local.write_text(
            localise(text, one_work=rehearse, root=scratch, backups=backups_folder(service)),
            encoding="utf-8",
            newline="\n",
        )
    if script is None and inline_script(service) is not None:
        script = swap(inline_script(service).replace("$$", "$"))
    assert script is not None, f"{path.name}: the entrypoint runs no mounted script"
    mounted = "".join(c["content"] for c in data.get("configs", {}).values())
    if rehearse and "query_to_xml" in mounted and standin_for_xml(dsn):
        resolved["PGOPTIONS"] = f"{resolved.get('PGOPTIONS', '')} {SHIM_PATH}".strip()
    return script, resolved


def run_compose(
    path: Path,
    work: Path,
    dsn: str,
    *,
    api: bool = False,
    rehearse: bool = False,
    rewrite: dict[str, str] | None = None,
    **env: str,
) -> subprocess.CompletedProcess[str]:
    """The single service of `path` as its container runs it (see `compose_script`)."""
    script, resolved = compose_script(path, work, dsn, rewrite=rewrite, rehearse=rehearse, **env)
    only = next(iter(compose(path)["services"].values()))
    entry = api and not only.get("entrypoint")  # the image's ENTRYPOINT wraps a bare command
    backups = backups_folder(only) if rehearse else None
    return run_script(
        script, work, dsn, api=api, rehearse=rehearse, entry=entry, backups=backups, **resolved
    )


_VAR = re.compile(r"\$\{(\w+)(?::([?-])([^}]*))?\}")


def interpolate(value: str, project: dict[str, str]) -> str:
    """Compose's `${NAME}`, `${NAME:-default}` and `${NAME:?message}` against the project's
    variables; a missing required one fails the test as compose would refuse the file."""

    def one(match: re.Match[str]) -> str:
        name, op, arg = match.groups()
        if project.get(name):
            return project[name]
        if op == "?":
            pytest.fail(f"compose would refuse: {arg}")
        return arg if op == "-" else ""

    return _VAR.sub(one, value.replace("$$", "\x00")).replace("\x00", "$")
