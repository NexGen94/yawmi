"""W19 Stage P: `yawmi-rehearsal-e2e.yml`, the journey probe E2 (S6a2, S19, S20b, R8b).

Static rules for the compose file and its one-off wrapper, the probe script's own functions
(stdlib only, counts parsed and compared, nothing printed but fixed words), and the whole probe
run against a small local HTTP stub, so a probe bug shows here and not on the server. The probe
against the real app (`api/tools/e2e_server.py` with a known signing key) is the integrator's run.
"""

import ast
import importlib.util
import json
import re
import sys
import threading
from base64 import urlsafe_b64decode, urlsafe_b64encode
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from uuid import uuid4

import pytest
from rehearsal_harness import REHEARSAL, compose, config

REPO = REHEARSAL.parents[1]
FILE = REHEARSAL / "yawmi-rehearsal-e2e.yml"
_spec = importlib.util.spec_from_file_location(
    "build_rehearsal", REPO / "deploy" / "tools" / "build_rehearsal.py"
)
build_rehearsal = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(build_rehearsal)

OWNER = "00000000-0000-7000-8000-000000000001"
COUNTS = "habits|owner=2|other=0\noutcomes|owner=3|other=0\ncards|owner=1|other=0\nmilestones|owner=4|other=0\n"


def _service() -> dict:
    (service,) = compose(FILE)["services"].values()
    return service


def _text() -> str:
    return FILE.read_bytes().decode("utf-8")


def _load_probe(tmp_path: Path):
    path = tmp_path / "probe.py"
    path.write_text(config(FILE, "probe"), encoding="utf-8", newline="\n")
    spec = importlib.util.spec_from_file_location("rehearsal_probe", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# ---- the compose file -------------------------------------------------------------------------


def test_e2e_file_shape() -> None:
    data = compose(FILE)
    service = _service()
    assert data["name"] == "yawmi-rehearsal-step" and list(data["services"]) == ["step"]
    assert service["image"] == build_rehearsal.RC_API_IMAGE
    assert service["networks"] == ["yawmi_rehearsal_net"] and "network_mode" not in service
    assert sorted(service["volumes"]) == [
        "yawmi_rehearsal_app:/run/yawmi:ro",
        "yawmi_rehearsal_work:/work:ro",
    ]
    assert service["tmpfs"] == ["/tmp"] and service["read_only"] is True
    assert (service["mem_limit"], service["cpus"]) == ("256m", 0.5)
    assert "ports" not in service and "labels" not in service
    assert service["restart"] == "no"
    for key in ("yawmi_rehearsal_app", "yawmi_rehearsal_work"):
        assert data["volumes"][key] == {"external": True}  # an external one is named by its key
    assert data["networks"] == {"yawmi_rehearsal_net": {"external": True}}


def test_e2e_env_names() -> None:
    env = _service()["environment"]
    assert set(env) == {"REHEARSAL_PROBE", "REHEARSAL_COUNTS", "YAWMI_DB_HOST", "YAWMI_DB_NAME"}
    assert env["YAWMI_DB_HOST"] == "yawmi-rehearsal-pg"
    assert env["REHEARSAL_PROBE"].startswith("${REHEARSAL_PROBE:?")


# ---- the wrapper (the one-off form of the hard rules) -----------------------------------------


def test_wrapper_is_the_one_off_form() -> None:
    text, run = _text(), config(FILE, "run")
    raw = text.split("    command:\n    - |\n", 1)[1]  # inline: read_only takes no config
    assert build_rehearsal.CLASSIFY in raw
    assert build_rehearsal.JWT_EXPORT in raw and build_rehearsal.API_GUARD in raw
    assert raw.index(build_rehearsal.JWT_EXPORT) < raw.index(build_rehearsal.API_GUARD)
    assert "ERR=/tmp/err-e2e.log" in run
    (helper,) = re.findall(r"yawmi-entrypoint yawmi-admin [^\n]*", run)  # one helper runs both
    assert '2>>"$ERR"' in helper and f"--user {OWNER}" in helper
    assert re.findall(r"^\s*a (\S+)", run, re.MULTILINE) == ["pair-code", "service-token"]
    assert "--kind web" in run and "--ttl-hours 1" in run
    assert run.count('echo "exit=$rc class=$(c "$ERR")"') == 2  # the helper and the probe
    assert 'python -I /tmp/probe.py 2>>"$ERR"' in run
    assert "cat > /tmp/probe.py <<'END_PROBE'" in run  # written by the script, quoted heredoc


def test_wrapper_never_prints_the_code_or_the_token() -> None:
    run = config(FILE, "run")
    for name in ("o", "code", "svc", "YAWMI_PROBE_CODE", "YAWMI_PROBE_SERVICE"):
        assert not re.search(rf"(echo|printf)[^\n]*\${{?{name}\b", run), name
    assert 'o="$(yawmi-entrypoint yawmi-admin "$@"' in run  # the helper captures stdout
    assert "code=$o" in run and "svc=$o" in run
    shell = re.sub(r"<<'END_PROBE'\n.*?\nEND_PROBE\n", "\n", run, flags=re.DOTALL)  # the shell only
    assert "set -x" not in shell and "env" not in shell.split()


def test_wrapper_skips_the_database_in_live_mode() -> None:
    run = config(FILE, "run")
    live, rest = run.split('"$REHEARSAL_PROBE" != live', 1)
    for needed in ("a pair-code", "a service-token", "asyncpg.connect", "yawmi_jwt_secret"):
        assert needed not in live and needed in rest, needed
    assert (
        "${YAWMI_DB_NAME:?" in rest
    )  # required for read and full, never for live (S6a2 is on 0.3.1)


# ---- the probe script ---------------------------------------------------------------------------

STDLIB = set(sys.stdlib_module_names)


def test_probe_is_stdlib_only_and_has_no_dollar() -> None:
    source = config(FILE, "probe")
    assert "$" not in source  # compose would read it as its own substitution
    tree = ast.parse(source)
    imported = {
        (node.module if isinstance(node, ast.ImportFrom) else alias.name).split(".")[0]
        for node in ast.walk(tree)
        if isinstance(node, ast.Import | ast.ImportFrom)
        for alias in (node.names if isinstance(node, ast.Import) else [None])
    }
    assert imported and imported <= STDLIB, imported - STDLIB
    assert "urllib" in imported and "yawmi" not in imported


def test_probe_prints_only_through_say() -> None:
    tree = ast.parse(config(FILE, "probe"))
    for func in [n for n in ast.walk(tree) if isinstance(n, ast.FunctionDef)]:
        prints = [
            c
            for c in ast.walk(func)
            if isinstance(c, ast.Call) and getattr(c.func, "id", "") == "print"
        ]
        assert not prints or func.name == "say", func.name
    assert not [n for n in tree.body if isinstance(n, ast.Expr) and "print" in ast.dump(n)]


def test_owner_counts_parses_the_q2_lines(tmp_path: Path) -> None:
    probe = _load_probe(tmp_path)
    noisy = "yawmi.habits|9\n" + COUNTS + "q2=skipped no user_id\nhabits|owner=x|other=0\n"
    assert probe.owner_counts(noisy) == {"habits": 2, "outcomes": 3, "cards": 1, "milestones": 4}
    assert probe.owner_counts("") == {}


def _plan(codes=("G-00000001", "G-00000002", "G-00000003")) -> tuple[dict, list]:
    goals = {
        "outcomes": [{"code": c} for c in codes],
        "cards": [{}],
        "milestones": [{}] * 4,
    }
    return goals, [{}, {}]


def test_count_problems_equal_and_off_by_one(tmp_path: Path) -> None:
    probe = _load_probe(tmp_path)
    counts = probe.owner_counts(COUNTS)
    goals, habits = _plan()
    ok = probe.count_problems(counts, goals, habits)
    assert set(ok) == {"habits", "outcomes", "cards", "milestones", "codes"}
    assert set(ok.values()) == {""}
    for table in ("habits", "outcomes", "cards", "milestones"):
        for delta in (1, -1):
            problems = probe.count_problems({**counts, table: counts[table] + delta}, goals, habits)
            assert problems[table] == "count" and [k for k, v in problems.items() if v] == [table]
    assert (
        probe.count_problems({}, goals, habits)["cards"] == "count"
    )  # a missing line is a mismatch
    mixed, _ = _plan(("G-00000001", "O1", "G-00000003"))
    assert probe.count_problems(counts, mixed, habits)["codes"] == "code"
    assert set(probe.count_problems(counts, None, None).values()) == {"nodata"}


# ---- the whole probe against a local stub ------------------------------------------------------


class Stub:
    """The routes the probe calls, with the status each would answer; a token is live until
    the stub revokes its device."""

    def __init__(self, goals: dict, habits: list, *, csp: bool = True) -> None:
        self.code = "12345678"
        self.device = str(uuid4())
        self.user_token = "user-token"
        segment = urlsafe_b64encode(json.dumps({"sub": str(uuid4()), "kind": "service"}).encode())
        self.service_token = f"h.{segment.decode().rstrip('=')}.s"
        self.service_device = json.loads(
            urlsafe_b64decode(self.service_token.split(".")[1] + "==")
        )["sub"]
        self.goals, self.habits, self.csp = goals, habits, csp
        self.dead: set[str] = set()
        self.events: list[str] = []
        self.hits: list[str] = []
        self.secret_seen = False

    def token_of(self, headers) -> str | None:
        value = headers.get("Authorization", "")
        token = value.removeprefix("Bearer ")
        return (
            token
            if token in (self.user_token, self.service_token) and token not in self.dead
            else None
        )

    def answer(self, method: str, path: str, headers, body: dict) -> tuple[int, object, dict]:
        route = path.split("?")[0]
        token = self.token_of(headers)
        extra: dict = {}
        if route == "/v1/health/live" or route == "/v1/health/ready":
            return 200, {"ok": True}, extra
        if route == "/":
            return 200, {}, ({"Content-Security-Policy": "default-src 'self'"} if self.csp else {})
        if route == "/v1/devices/pair":
            if body.get("code") != self.code or body.get("kind") != "web":
                return 400, {"detail": "bad"}, extra
            return (
                200,
                {"device_id": self.device, "access_token": self.user_token, "refresh_token": None},
                extra,
            )
        if token is None:
            return 401, {"detail": "no"}, extra
        if route.endswith("/revoke"):
            if token != self.service_token:
                return 403, {"detail": "kind"}, extra
            self.dead.add(self.user_token if self.device in route else self.service_token)
            return 204, None, extra
        if route == "/v1/me":
            return 200, {"id": OWNER, "email": "someone@invalid", "is_owner": True}, extra
        if route == "/v1/goals":
            return 200, self.goals, extra
        if route.startswith("/v1/goals/") and route.endswith("/pace"):
            return 200, {"ok": 1}, extra
        if route == "/v1/habits":
            return 200, self.habits, extra
        if route in ("/v1/today", "/v1/journal", "/v1/calendar"):
            return 200, {"ok": 1}, extra
        if route == "/v1/events" and method == "POST":
            self.events += [e["id"] for e in body["events"]]
            return 200, {"accepted": 1, "duplicates": 0}, extra
        if route == "/v1/events":
            return 200, {"events": [{"id": i} for i in self.events], "next_since": None}, extra
        return 404, {"detail": "nope"}, extra


@pytest.fixture
def served(request):
    goals, habits = _plan()
    stub = Stub(goals, habits)

    class Handler(BaseHTTPRequestHandler):
        def _go(self, method: str) -> None:
            size = int(self.headers.get("Content-Length") or 0)
            body = json.loads(self.rfile.read(size)) if size else {}
            stub.hits.append(f"{method} {self.path.split('?')[0]}")
            status, payload, extra = stub.answer(method, self.path, self.headers, body)
            data = b"" if payload is None else json.dumps(payload).encode()
            self.send_response(status)
            for key, value in extra.items():
                self.send_header(key, value)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:
            self._go("GET")

        def do_POST(self) -> None:
            self._go("POST")

        def log_message(self, *args) -> None:  # silence the stub
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    stub.url = f"http://127.0.0.1:{server.server_address[1]}"
    yield stub
    server.shutdown()
    server.server_close()


def _run(
    probe, stub: Stub, monkeypatch, tmp_path: Path, mode: str, counts: str = COUNTS, code: str = ""
) -> int:
    (tmp_path / "counts-c4.txt").write_text(counts, encoding="utf-8")
    env = {
        "REHEARSAL_PROBE": mode,
        "REHEARSAL_COUNTS": "c4",
        "REHEARSAL_WORK": str(tmp_path),
        "YAWMI_PROBE_CODE": code or stub.code,
        "YAWMI_PROBE_SERVICE": stub.service_token,
    }
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    monkeypatch.setattr(probe, "PACE", 0)
    monkeypatch.setattr(probe, "base", lambda web: stub.url)
    return probe.main()


FULL = [
    "live", "ready", "noauth", "forged", "pair", "me", "today", "journal", "calendar", "goals",
    "habits_list", "pace", "outcomes", "cards", "milestones", "habits", "codes", "write", "revoke", "web",
]  # fmt: skip


def test_probe_full_is_green_and_prints_only_fixed_lines(
    served, monkeypatch, tmp_path, capsys
) -> None:
    probe = _load_probe(tmp_path)
    assert _run(probe, served, monkeypatch, tmp_path, "full") == 0
    lines = capsys.readouterr().out.splitlines()
    assert lines == [f"e2e {step}=ok" for step in FULL]
    out = "\n".join(lines)
    for secret in (served.code, served.user_token, served.service_token, "invalid", "G-0"):
        assert secret not in out
    assert served.dead == {served.user_token, served.service_token}  # both devices revoked
    assert "POST /v1/events" in served.hits and "GET /" in served.hits
    assert "GET /v1/goals/G-00000001/pace" in served.hits  # the second goals read route


def test_probe_live_is_check_one_only(served, monkeypatch, tmp_path, capsys) -> None:
    probe = _load_probe(tmp_path)
    assert _run(probe, served, monkeypatch, tmp_path, "live") == 0
    assert capsys.readouterr().out.splitlines() == ["e2e live=ok"]
    assert served.hits == ["GET /v1/health/live"]


def test_probe_read_has_no_event_write_and_no_web(served, monkeypatch, tmp_path, capsys) -> None:
    probe = _load_probe(tmp_path)
    assert _run(probe, served, monkeypatch, tmp_path, "read") == 0
    steps = [line.split("=")[0][4:] for line in capsys.readouterr().out.splitlines()]
    assert steps == [s for s in FULL if s not in ("write", "web")]
    assert "POST /v1/events" not in served.hits and "GET /" not in served.hits


def test_probe_is_red_when_one_expected_count_is_off_by_one(
    served, monkeypatch, tmp_path, capsys
) -> None:
    probe = _load_probe(tmp_path)
    off = COUNTS.replace("habits|owner=2", "habits|owner=3")
    assert _run(probe, served, monkeypatch, tmp_path, "full", off) == 1
    out = capsys.readouterr().out.splitlines()
    assert "e2e habits=fail count" in out
    assert sum("=fail" in line for line in out) == 1


def test_probe_is_red_on_a_wrong_code_and_still_cleans_up(
    served, monkeypatch, tmp_path, capsys
) -> None:
    probe = _load_probe(tmp_path)
    assert (
        _run(probe, served, monkeypatch, tmp_path, "full", code="00000000") == 1
    )  # not the stub's
    out = capsys.readouterr().out
    assert "e2e pair=fail status=400" in out and "e2e me=fail status=401" in out
    assert served.service_token in served.dead  # the service device is revoked anyway


def test_probe_is_red_without_a_counts_file_or_a_csp_header(
    served, monkeypatch, tmp_path, capsys
) -> None:
    probe = _load_probe(tmp_path)
    served.csp = False
    assert _run(probe, served, monkeypatch, tmp_path, "full") == 1
    assert "e2e web=fail content" in capsys.readouterr().out
    (tmp_path / "counts-c4.txt").unlink()
    served.dead.clear()
    assert probe.main() == 1
    assert "e2e habits=fail count" in capsys.readouterr().out


def test_probe_pace_stays_under_the_per_address_limit(tmp_path: Path) -> None:
    probe = _load_probe(tmp_path)
    assert probe.PACE >= 0.6  # at most 100 requests a minute, under the 120 a minute default
