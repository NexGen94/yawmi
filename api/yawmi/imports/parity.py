"""The parity check of Phase A: what the app shows from the mirror and from the local tables.

`run_parity_check` builds two apps with `create_app`, one with `MirrorGoalsSource` injected as
`app.state.goals_source` (and the goal edits laid over it, as production does), the other with
`LocalGoalsSource`, and asks each for `GET /v1/today`, `/v1/overview`, `/v1/goals` and
`/v1/reviews` over in-process ASGI. It never reads or writes the `goals_source` setting: an
injected source is used as it is (`yawmi.goals.deps.active_source`). The clock (`server_now`) is
held still for the whole check, so both apps answer for the same instant.

The two answers are compared as JSON, path by path (`ParityDiff`). A list of objects that carry a
key (`page_id`, `code`, ...) is matched by that key, so a diff reads `milestones[<page>].title`.
Left out of the comparison, because they describe the store and not the plan:

* in `/v1/goals`: `goals_source` (the store's name), `synced_at` and every `notion_edited_at`
  (when the store last changed: a Notion sync for the mirror, the import for the local tables),
  `pending_edits` and every `pending` (the edits not yet in Notion: only the mirror has them;
  their values are compared, as the mirror shows them);
* everywhere: the order of a relation (`card_page_ids`, `outcome_codes`), a set with no stored
  order in the local tables, while the mirror keeps Notion's order.

An endpoint that does not answer 200 from both apps is a diff (`status`), even when both
answer the same error: two equal errors prove nothing. The requests are signed with a random secret made for the check and dropped after it; the app
pool is the given one for the duration and is put back afterwards.
"""

import json
import logging
import secrets
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID

import asyncpg
import httpx
from fastapi import FastAPI
from httpx import ASGITransport
from pydantic import SecretStr

from yawmi.auth.memory_store import InMemoryDeviceStore
from yawmi.auth.tokens import issue_access
from yawmi.db import pool as db_pool
from yawmi.db.tenant import OWNER_ID, Tenant, require_owner, tenant_db
from yawmi.events import models as event_models
from yawmi.goals.edits_store import AsyncpgEditStore
from yawmi.goals.local_store import LocalGoalsSource
from yawmi.goals.source import GoalsSource, MirrorGoalsSource
from yawmi.main import create_app
from yawmi.settings import Settings

ENDPOINTS: tuple[str, ...] = ("/v1/today", "/v1/overview", "/v1/goals", "/v1/reviews")
OK = 200
IGNORED: dict[str, frozenset[str]] = {
    "/v1/goals": frozenset(
        {"goals_source", "synced_at", "pending_edits", "notion_edited_at", "pending"}
    ),
}
UNORDERED = frozenset({"card_page_ids", "outcome_codes"})
LIST_KEYS = ("page_id", "code", "cycle_no", "id", "day")

# the device the check signs its requests for: a web client, never stored
PARITY_DEVICE = UUID("00000000-0000-7000-8000-00000000a005")
TOKEN_TTL_SECONDS = 300
# never connected to: the apps run without their lifespan, on the pool given to the check
UNUSED_DSN = "postgresql://parity.invalid/unused"


@dataclass(frozen=True)
class ParityDiff:
    """One value that differs: where (`endpoint` and a path into its JSON) and the two values
    (`status` when the two answered with different status codes)."""

    endpoint: str
    path: str
    mirror: Any
    local: Any


def _drop(value: Any, ignored: frozenset[str]) -> Any:
    """`value` without the ignored keys, at any depth."""
    if isinstance(value, dict):
        return {k: _drop(v, ignored) for k, v in value.items() if k not in ignored}
    if isinstance(value, list):
        return [_drop(v, ignored) for v in value]
    return value


def _list_key(items: list[Any]) -> str | None:
    """The key the items of a list are matched by: one every item has, with unique values."""
    if not items or not all(isinstance(i, dict) for i in items):
        return None
    for key in LIST_KEYS:
        values = [i.get(key) for i in items]
        if all(v is not None for v in values) and len(set(map(str, values))) == len(values):
            return key
    return None


def _join(path: str, part: str) -> str:
    return f"{path}.{part}" if path else part


def _compare_dicts(
    endpoint: str, mirror: dict[str, Any], local: dict[str, Any], path: str
) -> list[ParityDiff]:
    out: list[ParityDiff] = []
    for key in sorted(mirror.keys() | local.keys()):
        sub = _join(path, key)
        if key not in local or key not in mirror:
            out.append(ParityDiff(endpoint, sub, mirror.get(key), local.get(key)))
        elif key in UNORDERED and isinstance(mirror[key], list) and isinstance(local[key], list):
            if sorted(map(str, mirror[key])) != sorted(map(str, local[key])):
                out.append(ParityDiff(endpoint, sub, mirror[key], local[key]))
        else:
            out.extend(compare(endpoint, mirror[key], local[key], sub))
    return out


def _compare_keyed(
    endpoint: str, mirror: list[Any], local: list[Any], key: str, path: str
) -> list[ParityDiff]:
    mine = {str(i[key]): i for i in mirror}
    theirs = {str(i[key]): i for i in local}
    out: list[ParityDiff] = []
    if list(mine) != list(theirs) and set(mine) == set(theirs):
        out.append(ParityDiff(endpoint, f"{path}[order]", list(mine), list(theirs)))
    for k in [*mine, *(k for k in theirs if k not in mine)]:
        sub = f"{path}[{k}]"
        if k in mine and k in theirs:
            out.extend(compare(endpoint, mine[k], theirs[k], sub))
        else:
            out.append(ParityDiff(endpoint, sub, mine.get(k), theirs.get(k)))
    return out


def _compare_lists(
    endpoint: str, mirror: list[Any], local: list[Any], path: str
) -> list[ParityDiff]:
    key = _list_key(mirror)
    if key is not None and key == _list_key(local):
        return _compare_keyed(endpoint, mirror, local, key, path)
    if len(mirror) != len(local):
        return [ParityDiff(endpoint, path, mirror, local)]
    out: list[ParityDiff] = []
    for n, (a, b) in enumerate(zip(mirror, local, strict=True)):
        out.extend(compare(endpoint, a, b, f"{path}[{n}]"))
    return out


def compare(endpoint: str, mirror: Any, local: Any, path: str = "") -> list[ParityDiff]:
    """Every difference between two JSON values, by path."""
    if isinstance(mirror, dict) and isinstance(local, dict):
        return _compare_dicts(endpoint, mirror, local, path)
    if isinstance(mirror, list) and isinstance(local, list):
        return _compare_lists(endpoint, mirror, local, path)
    if mirror != local or type(mirror) is not type(local):
        return [ParityDiff(endpoint, path, mirror, local)]
    return []


def _settings(secret: str) -> Settings:
    return Settings(database_url=UNUSED_DSN, jwt_secret=SecretStr(secret))


def _app(settings: Settings, install: Callable[[FastAPI], None]) -> FastAPI:
    devices = InMemoryDeviceStore()
    # every request reads its device (current_tenant): the in-process reader is the owner's web
    # device, registered here and nowhere else (the store lives as long as this app)
    devices.add_device(PARITY_DEVICE, "web", name="parity check", user_id=OWNER_ID)
    app = create_app(settings=settings, devices=devices)
    install(app)
    return app


async def _answers(app: FastAPI, headers: dict[str, str]) -> dict[str, tuple[int, Any]]:
    out: dict[str, tuple[int, Any]] = {}
    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://parity") as c:
        for endpoint in ENDPOINTS:
            response = await c.get(endpoint, headers=headers)
            try:
                body = response.json()
            except json.JSONDecodeError:
                body = response.text
            out[endpoint] = (response.status_code, body)
    return out


@contextmanager
def _held(pool: asyncpg.Pool) -> Iterator[None]:
    """The clock held still, the app pool set to `pool` and the access log quiet, all put back
    afterwards."""
    now: datetime = event_models.server_now()
    clock = event_models.server_now
    try:
        previous: asyncpg.Pool | None = db_pool.get_pool()
    except RuntimeError:
        previous = None
    access = logging.getLogger("yawmi.access")
    was_disabled = access.disabled
    event_models.server_now = lambda: now
    db_pool.set_pool(pool)
    access.disabled = True
    try:
        yield
    finally:
        access.disabled = was_disabled
        db_pool.set_pool(previous)
        event_models.server_now = clock


async def run_parity_check(pool: asyncpg.Pool, user_id: UUID = OWNER_ID) -> list[ParityDiff]:
    """The differences between the app over the mirror and over the local tables (none is
    parity), without reading or writing the `goals_source` setting. The mirror is the owner's
    only: another `user_id` raises `MirrorUnavailable` before the pool is touched."""
    tenant = Tenant(user_id)
    require_owner(tenant)
    secret = secrets.token_urlsafe(48)
    settings = _settings(secret)
    token = issue_access(PARITY_DEVICE, "web", secret, TOKEN_TTL_SECONDS, user_id=user_id)
    headers = {"Authorization": f"Bearer {token}"}
    owner = tenant_db(tenant, pool=pool)  # the parity check is the owner's
    mirror: GoalsSource = MirrorGoalsSource(owner)
    local: GoalsSource = LocalGoalsSource(owner, mirror_readings=True)

    def install_mirror(app: FastAPI) -> None:
        app.state.goals_source = mirror
        app.state.goal_edits = AsyncpgEditStore(owner)

    def install_local(app: FastAPI) -> None:
        app.state.goals_source = local

    with _held(pool):
        app_mirror = _app(settings, install_mirror)
        app_local = _app(settings, install_local)
        from_mirror = await _answers(app_mirror, headers)
        from_local = await _answers(app_local, headers)

    diffs: list[ParityDiff] = []
    for endpoint in ENDPOINTS:
        (status_m, body_m), (status_l, body_l) = from_mirror[endpoint], from_local[endpoint]
        if status_m != status_l or status_m != OK:  # two equal errors are not parity
            diffs.append(ParityDiff(endpoint, "status", status_m, status_l))
        ignored = IGNORED.get(endpoint, frozenset())
        diffs.extend(compare(endpoint, _drop(body_m, ignored), _drop(body_l, ignored)))
    return diffs
