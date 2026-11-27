"""The start-up self-check: can `yawmi_api` or `yawmi_user` still read the mirror?

It logs an error and lets the app start (`yawmi.db.selfcheck` says why it does not refuse: the
image may start before loader 6 has applied 0006, and refusing would lock the running production
out). No database is needed except for the catalog test at the bottom.
"""

import logging
import os
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import asyncpg
import pytest
from pydantic import SecretStr
from test_migrations import (  # type: ignore[import-not-found]
    EXPECTED_FILES,
    MIGRATIONS_DIR,
    STUB_SQL,
    _reset,
)

from yawmi.db.migrate import migrate
from yawmi.db.selfcheck import MIRROR_OPEN, check_mirror_grants
from yawmi.main import create_app
from yawmi.settings import Settings

DSN = os.environ.get("TEST_DATABASE_URL")


class Pool:
    def __init__(self, answer: Any) -> None:
        self.answer = answer
        self.closed = False

    async def fetchval(self, query: str, *args: Any) -> Any:
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer

    async def close(self) -> None:
        self.closed = True


async def test_an_open_mirror_is_an_error_line_and_the_answer_is_true(
    caplog: pytest.LogCaptureFixture,
) -> None:
    with caplog.at_level(logging.WARNING, logger="yawmi.db"):
        assert await check_mirror_grants(Pool(True)) is True
    [record] = caplog.records
    assert record.levelno == logging.ERROR
    assert "loader 6" in record.getMessage() and "yawmi-db-6-mirror.yml" in record.getMessage()


async def test_a_closed_mirror_logs_nothing(caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.DEBUG, logger="yawmi.db"):
        assert await check_mirror_grants(Pool(False)) is False
    assert caplog.records == []


async def test_a_check_that_cannot_run_is_a_warning_with_the_class_only(
    caplog: pytest.LogCaptureFixture,
) -> None:
    with caplog.at_level(logging.WARNING, logger="yawmi.db"):
        assert await check_mirror_grants(Pool(ConnectionError("detail-xyz"))) is False
    assert "ConnectionError" in caplog.text and "detail-xyz" not in caplog.text


async def test_the_app_starts_even_when_the_mirror_is_open(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    pool = Pool(True)

    async def fake_create_pool(dsn: str, **_: Any) -> Pool:
        return pool

    monkeypatch.setattr("yawmi.main.create_pool", fake_create_pool)
    config = Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib",
        jwt_secret=SecretStr("test-secret-for-unit-tests-only-0123456789"),
    )
    app = create_app(settings=config)
    with caplog.at_level(logging.ERROR, logger="yawmi.db"):
        async with app.router.lifespan_context(app):
            assert app.state.devices is not None  # it started
    assert MIRROR_OPEN in caplog.text
    assert pool.closed


@pytest.fixture
async def conn() -> AsyncIterator[asyncpg.Connection]:
    if not DSN:
        if os.environ.get("CI"):
            pytest.fail("CI is set but TEST_DATABASE_URL is not: cannot run the database tests")
        pytest.skip("TEST_DATABASE_URL is not set (database tests run in CI)")
    c = await asyncpg.connect(DSN)
    try:
        await c.execute(STUB_SQL.read_text(encoding="utf-8"))
        await _reset(c)
        yield c
    finally:
        await c.execute("RESET ROLE")
        await _reset(c)  # leave no half-granted schema for the next suite
        await c.close()


async def test_the_catalog_says_open_before_0006_closed_after_and_open_again_after_loader_3(
    conn: asyncpg.Connection, tmp_path: Path
) -> None:
    assert DSN
    upto = tmp_path / "upto_0005"
    upto.mkdir()
    for name in EXPECTED_FILES[:5]:
        (upto / name).write_bytes((MIGRATIONS_DIR / name).read_bytes())
    await migrate(DSN, migrations_dir=upto)
    assert await check_mirror_grants(conn) is True  # why the start is not refused: expected here

    await migrate(DSN)  # 0006
    assert await check_mirror_grants(conn) is False

    # what loader 3's grants block does on every run
    await conn.execute("GRANT USAGE ON SCHEMA yawmi_ro TO yawmi_api")
    await conn.execute("GRANT SELECT ON yawmi_ro.notion_card_fields TO yawmi_api")
    assert await check_mirror_grants(conn) is True
    await conn.execute(
        (MIGRATIONS_DIR / "0006_owner_only_mirror.sql").read_text(encoding="utf-8")
    )  # loader 6
    assert await check_mirror_grants(conn) is False

    # a column grant alone, and the tenant role, are caught too
    await conn.execute("GRANT SELECT (page_id) ON raqib.notion_cards TO yawmi_user")
    assert await check_mirror_grants(conn) is True
