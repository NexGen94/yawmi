"""`yawmi-admin finish-deletions [--dry-run]` (W15, S1 item 8): the operator's retry path.

The sequence itself is `yawmi.account_deletion.finish_deletions` (tested in `test_account_delete_api`
on both stores). Here: the command line, the exit codes, and that the output carries counts only.
"""

import pytest

from yawmi import admin
from yawmi.account_deletion import FinishReport


def test_the_command_takes_no_user_and_a_dry_run_flag() -> None:
    parser = admin.build_parser()
    args = parser.parse_args(["finish-deletions"])
    assert args.command == "finish-deletions" and args.dry_run is False
    assert parser.parse_args(["finish-deletions", "--dry-run"]).dry_run is True
    assert "finish-deletions" not in admin.USER_COMMANDS  # it acts on every tombstone


def test_the_report_has_counts_only() -> None:
    lines = admin.format_deletions(
        FinishReport(tombstones=3, rows=40, done=1, pending_identity=1, pending_data=1)
    )
    text = "\n".join(lines)
    assert "tombstones=3" in text and "rows=40" in text and "done=1" in text
    assert "pending_identity=1" in text and "pending_data=1" in text
    dry = "\n".join(admin.format_deletions(FinishReport(tombstones=2, rows=7, dry_run=True)))
    assert "تشغيل تجريبي" in dry and "done=0" in dry
    assert "@" not in text + dry  # no email, and no sub is ever in a report


def test_main_prints_the_report_and_exits_zero(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    seen: list[bool] = []

    async def fake(*, dry_run: bool) -> FinishReport:
        seen.append(dry_run)
        return FinishReport(tombstones=1, rows=2, done=1, dry_run=dry_run)

    monkeypatch.setattr(admin, "_finish_deletions", fake)
    assert admin.main(["finish-deletions", "--dry-run"]) == 0
    assert admin.main(["finish-deletions"]) == 0
    assert seen == [True, False]
    assert "tombstones=1" in capsys.readouterr().out


def test_main_exits_one_without_leaking_the_error_text(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    async def broken(*, dry_run: bool) -> FinishReport:
        raise ConnectionError("password=hunter2 host=db.internal")

    monkeypatch.setattr(admin, "_finish_deletions", broken)
    assert admin.main(["finish-deletions"]) == 1
    err = capsys.readouterr().err
    assert "ConnectionError" in err and "hunter2" not in err and "db.internal" not in err


def test_main_exits_one_while_something_is_still_pending(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """An unfinished deletion is not a success the operator's script may ignore."""

    async def pending(*, dry_run: bool) -> FinishReport:
        return FinishReport(tombstones=2, pending_identity=2)

    monkeypatch.setattr(admin, "_finish_deletions", pending)
    assert admin.main(["finish-deletions"]) == 1
    assert "pending_identity=2" in capsys.readouterr().out
