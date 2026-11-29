"""Users and the owner claim (design T3 section 3): the `UsersStore` contract and its two stores.

`yawmi.users` is a system table: it is read and written as plain `yawmi_api` (the auth path),
never through a `TenantPool`. A user is found by its Supabase `sub` (`auth_sub`) only, never by
email. The reserved owner row (`OWNER_ID`) has no `auth_sub` until the owner claims it:

1. The owner signs in once (`POST /v1/auth/session`), which makes an ordinary, empty account,
   and reads its id from `GET /v1/me` (or the operator finds it in `yawmi-admin users`).
2. `yawmi-admin owner-claim-code --user <that id>` stores the SHA-256 of a 10-character code,
   valid 30 minutes and bound to that user only; it expires any earlier unused code.
3. `POST /v1/auth/claim-owner` presents it with the same Supabase account. Any other caller is
   refused before the code is looked at. `claim_owner` then, in one transaction, locks the claim
   row, checks the owner row is unclaimed, refuses with `account_has_data` if the caller's
   account owns rows, else drops it (its devices are revoked and handed to the owner, since a
   device row is never deleted, its unused pairing codes expired) and links the owner row to
   the caller's `sub`. Any failure leaves everything, the code included, as it was.

The app keeps the store on `app.state.users`; routes read it through `get_users`.
"""

import hashlib
import hmac
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from typing import Annotated, Literal, Protocol
from uuid import UUID, uuid4

import asyncpg
from fastapi import Depends, Request

from yawmi.auth.deps import StaleAccount
from yawmi.auth.memory_store import InMemoryDeviceStore
from yawmi.db.tenant import OWNER_ID, Tenant, bind_tenant

UserStatus = Literal["active", "disabled"]
ClaimRefusal = Literal["bad_code", "code_used", "owner_claimed", "account_has_data"]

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
    "goal_edits",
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
)


@dataclass(frozen=True)
class User:
    id: UUID
    email: str | None
    is_owner: bool
    status: UserStatus


@dataclass(frozen=True)
class UserInfo:
    """What `yawmi-admin users` shows: no `auth_sub`."""

    id: UUID
    email: str | None
    is_owner: bool
    status: UserStatus
    created_at: datetime


class ClaimRefused(Exception):  # a refusal, not a bug: the route maps it to 403/409
    """The owner claim was refused; `reason` says why (the route maps it to 403 or 409)."""

    def __init__(self, reason: ClaimRefusal) -> None:
        super().__init__(reason)
        self.reason = reason


def hash_claim_code(code: str) -> str:
    """SHA-256 hex of a claim code: the only form stored. Total, like `hash_refresh`."""
    return hashlib.sha256(code.encode("utf-8", "surrogatepass")).hexdigest()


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

    async def owner_linked(self) -> bool:
        """Whether the owner row is already linked to a Supabase account."""
        ...

    async def add_owner_claim(self, code_hash: str, user_id: UUID, expires_at: datetime) -> bool:
        """Store a claim code (its hash) that only `user_id` may use, and expire every other
        unused code, in one transaction; `False` if that hash exists."""
        ...

    async def has_live_claim(self, user_id: UUID) -> bool:
        """Whether an unused, unexpired code is bound to `user_id`. It reads no code."""
        ...

    async def claim_owner(
        self, code_hash: str, sub: UUID, email: str | None, user_id: UUID
    ) -> None:
        """Link the owner row to `sub` with a code bound to `user_id` (the caller's own, empty,
        account, dropped in the same transaction); `ClaimRefused` (nothing changed) otherwise,
        `StaleAccount` when a concurrent change to the account made a write fail."""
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
ON CONFLICT (auth_sub) DO UPDATE SET email = COALESCE(EXCLUDED.email, yawmi.users.email)
RETURNING {_USER_COLUMNS}
"""

_GET = f"SELECT {_USER_COLUMNS} FROM yawmi.users WHERE id = $1"
_FIND_BY_SUB = f"SELECT {_USER_COLUMNS} FROM yawmi.users WHERE auth_sub = $1"
_LIST = f"SELECT {_USER_COLUMNS}, created_at FROM yawmi.users ORDER BY created_at, id"
_OWNER_LINKED = "SELECT auth_sub IS NOT NULL FROM yawmi.users WHERE id = $1"

# One live code at a time: a new one expires every unused one first.
_EXPIRE_UNUSED_CLAIMS = """
UPDATE yawmi.owner_claims
SET expires_at = now()
WHERE used_at IS NULL AND expires_at > now()
"""
_ADD_CLAIM = """
INSERT INTO yawmi.owner_claims (code_hash, user_id, expires_at)
VALUES ($1, $2, $3)
ON CONFLICT (code_hash) DO NOTHING
"""
_HAS_LIVE_CLAIM = """
SELECT EXISTS (
  SELECT 1 FROM yawmi.owner_claims
  WHERE user_id = $1 AND used_at IS NULL AND expires_at > now()
)
"""

_LOCK_CLAIM = """
SELECT code_hash, user_id, used_at IS NOT NULL AS used, expires_at <= now() AS expired
FROM yawmi.owner_claims
WHERE code_hash = $1
FOR UPDATE
"""

_LOCK_OWNER = "SELECT auth_sub FROM yawmi.users WHERE id = $1 AND is_owner FOR UPDATE"
_LOCK_CALLER = "SELECT id FROM yawmi.users WHERE id = $1 AND auth_sub = $2 FOR UPDATE"

# Run as the caller's tenant role, so row-level security counts the caller's rows only.
_HAS_DATA = "SELECT " + " OR ".join(f"EXISTS (SELECT 1 FROM yawmi.{t})" for t in OWNED_TABLES)

# A device row is never deleted (sync_cursor and the composite keys point at it): the empty
# account's devices are revoked and handed to the owner, its unused pairing codes expired and
# handed over, and its claim rows handed over, so its row can go.
_HAND_OVER_DEVICES = """
UPDATE yawmi.devices
SET revoked_at = COALESCE(revoked_at, now()), refresh_hash = NULL, user_id = $2
WHERE user_id = $1
"""
_HAND_OVER_CODES = """
UPDATE yawmi.pairing_codes
SET user_id = $2, expires_at = LEAST(expires_at, now())
WHERE user_id = $1
"""
_HAND_OVER_CLAIMS = "UPDATE yawmi.owner_claims SET user_id = $2 WHERE user_id = $1"
_DELETE_USER = "DELETE FROM yawmi.users WHERE id = $1 AND NOT is_owner"

_LINK_OWNER = """
UPDATE yawmi.users
SET auth_sub = $2, email = $3, claimed_at = now()
WHERE id = $1
"""
_USE_CLAIM = "UPDATE yawmi.owner_claims SET used_at = now() WHERE code_hash = $1"


def _user(row: asyncpg.Record) -> User:
    return User(id=row["id"], email=row["email"], is_owner=row["is_owner"], status=row["status"])


async def _has_data(conn: asyncpg.Connection, user_id: UUID) -> bool:
    """Whether `user_id` owns a row in any owned table. Runs in a savepoint switched to that
    user's tenant role, rolled back afterwards: the role and tenant are `SET LOCAL`, and rolling
    the savepoint back restores plain `yawmi_api` for the rest of the transaction."""
    savepoint = conn.transaction()
    await savepoint.start()
    try:
        await bind_tenant(conn, Tenant(user_id))
        return bool(await conn.fetchval(_HAS_DATA))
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

    async def owner_linked(self) -> bool:
        return bool(await self._pool.fetchval(_OWNER_LINKED, OWNER_ID))

    async def add_owner_claim(self, code_hash: str, user_id: UUID, expires_at: datetime) -> bool:
        async with self._pool.acquire() as conn, conn.transaction():
            await conn.execute(_EXPIRE_UNUSED_CLAIMS)
            tag = await conn.execute(_ADD_CLAIM, code_hash, user_id, expires_at)
        return tag.endswith(" 1")

    async def has_live_claim(self, user_id: UUID) -> bool:
        return bool(await self._pool.fetchval(_HAS_LIVE_CLAIM, user_id))

    async def claim_owner(
        self, code_hash: str, sub: UUID, email: str | None, user_id: UUID
    ) -> None:
        try:
            async with self._pool.acquire() as conn, conn.transaction():
                await self._claim(conn, code_hash, sub, email, user_id)
        except asyncpg.IntegrityConstraintViolationError:
            raise StaleAccount from None  # the DETAIL names a `sub` or a user id

    @staticmethod
    async def _claim(
        conn: asyncpg.Connection, code_hash: str, sub: UUID, email: str | None, user_id: UUID
    ) -> None:
        claim = await conn.fetchrow(_LOCK_CLAIM, code_hash)
        if claim is None or not hmac.compare_digest(claim["code_hash"], code_hash):
            raise ClaimRefused("bad_code")
        if claim["used"]:  # a used code's row is the owner's now: checked before the binding
            raise ClaimRefused("code_used")
        if claim["user_id"] != user_id:
            raise ClaimRefused("bad_code")  # bound to someone else: the same answer as wrong
        if claim["expired"]:
            raise ClaimRefused("bad_code")
        owner = await conn.fetchrow(_LOCK_OWNER, OWNER_ID)
        if owner is None or owner["auth_sub"] is not None:
            raise ClaimRefused("owner_claimed")
        if await conn.fetchrow(_LOCK_CALLER, user_id, sub) is None:
            raise ClaimRefused("bad_code")  # the account is not the caller's (any more)
        if await _has_data(conn, user_id):
            raise ClaimRefused("account_has_data")
        await conn.execute(_HAND_OVER_DEVICES, user_id, OWNER_ID)
        await conn.execute(_HAND_OVER_CODES, user_id, OWNER_ID)
        await conn.execute(_HAND_OVER_CLAIMS, user_id, OWNER_ID)
        await conn.execute(_DELETE_USER, user_id)
        await conn.execute(_LINK_OWNER, OWNER_ID, sub, email)
        await conn.execute(_USE_CLAIM, code_hash)


# ---------------------------------------------------------------------------
# In memory (tests)
# ---------------------------------------------------------------------------


def _utc_now() -> datetime:
    return datetime.now(UTC)


@dataclass
class _Claim:
    user_id: UUID
    expires_at: datetime
    used: bool = False


class InMemoryUsersStore:
    """Same semantics as the Postgres store, the owner row included. `devices` (when given) is
    revoked and handed over like the device rows are; `has_data` says whether a user owns rows
    (the in-memory data stores are per user and know nothing of each other)."""

    def __init__(
        self,
        *,
        devices: InMemoryDeviceStore | None = None,
        has_data: Callable[[UUID], bool] | None = None,
        clock: Callable[[], datetime] = _utc_now,
    ) -> None:
        self.devices = devices
        self.has_data = has_data or (lambda _user_id: False)
        self.clock = clock
        self.fail_before_commit = False  # tests: the last step of a claim fails
        now = clock()
        self._users: dict[UUID, User] = {
            OWNER_ID: User(id=OWNER_ID, email=None, is_owner=True, status="active")
        }
        self._created: dict[UUID, datetime] = {OWNER_ID: now}
        self._subs: dict[UUID, UUID] = {}  # auth_sub -> user id
        self._claims: dict[str, _Claim] = {}

    async def ensure(self, sub: UUID, email: str | None) -> User:
        user_id = self._subs.get(sub)
        if user_id is None:
            user = User(id=uuid4(), email=email, is_owner=False, status="active")
            self._users[user.id] = user
            self._created[user.id] = self.clock()
            self._subs[sub] = user.id
            return user
        user = self._users[user_id]
        if email is not None:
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

    async def owner_linked(self) -> bool:
        return OWNER_ID in self._subs.values()

    async def add_owner_claim(self, code_hash: str, user_id: UUID, expires_at: datetime) -> bool:
        if code_hash in self._claims:
            return False
        now = self.clock()
        for claim in self._claims.values():
            if not claim.used and claim.expires_at > now:
                claim.expires_at = now
        self._claims[code_hash] = _Claim(user_id=user_id, expires_at=expires_at)
        return True

    async def has_live_claim(self, user_id: UUID) -> bool:
        now = self.clock()
        return any(
            c.user_id == user_id and not c.used and c.expires_at > now
            for c in self._claims.values()
        )

    async def claim_owner(
        self, code_hash: str, sub: UUID, email: str | None, user_id: UUID
    ) -> None:
        match = next((h for h in self._claims if hmac.compare_digest(h, code_hash)), None)
        if match is None:
            raise ClaimRefused("bad_code")
        claim = self._claims[match]
        if claim.used:
            raise ClaimRefused("code_used")
        if claim.user_id != user_id:
            raise ClaimRefused("bad_code")
        if claim.expires_at <= self.clock():
            raise ClaimRefused("bad_code")
        if OWNER_ID in self._subs.values():
            raise ClaimRefused("owner_claimed")
        if self._subs.get(sub) != user_id:
            raise ClaimRefused("bad_code")
        if self.has_data(user_id):
            raise ClaimRefused("account_has_data")
        if self.fail_before_commit:
            raise RuntimeError("simulated failure")  # nothing above has changed anything
        if self.devices is not None:
            self.devices.hand_over_devices(user_id, OWNER_ID)
        for other in self._claims.values():
            if other.user_id == user_id:
                other.user_id = OWNER_ID
        del self._users[user_id]
        self._subs[sub] = OWNER_ID
        self._users[OWNER_ID] = replace(self._users[OWNER_ID], email=email)
        claim.used = True

    # --- tests only ---------------------------------------------------------------------------

    def set_status(self, user_id: UUID, status: UserStatus) -> None:
        self._users[user_id] = replace(self._users[user_id], status=status)

    def count(self) -> int:
        return len(self._users)

    def auth_sub_of(self, user_id: UUID) -> UUID | None:
        return next((s for s, u in self._subs.items() if u == user_id), None)

    def claim_used(self, code_hash: str) -> bool:
        return self._claims[code_hash].used

    def owner_claims(self) -> dict[str, tuple[UUID, datetime]]:
        return {h: (c.user_id, c.expires_at) for h, c in self._claims.items()}
