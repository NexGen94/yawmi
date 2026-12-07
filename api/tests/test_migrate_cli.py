"""The `yawmi-admin migrate` subcommand: arguments, exit codes, and what never reaches argv or env.

No database: `run_migrate` is replaced by a recorder, because its own behaviour is the subject of
`test_migrate_command.py`.
"""

from pathlib import Path
from typing import Any

import pytest

from yawmi import admin
from yawmi.db.migrate import MigrateRefused, MigrationError

SHA = "a" * 64


def _recorder(monkeypatch: pytest.MonkeyPatch, result: Any) -> dict[str, Any]:
    seen: dict[str, Any] = {}

    async def fake(dsn: str, **kwargs: Any) -> list[str]:
        seen["dsn"] = dsn
        seen.update(kwargs)
        if isinstance(result, Exception):
            raise result
        return result

    monkeypatch.setattr(admin, "run_migrate", fake)
    monkeypatch.setenv("YAWMI_DATABASE_URL", "postgresql://u@h/yawmi")
    return seen


def _argv(tmp_path: Path, *extra: str) -> list[str]:
    backup = tmp_path / "b.dump"
    backup.write_bytes(b"x")
    return ["migrate", "--backup-sha256", SHA, "--backup-file", str(backup), *extra]


def test_migrate_needs_the_backup_fingerprint_and_file(capsys: pytest.CaptureFixture[str]) -> None:
    for argv in (["migrate"], ["migrate", "--backup-sha256", SHA]):
        with pytest.raises(SystemExit) as exit_:
            admin.main(argv)
        assert exit_.value.code == 2
    assert "--backup-file" in capsys.readouterr().err


def test_migrate_passes_its_options_and_prints_the_lines(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    seen = _recorder(monkeypatch, ["applied 0010_x.sql", "verify=ok"])
    code = admin.main(_argv(tmp_path, "--to", "0010", "--dry-run", "--baseline"))
    assert code == 0
    assert capsys.readouterr().out.splitlines() == ["applied 0010_x.sql", "verify=ok"]
    assert (seen["to"], seen["dry_run"], seen["baseline"]) == ("0010", True, True)
    assert seen["backup_sha256"] == SHA and seen["backup_file"].name == "b.dump"
    assert seen["dsn"] == "postgresql://u@h/yawmi" and seen["params"] == {}


def test_a_password_comes_from_a_file_never_from_argv(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    seen = _recorder(monkeypatch, [])
    pw_file = tmp_path / "pw"
    pw_file.write_text("value-from-a-file\n", encoding="utf-8")
    argv = _argv(tmp_path, "--param-file", f"yawmi_api_pw={pw_file}")
    assert admin.main(argv) == 0
    assert seen["params"] == {"yawmi_api_pw": "value-from-a-file\n"}
    assert "value-from-a-file" not in " ".join(argv)


def test_a_refusal_exits_1_with_its_reason(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    _recorder(monkeypatch, MigrateRefused("yawmi_api has 2 open sessions: stop yawmi-api first"))
    assert admin.main(_argv(tmp_path)) == 1
    assert "yawmi_api has 2 open sessions" in capsys.readouterr().err


def test_an_unexpected_error_prints_only_its_class(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    _recorder(monkeypatch, ConnectionRefusedError("detail-that-must-not-be-echoed"))
    assert admin.main(_argv(tmp_path)) == 1
    err = capsys.readouterr().err
    assert "ConnectionRefusedError" in err and "must-not-be-echoed" not in err


def test_a_migration_error_exits_1_with_its_message(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    failure = MigrationError("0010_x.sql: failed (LockNotAvailableError); nothing recorded")
    _recorder(monkeypatch, failure)
    assert admin.main(_argv(tmp_path)) == 1
    assert "LockNotAvailableError" in capsys.readouterr().err


def test_a_missing_database_url_is_refused_before_anything_runs(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv("YAWMI_DATABASE_URL", raising=False)
    assert admin.main(_argv(tmp_path)) == 2
    assert "YAWMI_DATABASE_URL" in capsys.readouterr().err


def test_migrate_is_not_a_user_command(tmp_path: Path) -> None:
    assert "migrate" not in admin.USER_COMMANDS
    assert admin.build_parser().parse_args(_argv(tmp_path)).to is None
