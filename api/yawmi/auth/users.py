"""Users and the owner link (design T3 section 3, W2): the `UsersStore` contract and its two stores.

`yawmi.users` is a system table: it is read and written as plain `yawmi_api` (the auth path),
never through a `TenantPool`. A user is found by its Supabase `sub` (`auth_sub`) only, never by
email. The reserved owner row (`OWNER_ID`) has no `auth_sub` until the operator links it, and no
route can do that: `yawmi-admin link-user --user <supabase uuid>` calls `link_user`, in one
transaction, after the owner has signed in once (an ordinary, empty account):

1. It locks the owner row and the account of that `sub`, and refuses (`LinkRefused`, nothing
   changed) unless the account exists and is active, the owner row is not linked yet, and the
   account owns no row in any `OWNED_TABLES` table (the refusal names the tables).
2. It drops the empty account (its devices are revoked and handed to the owner, since a device row
   is never deleted by the link; its unused pairing codes expired) and links the owner row to the
   `sub` and the email.
3. A second run for the same `sub` changes nothing (`already_linked`). `dry_run` runs all of it and
   rolls it back, so it reports exactly what the real run would do.

Account deletion (W15) is the one place a device row IS deleted, on purpose: `begin_deletion`
turns the `users` row into a tombstone (status `deleting`, email gone, `sub` kept, committed on its
own), `delete_data` calls `yawmi.delete_my_account()` (migration 0015) bound to that user's tenant to
empty every owned table, then the push endpoints, sync cursors, devices and pairing codes, and
`finish_deletion` drops the `users` row once the Supabase identity is gone. Each step is safe to run
again; `list_tombstones` is what `yawmi-admin finish-deletions` walks.

The app keeps the store on `app.state.users`; routes read it through `get_users`.
"""

from collections.abc import Callable
from contextlib import suppress
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from typing import Annotated, Literal, Protocol
from uuid import UUID, uuid4

import asyncpg
from fastapi import Depends, Request

from yawmi.auth.deps import StaleAccount
from yawmi.auth.memory_store import InMemoryDeviceStore
from yawmi.db.tenant import OWNER_ID, Tenant, bind_tenant

UserStatus = Literal["active", "disabled", "deleting"]
LinkRefusal = Literal["not_found", "owner_linked", "owner_missing", "disabled", "has_data"]
LinkOutcome = Literal["linked", "already_linked", "dry_run"]

# The tables row-level security filters by `user_id` (migration 0005, section 10): owning a row
# in any of them is "having data". A test keeps this list equal to the catalog.
OWNED_TABLES = (
    "events",
    "habits",
    "habit_categories",
    "habit_reminders",
    "habit_logs",
    "push_subscriptions",
    "reminder_sends",
    "daily_metrics",
    "focus_sessions",
    "breath_sessions",
    "ai_insights",
    "user_settings",
    "ai_consents",
    "ai_memory",
    "journal_entries",
    "mood_logs",
    "goal_tasks",
    "indicators",
    "focus_plans",
    "notice_sends",
    "outcomes",
    "cycles",
    "cards",
    "card_outcomes",
    "milestones",
    "milestone_cards",
    "kpis",
    "kpi_readings",
    "goal_changes",
    "import_runs",
    "import_items",
    "goal_ref_map",
    "goal_child_weights",
    "ai_usage",
    "item_notes",
    "rest_days",
    "achievements",
    "appointments",
)


@dataclass(frozen=True)
class User:
    id: UUID
    email: str | None
    is_owner: bool
    status: UserStatus


@dataclass(frozen=True)
class Tombstone:
    """A user whose deletion has begun: the account row (status `deleting`) and the Supabase `sub`
    that identity step needs (None for a row that never had one)."""

    user_id: UUID
    sub: UUID | None


@dataclass(frozen=True)
class UserInfo:
    """What `yawmi-admin users` shows: no `auth_sub`."""

    id: UUID
    email: str | None
    is_owner: bool
    status: UserStatus
    created_at: datetime


class LinkRefused(Exception):  # a refusal, not a bug: the operator command prints its reason
    """The owner link was refused and nothing changed. `reason` says why; for `has_data`, `tables`
    names the owned tables that hold a row of the account (never a row)."""

    def __init__(self, reason: LinkRefusal, tables: tuple[str, ...] = ()) -> None:
        super().__init__(reason)
        self.reason = reason
        self.tables = tables


@dataclass(frozen=True)
class LinkPlan:
    """What a link does (or, in a dry run, would do) to the account it folds into the owner row."""

    user_id: UUID  # the account row that is dropped
    email: str | None  # which account it is: shown by a dry run, never a secret
    created_at: datetime
    devices: int
    active_devices: int
    pairing_codes: int  # unused ones: the others have nothing left to expire


@dataclass(frozen=True)
class LinkResult:
    outcome: LinkOutcome
    plan: LinkPlan | None  # None when the owner row was already linked to this account


class UsersStore(Protocol):
    async def ensure(self, sub: UUID, email: str | None) -> User:
        """The user of Supabase `sub`, created on first sight; its email follows Supabase."""
        ...

    async def get(self, user_id: UUID) -> User | None: ...

    async def find_by_sub(self, sub: UUID) -> User | None:
        """The user of `sub`, never creating one."""
        ...

    async def list_users(self) -> list[UserInfo]:
        """Every user, oldest first, for `yawmi-admin users`."""
        ...

    async def begin_deletion(self, user_id: UUID) -> Tombstone | None:
        """Turn the account into a tombstone, committed on its own: status `deleting`, email gone,
        `sub` kept, `deletion_requested_at` set once. `None` (nothing changed) for the owner's row, a
        disabled account or an unknown user. Running it again on a tombstone changes nothing."""
        ...

    async def list_tombstones(self) -> list[Tombstone]:
        """Every unfinished deletion, oldest first, for `yawmi-admin finish-deletions`."""
        ...

    async def delete_data(self, user_id: UUID, *, dry_run: bool = False) -> int:
        """Empty the tombstone's owned tables, push endpoints, sync cursors, devices and pairing
        codes in one transaction bound to its tenant (`yawmi.delete_my_account()`); the count of rows
        removed. Nothing happens for an account that is not a tombstone. With `dry_run` the count is
        what it would remove and nothing is kept."""
        ...

    async def finish_deletion(self, user_id: UUID) -> bool:
        """Delete the `users` row of a tombstone (never an active account, never the owner): the
        last step, after the Supabase identity is gone. `False` when there was nothing to delete."""
        ...

    async def link_user(self, sub: UUID, *, dry_run: bool = False) -> LinkResult:
        """Link the owner row to the Supabase account `sub` (the operator command's one step),
        dropping that account's empty row; `LinkRefused` (nothing changed) when it cannot,
        `StaleAccount` when a concurrent change to the account made a write fail. With `dry_run`
        nothing is kept and the outcome is `dry_run`; for an owner row already linked to `sub`
        the outcome is `already_linked` and nothing changes."""
        ...


def get_users(request: Request) -> UsersStore:
    store: UsersStore | None = getattr(request.app.state, "users", None)
    if store is None:
        raise RuntimeError("users store is not initialised: create the app with create_app()")
    return store


UsersDep = Annotated[UsersStore, Depends(get_users)]


# ---------------------------------------------------------------------------
# Postgres
# ---------------------------------------------------------------------------

_USER_COLUMNS = "id, email, is_owner, status"

# A user is created on first sight of its `sub`; a later sign-in refreshes the email (one that
# Supabase no longer sends is kept).
_ENSURE = f"""
INSERT INTO yawmi.users (id, auth_sub, email)
VALUES ($1, $2, $3)
ON CONFLICT (auth_sub) DO UPDATE SET email = CASE
  WHEN yawmi.users.status = 'deleting' THEN yawmi.users.email  -- a tombstone never gets its email back
  ELSE COALESCE(EXCLUDED.email, yawmi.users.email)
END
RETURNING {_USER_COLUMNS}
"""

_GET = f"SELECT {_USER_COLUMNS} FROM yawmi.users WHERE id = $1"
_FIND_BY_SUB = f"SELECT {_USER_COLUMNS} FROM yawmi.users WHERE auth_sub = $1"
_LIST = f"SELECT {_USER_COLUMNS}, created_at FROM yawmi.users ORDER BY created_at, id"
# Both rows are locked, the owner row first, so two runs cannot deadlock.
_LOCK_OWNER = "SELECT auth_sub FROM yawmi.users WHERE id = $1 AND is_owner FOR UPDATE"
_LOCK_BY_SUB = (
    "SELECT id, email, status, created_at FROM yawmi.users WHERE auth_sub = $1 FOR UPDATE"
)

# The owned tables the account holds a row in (run as the account's tenant role, so row-level
# security counts that user's rows only): one name per table, never a row.
_TABLES_WITH_DATA = " UNION ALL ".join(
    f"SELECT '{t}' WHERE EXISTS (SELECT 1 FROM yawmi.{t})" for t in OWNED_TABLES
)

_COUNT_DEVICES = """
SELECT count(*) AS devices, count(*) FILTER (WHERE revoked_at IS NULL) AS active
FROM yawmi.devices WHERE user_id = $1
"""
_COUNT_CODES = "SELECT count(*) FROM yawmi.pairing_codes WHERE user_id = $1 AND used_at IS NULL"

# A device row is never deleted by the link (sync_cursor and the composite keys point at it): the
# empty account's devices are revoked and handed to the owner, its pairing codes expired and handed
# over, so its row can go. Account deletion is the one exception, through yawmi.delete_my_account().
_HAND_OVER_DEVICES = """
UPDATE yawmi.devices
SET revoked_at = COALESCE(revoked_at, now()), refresh_hash = NULL, prev_refresh_hash = NULL, user_id = $2
WHERE user_id = $1
"""
_HAND_OVER_CODES = """
UPDATE yawmi.pairing_codes
SET user_id = $2, expires_at = LEAST(expires_at, now())
WHERE user_id = $1
"""
_DELETE_USER = "DELETE FROM yawmi.users WHERE id = $1 AND NOT is_owner"

# The tombstone: status, email and the first request time in one UPDATE, as plain yawmi_api; the
# owner's row and a disabled account never match.
_TOMBSTONE = """
UPDATE yawmi.users
SET
  status = 'deleting',
  email = NULL,
  deletion_requested_at = COALESCE(deletion_requested_at, now())
WHERE id = $1 AND NOT is_owner AND status IN ('active', 'deleting')
RETURNING id, auth_sub
"""
_LIST_TOMBSTONES = """
SELECT id, auth_sub FROM yawmi.users
WHERE status = 'deleting' AND NOT is_owner
ORDER BY deletion_requested_at, id
"""
_FINISH_DELETION = "DELETE FROM yawmi.users WHERE id = $1 AND status = 'deleting' AND NOT is_owner"
_DELETE_DATA = "SELECT yawmi.delete_my_account()"

# The account row is deleted first: it holds the `sub`, which is unique.
_LINK_OWNER = """
UPDATE yawmi.users
SET auth_sub = $2, email = $3, claimed_at = now()
WHERE id = $1
"""


def _user(row: asyncpg.Record) -> User:
    return User(id=row["id"], email=row["email"], is_owner=row["is_owner"], status=row["status"])


async def _tables_with_data(conn: asyncpg.Connection, user_id: UUID) -> tuple[str, ...]:
    """The owned tables in which `user_id` owns a row. Runs in a savepoint switched to that
    user's tenant role, rolled back afterwards: the role and tenant are `SET LOCAL`, and rolling
    the savepoint back restores plain `yawmi_api` for the rest of the transaction."""
    savepoint = conn.transaction()
    await savepoint.start()
    try:
        await bind_tenant(conn, Tenant(user_id))
        return tuple(sorted(r[0] for r in await conn.fetch(_TABLES_WITH_DATA)))
    finally:
        await savepoint.rollback()


class AsyncpgUsersStore:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self._pool = pool

    async def ensure(self, sub: UUID, email: str | None) -> User:
        try:
            return _user(await self._pool.fetchrow(_ENSURE, uuid4(), sub, email))
        except asyncpg.IntegrityConstraintViolationError:
            raise StaleAccount from None  # the DETAIL names the `sub`: never let it out

    async def get(self, user_id: UUID) -> User | None:
        row = await self._pool.fetchrow(_GET, user_id)
        return None if row is None else _user(row)

    async def find_by_sub(self, sub: UUID) -> User | None:
        row = await self._pool.fetchrow(_FIND_BY_SUB, sub)
        return None if row is None else _user(row)

    async def list_users(self) -> list[UserInfo]:
        rows = await self._pool.fetch(_LIST)
        return [
            UserInfo(
                id=r["id"],
                email=r["email"],
                is_owner=r["is_owner"],
                status=r["status"],
                created_at=r["created_at"],
            )
            for r in rows
        ]

    async def begin_deletion(self, user_id: UUID) -> Tombstone | None:
        row = await self._pool.fetchrow(_TOMBSTONE, user_id)  # one statement: committed at once
        return None if row is None else Tombstone(row["id"], row["auth_sub"])

    async def list_tombstones(self) -> list[Tombstone]:
        return [Tombstone(r["id"], r["auth_sub"]) for r in await self._pool.fetch(_LIST_TOMBSTONES)]

    async def delete_data(self, user_id: UUID, *, dry_run: bool = False) -> int:
        async with self._pool.acquire() as conn:
            transaction = conn.transaction()
            await transaction.start()
            try:
                await bind_tenant(conn, Tenant(user_id))  # the function acts on the tenant only
                removed = int(await conn.fetchval(_DELETE_DATA))
            except BaseException:
                with suppress(Exception):  # a failed rollback must not mask the real error
                    await transaction.rollback()
                raise
            if dry_run:
                await transaction.rollback()
            else:
                await transaction.commit()
            return removed

    async def finish_deletion(self, user_id: UUID) -> bool:
        return (await self._pool.execute(_FINISH_DELETION, user_id)) == "DELETE 1"

    async def link_user(self, sub: UUID, *, dry_run: bool = False) -> LinkResult:
        try:
            async with self._pool.acquire() as conn:
                transaction = conn.transaction()
                await transaction.start()
                try:
                    plan = await self._link(conn, sub)
                except BaseException:
                    with suppress(Exception):  # a failed rollback must not mask the real error
                        await transaction.rollback()
                    raise
                if dry_run or plan is None:
                    await transaction.rollback()  # a dry run keeps nothing; a no-op wrote nothing
                else:
                    await transaction.commit()
        except asyncpg.IntegrityConstraintViolationError:
            raise StaleAccount from None  # the DETAIL names a `sub` or a user id
        if plan is None:
            return LinkResult("already_linked", None)
        return LinkResult("dry_run" if dry_run else "linked", plan)

    @staticmethod
    async def _link(conn: asyncpg.Connection, sub: UUID) -> LinkPlan | None:
        owner = await conn.fetchrow(_LOCK_OWNER, OWNER_ID)
        account = await conn.fetchrow(_LOCK_BY_SUB, sub)
        if account is not None and account["id"] == OWNER_ID:
            return None  # already linked to this very account
        if owner is None:
            raise LinkRefused("owner_missing")
        if owner["auth_sub"] is not None:
            raise LinkRefused("owner_linked")
        if account is None:
            raise LinkRefused("not_found")
        if account["status"] != "active":
            raise LinkRefused("disabled")
        user_id = account["id"]
        if tables := await _tables_with_data(conn, user_id):
            raise LinkRefused("has_data", tables)
        counts = await conn.fetchrow(_COUNT_DEVICES, user_id)
        plan = LinkPlan(
            user_id=user_id,
            email=account["email"],
            created_at=account["created_at"],
            devices=counts["devices"],
            active_devices=counts["active"],
            pairing_codes=await conn.fetchval(_COUNT_CODES, user_id),
        )
        await conn.execute(_HAND_OVER_DEVICES, user_id, OWNER_ID)
        await conn.execute(_HAND_OVER_CODES, user_id, OWNER_ID)
        await conn.execute(_DELETE_USER, user_id)
        await conn.execute(_LINK_OWNER, OWNER_ID, sub, account["email"])
        return plan


# ---------------------------------------------------------------------------
# In memory (tests)
# ---------------------------------------------------------------------------


def _utc_now() -> datetime:
    return datetime.now(UTC)


class InMemoryUsersStore:
    """Same semantics as the Postgres store, the owner row included. `devices` (when given) is
    revoked and handed over like the device rows are; `has_data` says whether a user owns rows
    (the in-memory data stores are per user and know nothing of each other, so a refusal names no
    table)."""

    def __init__(
        self,
        *,
        devices: InMemoryDeviceStore | None = None,
        has_data: Callable[[UUID], bool] | None = None,
        clock: Callable[[], datetime] = _utc_now,
        on_delete_data: Callable[[UUID], None] | None = None,
    ) -> None:
        self.devices = devices
        self.has_data = has_data or (lambda _user_id: False)
        # stands in for the owned tables the Postgres function empties (the in-memory data stores
        # are per user and know nothing of this one)
        self.on_delete_data = on_delete_data
        self.clock = clock
        now = clock()
        self._users: dict[UUID, User] = {
            OWNER_ID: User(id=OWNER_ID, email=None, is_owner=True, status="active")
        }
        self._created: dict[UUID, datetime] = {OWNER_ID: now}
        self._subs: dict[UUID, UUID] = {}  # auth_sub -> user id

    async def ensure(self, sub: UUID, email: str | None) -> User:
        user_id = self._subs.get(sub)
        if user_id is None:
            user = User(id=uuid4(), email=email, is_owner=False, status="active")
            self._users[user.id] = user
            self._created[user.id] = self.clock()
            self._subs[sub] = user.id
            return user
        user = self._users[user_id]
        if email is not None and user.status != "deleting":  # a tombstone never gets its email back
            user = self._users[user_id] = replace(user, email=email)
        return user

    async def get(self, user_id: UUID) -> User | None:
        return self._users.get(user_id)

    async def find_by_sub(self, sub: UUID) -> User | None:
        user_id = self._subs.get(sub)
        return None if user_id is None else self._users.get(user_id)

    async def list_users(self) -> list[UserInfo]:
        return [
            UserInfo(
                id=u.id,
                email=u.email,
                is_owner=u.is_owner,
                status=u.status,
                created_at=self._created[u.id],
            )
            for u in self._users.values()
        ]

    async def begin_deletion(self, user_id: UUID) -> Tombstone | None:
        user = self._users.get(user_id)
        if user is None or user.is_owner or user.status not in ("active", "deleting"):
            return None
        self._users[user_id] = replace(user, status="deleting", email=None)
        return Tombstone(user_id, self.auth_sub_of(user_id))

    async def list_tombstones(self) -> list[Tombstone]:
        return [
            Tombstone(u.id, self.auth_sub_of(u.id))
            for u in self._users.values()
            if u.status == "deleting" and not u.is_owner
        ]

    async def delete_data(self, user_id: UUID, *, dry_run: bool = False) -> int:
        user = self._users.get(user_id)
        if user is None or user.is_owner or user.status != "deleting":
            return 0
        if dry_run:
            return self.devices.counts_for(user_id)[0] if self.devices is not None else 0
        removed = self.devices.delete_for_user(user_id) if self.devices is not None else 0
        if self.on_delete_data is not None:
            self.on_delete_data(user_id)
        return removed

    async def finish_deletion(self, user_id: UUID) -> bool:
        user = self._users.get(user_id)
        if user is None or user.is_owner or user.status != "deleting":
            return False
        del self._users[user_id]
        self._created.pop(user_id, None)
        for sub, owner in list(self._subs.items()):
            if owner == user_id:
                del self._subs[sub]
        return True

    async def link_user(self, sub: UUID, *, dry_run: bool = False) -> LinkResult:
        account_id = self._subs.get(sub)
        if account_id == OWNER_ID:
            return LinkResult("already_linked", None)
        if OWNER_ID in self._subs.values():
            raise LinkRefused("owner_linked")
        if account_id is None:
            raise LinkRefused("not_found")
        account = self._users[account_id]
        if account.status != "active":
            raise LinkRefused("disabled")
        if self.has_data(account_id):
            raise LinkRefused("has_data")
        devices, active, codes = (
            self.devices.counts_for(account_id) if self.devices is not None else (0, 0, 0)
        )
        plan = LinkPlan(
            user_id=account_id,
            email=account.email,
            created_at=self._created[account_id],
            devices=devices,
            active_devices=active,
            pairing_codes=codes,
        )
        if dry_run:
            return LinkResult("dry_run", plan)
        if self.devices is not None:
            self.devices.hand_over_devices(account_id, OWNER_ID)
        del self._users[account_id]
        self._subs[sub] = OWNER_ID
        self._users[OWNER_ID] = replace(self._users[OWNER_ID], email=account.email)
        return LinkResult("linked", plan)

    # --- tests only ---------------------------------------------------------------------------

    def set_status(self, user_id: UUID, status: UserStatus) -> None:
        self._users[user_id] = replace(self._users[user_id], status=status)

    def count(self) -> int:
        return len(self._users)

    def auth_sub_of(self, user_id: UUID) -> UUID | None:
        return next((s for s, u in self._subs.items() if u == user_id), None)
