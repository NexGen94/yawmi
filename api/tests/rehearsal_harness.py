"""Run the inline scripts of the one-off compose files (W20 P11, W19 rehearsal) on the test cluster.

A compose file's script runs here as its container runs it: the same text, the same environment
names, with only the container paths moved into a scratch folder (`/run/raqib`, `/run/yawmi`,
`/backups`, `/work`, `/tmp`) and the readiness wait skipped, as the loader tests do. The API
image's `yawmi-entrypoint` is `api/docker/entrypoint.sh` itself (a shim on `PATH`), so the DSN is
built from the password file exactly as in the container. `psql`, `pg_dump` and `pg_restore` come
from `PATH` (locally the uv cache's `pgserver/pginstall/bin`); without them the tests skip, and CI
(which sets `CI`) fails instead.
"""

import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit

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
    ("/tmp/", "tmp/"),
    ("/yawmi/", "cfg/"),
)


def compose(path: Path) -> dict:
    yaml = pytest.importorskip("yaml")
    return yaml.safe_load(path.read_text(encoding="utf-8"))


def config(path: Path, name: str) -> str:
    """The text of config `name` as the container sees it (`$$` is compose's escape for `$`)."""
    return compose(path)["configs"][name]["content"].replace("$$", "$")


def need_tools(*names: str) -> dict[str, str]:
    found = {name: shutil.which(name) for name in (names or PG_TOOLS)}
    missing = [name for name, where in found.items() if where is None]
    if missing:
        if os.environ.get("CI"):
            pytest.fail(f"{', '.join(missing)} must be on PATH in CI")
        pytest.skip(f"{', '.join(missing)} not on PATH")
    return {name: where for name, where in found.items() if where}


def localise(script: str) -> str:
    for container, local in PATHS:
        script = script.replace(container, local)
    return script.replace("until pg_isready -q", "until true")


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


def run_script(
    script: str, work: Path, dsn: str, *, api: bool = False, **env: str
) -> subprocess.CompletedProcess[str]:
    """`script` as its container runs it. `api` adds the API image's tools to `PATH` and the
    entrypoint's connection variables (host, port, password file moved into the scratch folder)."""
    sh = need_tools()["sh"]
    run = run_dir(work)
    (run / "script.sh").write_text(localise(script), encoding="utf-8", newline="\n")
    full = clean_env(dsn, **env)
    if api:
        url = urlsplit(dsn)
        venv = Path(sys.executable).parent
        full["PATH"] = os.pathsep.join([str(_shims(work)), str(venv), full["PATH"]])
        full["YAWMI_DB_HOST"] = url.hostname or "127.0.0.1"
        full["YAWMI_DB_PORT"] = str(url.port or 5432)
        full["YAWMI_DB_PASSWORD_FILE"] = "yawmi/yawmi_api_pw"
    return subprocess.run(
        [sh, "script.sh"],
        cwd=run,
        env=full,
        check=False,
        capture_output=True,
        encoding="utf-8",
        errors="replace",
    )


def run_compose(
    path: Path, work: Path, dsn: str, *, api: bool = False, **env: str
) -> subprocess.CompletedProcess[str]:
    """The single service of `path` as its container runs it: every config the service mounts
    under `/yawmi/` is written to the scratch `cfg/` folder, then the entrypoint's script runs."""
    data = compose(path)
    (service,) = data["services"].values()
    project = {"YAWMI_DB_HOST": urlsplit(dsn).hostname or "127.0.0.1", **env}
    resolved = {k: interpolate(str(v), project) for k, v in service.get("environment", {}).items()}
    run = run_dir(work)
    script = None
    for item in service.get("configs", []):
        text = data["configs"][item["source"]]["content"].replace("$$", "$")
        target = item["target"]
        if target == service["entrypoint"][-1]:
            script = text
        local = run / "cfg" / Path(target).name
        local.write_text(localise(text), encoding="utf-8", newline="\n")
    assert script is not None, f"{path.name}: the entrypoint runs no mounted script"
    return run_script(script, work, dsn, api=api, **resolved)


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
