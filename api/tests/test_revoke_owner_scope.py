"""W3 (W2 isolation review): `AsyncpgDeviceStore.revoke(..., by_owner=...)` on Postgres.

The route refuses a service token whose user is not the owner (`test_auth.py`); this is the second
line: the UPDATE itself checks `users.is_owner` in the same statement, so a caller that skips the
route still revokes nothing for a non-owner, and the target device stays active.
"""

from uuid import uuid4

from api_harness import open_pool

from yawmi.auth.pg_store import AsyncpgDeviceStore
from yawmi.auth.users import AsyncpgUsersStore
from yawmi.db.pool import get_pool
from yawmi.db.tenant import OWNER_ID

PREFIX = "w3-revoke-scope-"


async def test_the_revoke_statement_is_scoped_to_the_owner_on_postgres() -> None:
    async with open_pool() as fixtures:
        devices = AsyncpgDeviceStore(get_pool())
        users = AsyncpgUsersStore(get_pool())
        stranger = await users.ensure(uuid4(), "w3-revoke-scope@example.test")
        try:
            target = await devices.create_device(PREFIX + "target", "web", "a" * 64, OWNER_ID)

            # a user who is not the owner: nothing is revoked, and the answer is "not found"
            assert await devices.revoke(target, by_owner=stranger.id) is False
            row = await fixtures.fetchrow(
                "SELECT revoked_at, refresh_hash FROM yawmi.devices WHERE id = $1", target
            )
            assert row is not None
            assert row["revoked_at"] is None and row["refresh_hash"] == "a" * 64

            # the owner: the device is revoked and its hash dropped
            assert await devices.revoke(target, by_owner=OWNER_ID) is True
            row = await fixtures.fetchrow(
                "SELECT revoked_at, refresh_hash FROM yawmi.devices WHERE id = $1", target
            )
            assert row is not None
            assert row["revoked_at"] is not None and row["refresh_hash"] is None

            # an unknown device is not found for the owner either
            assert await devices.revoke(uuid4(), by_owner=OWNER_ID) is False
        finally:
            await fixtures.execute("DELETE FROM yawmi.devices WHERE name LIKE $1", PREFIX + "%")
            await fixtures.execute("DELETE FROM yawmi.users WHERE id = $1", stranger.id)
