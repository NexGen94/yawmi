"""Every `yawmi-admin` command writes one audit line (C-50, T-27).

One JSON line on stderr per command run, after parsing: the command kind, the UTC time it ended
and its outcome (`ok` for exit 0, `failed` for any other exit code, `error` for an unexpected
exception). Nothing from its arguments or its output: no user or device id, no name, no file, no
code, no token. stdout is untouched, so a code or a token can still be piped. The same record is
written to `yawmi.admin_audit` (0022) and `"stored"` says whether it got there; the database
side is in test_migrations (0022).
"""

import argparse
import json
from datetime import UTC, datetime, timedelta, timezone
from typing import Any
from uuid import uuid4

import pytest

from yawmi import admin
from yawmi.db.tenant import OWNER_ID

USER = str(uuid4())
DEVICE = str(uuid4())
SECRET_FILE = "/run/yawmi/secret-param"

# A valid command line for every subcommand of `build_parser`, with ids, names and paths that
# must never reach the audit line.
ARGV: dict[str, list[str]] = {
    "pair-code": ["pair-code", "--kind", "web", "--user", USER],
    "users": ["users"],
    "link-user": ["link-user", "--user", USER, "--dry-run"],
    "devices": ["devices"],
    "revoke": ["revoke", "--id", DEVICE],
    "service-token": ["service-token", "--name", "n8n-private-name", "--user", USER],
    "convert-mirror": ["convert-mirror", "--user", USER],
    "finish-deletions": ["finish-deletions"],
    "migrate": [
        "migrate",
        "--backup-sha256",
        "ab" * 32,
        "--backup-file",
        "/backups/private.dump",
        "--param-file",
        f"yawmi_api_password={SECRET_FILE}",
    ],
}


def subcommands() -> list[str]:
    parser = admin.build_parser()
    action = next(a for a in parser._actions if isinstance(a, argparse._SubParsersAction))
    return sorted(action.choices)


def test_every_subcommand_is_covered_here() -> None:
    assert sorted(ARGV) == subcommands()


@pytest.fixture(autouse=True)
def _no_database(monkeypatch: pytest.MonkeyPatch) -> None:
    """No URL here, so `store_audit` reports `False` at once (the table tests use a database)."""
    monkeypatch.delenv("YAWMI_DATABASE_URL", raising=False)


def audit_lines(err: str) -> list[dict[str, Any]]:
    return [json.loads(line) for line in err.splitlines() if admin.AUDIT_MARK in line]


@pytest.mark.parametrize("command", sorted(ARGV))
@pytest.mark.parametrize(("code", "outcome"), [(0, "ok"), (1, "failed"), (2, "failed")])
def test_each_command_writes_one_audit_line_with_kind_time_and_outcome(
    command: str,
    code: int,
    outcome: str,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.setattr(admin, "_run", lambda args: code)
    before = datetime.now(UTC).replace(microsecond=0)
    assert admin.main(ARGV[command]) == code
    captured = capsys.readouterr()
    assert captured.out == ""  # stdout stays for the code or the token alone
    [line] = audit_lines(captured.err)
    assert line == {
        "event": admin.AUDIT_MARK,
        "command": command,
        "at": line["at"],
        "outcome": outcome,
        "exit_code": code,
        "stored": False,
    }
    at = datetime.fromisoformat(line["at"])
    assert at.utcoffset() == timedelta(0)
    assert before <= at <= datetime.now(UTC)
    for private in (USER, DEVICE, "n8n-private-name", SECRET_FILE, "private.dump", "ab" * 32):
        assert private not in captured.err


def test_an_unexpected_exception_is_audited_as_error_and_still_raised(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    def boom(args: argparse.Namespace) -> int:
        raise RuntimeError("postgresql://user:secret@host/db")

    monkeypatch.setattr(admin, "_run", boom)
    with pytest.raises(RuntimeError):
        admin.main(ARGV["devices"])
    err = capsys.readouterr().err
    [line] = audit_lines(err)
    assert line["outcome"] == "error"
    assert "exit_code" not in line
    assert "secret" not in err


def test_a_real_refusal_is_audited_as_failed(capsys: pytest.CaptureFixture[str]) -> None:
    """Through the real command: a user command without `--user` exits 2 before any work."""
    assert admin.main(["pair-code", "--kind", "web"]) == 2
    [line] = audit_lines(capsys.readouterr().err)
    assert (line["command"], line["outcome"], line["exit_code"]) == ("pair-code", "failed", 2)


def test_a_real_service_token_keeps_stdout_for_the_token_alone(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    secret = argparse.Namespace(get_secret_value=lambda: "t" * 40)
    monkeypatch.setattr(
        admin, "settings", lambda: argparse.Namespace(database_url="unused", jwt_secret=secret)
    )
    argv = ["service-token", "--name", "n8n-private-name", "--dry-run", "--user", str(OWNER_ID)]
    assert admin.main(argv) == 0
    captured = capsys.readouterr()
    token = captured.out.strip()
    assert token.count(".") == 2 and "\n" not in token  # one JWT, nothing else
    [line] = audit_lines(captured.err)
    assert (line["command"], line["outcome"]) == ("service-token", "ok")
    assert token not in captured.err
    assert "n8n-private-name" not in captured.err
    assert str(OWNER_ID) not in captured.err


def test_the_audit_time_is_always_utc() -> None:
    riyadh = timezone(timedelta(hours=3))
    line = json.loads(admin.audit_line("users", 0, at=datetime(2026, 12, 13, 9, 0, tzinfo=riyadh)))
    assert line["at"] == "2026-12-13T06:00:00+00:00"


def test_main_stores_the_record_it_prints_and_says_so(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    seen: list[tuple[str, int | None, datetime]] = []

    def store(command: str, exit_code: int | None, at: datetime) -> bool:
        seen.append((command, exit_code, at))
        return True

    monkeypatch.setattr(admin, "_run", lambda args: 1)
    monkeypatch.setattr(admin, "store_audit", store)
    assert admin.main(ARGV["revoke"]) == 1
    [line] = audit_lines(capsys.readouterr().err)
    [(command, code, at)] = seen
    assert (command, code) == ("revoke", 1)
    assert line["stored"] is True
    assert line["at"] == at.isoformat(timespec="seconds")  # one record, one time


def test_a_record_that_cannot_be_stored_never_fails_the_command_or_prints(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    # nothing listens on port 1: refused at once, and the URL's password is never shown
    monkeypatch.setenv("YAWMI_DATABASE_URL", "postgresql://u:hidden-pw@127.0.0.1:1/x")
    assert admin.store_audit("devices", 0, datetime.now(UTC)) is False
    monkeypatch.setattr(admin, "_run", lambda args: 0)
    assert admin.main(ARGV["devices"]) == 0
    err = capsys.readouterr().err
    [line] = audit_lines(err)
    assert (line["outcome"], line["stored"]) == ("ok", False)
    assert err.count("\n") == 1 and "hidden-pw" not in err
