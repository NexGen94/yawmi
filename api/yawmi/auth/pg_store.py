"""Postgres `DeviceStore` over asyncpg.

UNTESTED AGAINST A DATABASE: written against the task 3 schema (`yawmi.devices`,
`yawmi.pairing_codes`) and covered only by wiring tests with a fake pool. Run it for real once
the schema is loaded (see the PR notes).

Every statement is atomic on its own (one `UPDATE ... RETURNING`), so concurrent refreshes with
the same token cannot both rotate it: one rotates, the next is answered by the grace with the same
successor (D-186), and any later one finds the grace spent and is reuse (`_REVOKE_REUSED`, the
device is revoked). A pairing code cannot be consumed twice.
"""

from collections.abc import Mapping
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import asyncpg

from yawmi.auth.deps import (
    Device,
    DeviceInfo,
    HeldSession,
    PairingCode,
    StaleAccount,
    log_grace_replay,
)
from yawmi.auth.tokens import REFRESH_REUSE_GRACE
from yawmi.db.tenant import OWNER_ID, Tenant, bind_tenant

_ADD_PAIRING_CODE = """
INSERT INTO yawmi.pairing_codes (code, kind, expires_at, user_id)
VALUES ($1, $2, $3, $4)
ON CONFLICT (code) DO NOTHING
"""

_CONSUME_PAIRING_CODE = """
UPDATE yawmi.pairing_codes
SET used_at = now()
WHERE
  code = $1 AND used_at IS NULL AND expires_at > now()
  AND EXISTS (SELECT 1 FROM yawmi.users WHERE id = pairing_codes.user_id AND status = 'active')
RETURNING code, kind, expires_at, user_id
"""

# No route calls this since SEC-1 (a failed pairing counts against its client only and expires no
# code); the method is kept for the operator.
_EXPIRE_PAIRING_CODES = """
UPDATE yawmi.pairing_codes
SET expires_at = now()
WHERE used_at IS NULL AND expires_at > now()
"""

_CREATE_DEVICE = """
INSERT INTO yawmi.devices (id, name, kind, refresh_hash, paired_at, refresh_rotated_at, user_id)
VALUES ($1, $2, $3, $4, now(), now(), $5)
"""

_GET_DEVICE = """
SELECT id, name, kind, refresh_hash, paired_at, revoked_at, user_id
FROM yawmi.devices
WHERE id = $1
"""

# The refresh token expires on the server too: a hash last rotated `$4` ago or earlier is dead.
# The replaced hash is kept (the right-hand side reads the row as it was) for reuse detection.
_ROTATE_REFRESH = """
UPDATE yawmi.devices
SET prev_refresh_hash = refresh_hash, refresh_hash = $3, refresh_rotated_at = now()
WHERE id = $1 AND refresh_hash = $2 AND revoked_at IS NULL
  AND refresh_rotated_at > now() - $4::interval
"""

# The grace (D-186): the token presented is exactly the one the device's last rotation replaced,
# the current hash is the successor that rotation issued (`$3`, derived from the token by the
# route: `successor_refresh`), the device is live and not a service device, and the rotation is
# younger than the grace `$4`. The route hands that successor out again. The grace is then closed
# by moving the rotation one grace into the past (the current hash lives 60 seconds less of its
# 90 days), so a second replay matches `_REVOKE_REUSED` below: reuse. A concurrent replay waits
# for this row and, once the grace is spent, no longer matches here and goes on to
# `_REVOKE_REUSED`: a third request racing with the same token revokes the device. It returns the
# rotation's own time and now for the audit line (`log_grace_replay`).
_ACCEPT_REPLAY = """
UPDATE yawmi.devices
SET refresh_rotated_at = refresh_rotated_at - $4::interval
WHERE id = $1 AND revoked_at IS NULL AND kind <> 'service'
  AND prev_refresh_hash = $2 AND refresh_hash = $3
  AND refresh_rotated_at > now() - $4::interval
RETURNING refresh_rotated_at + $4::interval AS rotated_at, now() AS at
"""

# Reuse detection (C-27): the token presented is exactly the one the device's last rotation
# replaced (`prev_refresh_hash`, 0026), the device is live, and it was last rotated more than the
# grace `$3` ago (`REFRESH_REUSE_GRACE`, or the grace was spent by `_ACCEPT_REPLAY`): a rotated
# token came back, so the device is revoked. Any
# other wrong token (random text with a known device id, a token two rotations old) matches nothing
# here and is a plain 401; so is a current hash that is merely too old. A service device holds no
# hash. A revoked device keeps neither hash.
_REVOKE_REUSED = """
UPDATE yawmi.devices
SET revoked_at = now(), refresh_hash = NULL, prev_refresh_hash = NULL
WHERE id = $1 AND revoked_at IS NULL AND prev_refresh_hash = $2
  AND kind <> 'service' AND refresh_rotated_at <= now() - $3::interval
RETURNING user_id
"""

_REVOKE = """
UPDATE yawmi.devices
SET revoked_at = COALESCE(revoked_at, now()), refresh_hash = NULL, prev_refresh_hash = NULL
WHERE id = $1
"""

# The same, scoped to the caller: the user `$2` must be `users.is_owner` in this statement (a
# service token acts for the user it was issued for, and only the owner's may revoke) and the
# device must be that user's own (SEC-10). Another user's device matches nothing, exactly like an
# unknown id; revoking across users is the operator's `yawmi-admin revoke` (no `by_owner`).
_REVOKE_BY_OWNER = """
UPDATE yawmi.devices
SET revoked_at = COALESCE(revoked_at, now()), refresh_hash = NULL, prev_refresh_hash = NULL
WHERE id = $1 AND user_id = $2 AND EXISTS (SELECT 1 FROM yawmi.users WHERE id = $2 AND is_owner)
"""

# For the operator: no refresh hash, ever.
_LIST_DEVICES = """
SELECT id, name, kind, paired_at, revoked_at, user_id
FROM yawmi.devices
ORDER BY paired_at NULLS LAST, id
"""

# Same transaction as _REVOKE: a revoked device keeps no Web Push subscription. Since 0005 the
# subscriptions are rows of the device's user, reachable only in that user's tenant role (yawmi_api
# holds no privilege on them): the transaction switches to the device's user (bind_tenant) first.
_DEVICE_USER = "SELECT user_id FROM yawmi.devices WHERE id = $1"
_DROP_PUSH = "DELETE FROM yawmi.push_subscriptions WHERE device_id = $1"


# The device a new session replaces (`HeldSession`): revoked iff the cookie's hash is current, the
# device is live and not a service device, and the hash is younger than the refresh TTL. The same
# statement runs whether the cookie verifies or not (a match then costs two more: the tenant
# switch and the push delete). A concurrent request with the same cookie waits for this row and
# then matches nothing, so a device is replaced once.
_REPLACE_HELD = """
UPDATE yawmi.devices
SET revoked_at = now(), refresh_hash = NULL, prev_refresh_hash = NULL
WHERE id = $1 AND refresh_hash = $2 AND revoked_at IS NULL AND kind <> 'service'
  AND refresh_rotated_at > now() - $3::interval
RETURNING user_id
"""


class _Refused(Exception):
    """The cap refused the new device: raised inside the transaction to roll the replacement
    back, caught outside it."""


# The device cap (`create_capped_device`): the user row is locked, so two sign-ins of one user
# count and insert one after the other.
_LOCK_USER = "SELECT id FROM yawmi.users WHERE id = $1 FOR UPDATE"

# Then every device row the transaction may revoke (the held one, and the user's live devices,
# among them the cap's victim) is locked in one statement, in id order. Two transactions lock
# their own user's row and then a shared order of device rows, so they cannot wait on each other
# in a cycle: two users at the cap holding each other's cookies would otherwise deadlock.
_LOCK_DEVICES = """
SELECT id
FROM yawmi.devices
WHERE id = $2 OR (user_id = $1 AND revoked_at IS NULL)
ORDER BY id
FOR UPDATE
"""
_LIVE_DEVICES = """
SELECT id, kind
FROM yawmi.devices
WHERE user_id = $1 AND revoked_at IS NULL
ORDER BY paired_at, id
"""


def affected_rows(command_tag: str) -> int:
    """Row count from an asyncpg command tag: `UPDATE 1` -> 1, `INSERT 0 1` -> 1."""
    return int(command_tag.rsplit(" ", 1)[-1])


def device_from_row(row: Mapping[str, Any]) -> Device:
    return Device(
        id=row["id"],
        name=row["name"],
        kind=row["kind"],
        refresh_hash=row["refresh_hash"],
        paired_at=row["paired_at"],
        revoked_at=row["revoked_at"],
        user_id=row["user_id"],
    )


async def _replace_held(conn: asyncpg.Connection, held: HeldSession) -> tuple[UUID, UUID] | None:
    """Revoke the device `held` names if its cookie verifies: `(device, its user)`, else `None`."""
    user_id = await conn.fetchval(_REPLACE_HELD, held.device_id, held.refresh_hash, held.max_age)
    return None if user_id is None else (held.device_id, user_id)


async def _drop_push_of(conn: asyncpg.Connection, revoked: tuple[UUID, UUID] | None) -> None:
    """Delete a revoked device's push subscriptions as its own user (`bind_tenant`), as `revoke`
    does. Switches the transaction's role, so it comes after every devices write."""
    if revoked is None:
        return
    device_id, user_id = revoked
    await bind_tenant(conn, Tenant(user_id))
    await conn.execute(_DROP_PUSH, device_id)


class AsyncpgDeviceStore:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self._pool = pool

    async def add_pairing_code(
        self, code: str, kind: str, expires_at: datetime, user_id: UUID = OWNER_ID
    ) -> bool:
        tag = await self._pool.execute(_ADD_PAIRING_CODE, code, kind, expires_at, user_id)
        return affected_rows(tag) == 1

    async def consume_pairing_code(self, code: str) -> PairingCode | None:
        row = await self._pool.fetchrow(_CONSUME_PAIRING_CODE, code)
        if row is None:
            return None
        return PairingCode(
            code=row["code"], kind=row["kind"], expires_at=row["expires_at"], user_id=row["user_id"]
        )

    async def expire_pairing_codes(self) -> int:
        return affected_rows(await self._pool.execute(_EXPIRE_PAIRING_CODES))

    async def create_device(
        self,
        name: str,
        kind: str,
        refresh_hash: str,
        user_id: UUID,
        *,
        replacing: HeldSession | None = None,
    ) -> UUID:
        device_id = uuid4()
        if replacing is None:
            await self._pool.execute(_CREATE_DEVICE, device_id, name, kind, refresh_hash, user_id)
            return device_id
        try:
            async with self._pool.acquire() as conn, conn.transaction():
                # same order as `create_capped_device`: the user's row, then the device rows
                if await conn.fetchval(_LOCK_USER, user_id) is None:
                    raise StaleAccount
                await conn.fetch(_LOCK_DEVICES, user_id, replacing.device_id)
                replaced = await _replace_held(conn, replacing)
                await conn.execute(_CREATE_DEVICE, device_id, name, kind, refresh_hash, user_id)
                await _drop_push_of(conn, replaced)
        except (asyncpg.IntegrityConstraintViolationError, asyncpg.TransactionRollbackError):
            raise StaleAccount from None  # rolled back: try again (the DETAIL names the user)
        return device_id

    async def create_capped_device(
        self,
        name: str,
        kind: str,
        refresh_hash: str,
        user_id: UUID,
        *,
        max_active: int,
        replacing: HeldSession | None = None,
    ) -> UUID | None:
        try:
            async with self._pool.acquire() as conn, conn.transaction():
                if await conn.fetchval(_LOCK_USER, user_id) is None:
                    raise StaleAccount  # deleted by an owner claim since the caller read it
                held_id = None if replacing is None else replacing.device_id
                await conn.fetch(_LOCK_DEVICES, user_id, held_id)
                # before the count: a re-sign-in from the same browser frees its own slot
                replaced = None if replacing is None else await _replace_held(conn, replacing)
                live = await conn.fetch(_LIVE_DEVICES, user_id)
                victim: UUID | None = None
                if len(live) >= max_active:
                    webs = [r["id"] for r in live if r["kind"] == "web"]
                    if kind != "web" or not webs:
                        raise _Refused  # rolls the replacement back
                    victim = webs[0]
                device_id = uuid4()
                await conn.execute(_CREATE_DEVICE, device_id, name, kind, refresh_hash, user_id)
                if victim is not None:
                    await conn.execute(_REVOKE, victim)
                # last: the tenant roles cannot insert or revoke devices
                await _drop_push_of(conn, None if victim is None else (victim, user_id))
                await _drop_push_of(conn, replaced)
                return device_id
        except _Refused:
            return None
        except (asyncpg.IntegrityConstraintViolationError, asyncpg.TransactionRollbackError):
            # a lost race (the DETAIL names the user: never let it out), or a deadlock or
            # serialization failure the lock order should rule out: rolled back, try again
            raise StaleAccount from None

    async def get_device(self, device_id: UUID) -> Device | None:
        row = await self._pool.fetchrow(_GET_DEVICE, device_id)
        return None if row is None else device_from_row(row)

    async def rotate_refresh(
        self, device_id: UUID, old_hash: str, new_hash: str, *, max_age: timedelta
    ) -> bool:
        tag = await self._pool.execute(_ROTATE_REFRESH, device_id, old_hash, new_hash, max_age)
        if affected_rows(tag) == 1:
            return True
        async with self._pool.acquire() as conn, conn.transaction():
            # refused: the previous token once inside the grace gets its successor back (D-186)
            replay = await conn.fetchrow(
                _ACCEPT_REPLAY, device_id, old_hash, new_hash, REFRESH_REUSE_GRACE
            )
            if replay is not None:
                log_grace_replay(device_id, replay["rotated_at"], replay["at"])
                return True
            # else, if that was a reused token, revoke the device as `revoke` does (C-27)
            user_id = await conn.fetchval(_REVOKE_REUSED, device_id, old_hash, REFRESH_REUSE_GRACE)
            await _drop_push_of(conn, None if user_id is None else (device_id, user_id))
        return False

    async def revoke(self, device_id: UUID, *, by_owner: UUID | None = None) -> bool:
        async with self._pool.acquire() as conn, conn.transaction():
            if by_owner is None:
                tag = await conn.execute(_REVOKE, device_id)
            else:
                tag = await conn.execute(_REVOKE_BY_OWNER, device_id, by_owner)
            if affected_rows(tag) != 1:
                # an unknown device, or a refused caller (`by_owner` is not the owner, or the
                # device is another user's): the device was not revoked, so none of its rows is
                # touched, its subscriptions included. A device already revoked still matches the
                # UPDATE, so a retry drops them again.
                return False
            row = await conn.fetchrow(_DEVICE_USER, device_id)
            if row is not None:  # the row can only be gone if it was deleted meanwhile
                await bind_tenant(conn, Tenant(row["user_id"]))
                await conn.execute(_DROP_PUSH, device_id)
        return True

    async def list_devices(self) -> list[DeviceInfo]:
        rows = await self._pool.fetch(_LIST_DEVICES)
        return [
            DeviceInfo(
                id=r["id"],
                name=r["name"],
                kind=r["kind"],
                paired_at=r["paired_at"],
                revoked_at=r["revoked_at"],
                user_id=r["user_id"],
            )
            for r in rows
        ]
