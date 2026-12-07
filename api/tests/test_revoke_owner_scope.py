"""W3 (W2 isolation review): `AsyncpgDeviceStore.revoke(..., by_owner=...)` on Postgres.

The route refuses a service token whose user is not the owner (`test_auth.py`); this is the second
line: the UPDATE itself checks `users.is_owner` in the same statement, so a caller that skips the
route still revokes nothing for a non-owner, and the target device stays active. The push
subscriptions of the device go only with a revocation that happened: a refused call (a stranger's)
leaves them where they are, and the owner's call removes them.
"""

from uuid import uuid4

from api_harness import open_pool
from asyncpg import Pool

from yawmi.auth.pg_store import AsyncpgDeviceStore
from yawmi.auth.users import AsyncpgUsersStore
from yawmi.db.pool import get_pool
from yawmi.db.tenant import OWNER_ID

PREFIX = "w3-revoke-scope-"
ENDPOINT = "https://push.example/w3-revoke-scope"


async def subscriptions(fixtures: Pool) -> int:
    return int(
        await fixtures.fetchval(
            "SELECT count(*) FROM yawmi.push_subscriptions WHERE endpoint = $1", ENDPOINT
        )
    )


async def test_the_revoke_statement_is_scoped_to_the_owner_on_postgres() -> None:
    async with open_pool() as fixtures:
        devices = AsyncpgDeviceStore(get_pool())
        users = AsyncpgUsersStore(get_pool())
        stranger = await users.ensure(uuid4(), "w3-revoke-scope@example.test")
        try:
            target = await devices.create_device(PREFIX + "target", "web", "a" * 64, OWNER_ID)
            await fixtures.execute(
                "INSERT INTO yawmi.push_subscriptions (user_id, endpoint, device_id, p256dh, auth)"
                " VALUES ($1, $2, $3, 'k', 'a')",
                OWNER_ID,
                ENDPOINT,
                target,
            )

            # a user who is not the owner: nothing is revoked, and the answer is "not found"
            assert await devices.revoke(target, by_owner=stranger.id) is False
            row = await fixtures.fetchrow(
                "SELECT revoked_at, refresh_hash FROM yawmi.devices WHERE id = $1", target
            )
            assert row is not None
            assert row["revoked_at"] is None and row["refresh_hash"] == "a" * 64
            # ... and the refused call did not touch the device's push subscription either
            assert await subscriptions(fixtures) == 1

            # the owner: the device is revoked and its hash dropped
            assert await devices.revoke(target, by_owner=OWNER_ID) is True
            row = await fixtures.fetchrow(
                "SELECT revoked_at, refresh_hash FROM yawmi.devices WHERE id = $1", target
            )
            assert row is not None
            assert row["revoked_at"] is not None and row["refresh_hash"] is None
            assert await subscriptions(fixtures) == 0  # a revocation that happened drops them

            # an unknown device is not found for the owner either
            assert await devices.revoke(uuid4(), by_owner=OWNER_ID) is False
        finally:
            await fixtures.execute(
                "DELETE FROM yawmi.push_subscriptions WHERE endpoint = $1", ENDPOINT
            )
            await fixtures.execute("DELETE FROM yawmi.devices WHERE name LIKE $1", PREFIX + "%")
            await fixtures.execute("DELETE FROM yawmi.users WHERE id = $1", stranger.id)


async def test_the_owner_cannot_revoke_another_users_device_on_postgres() -> None:
    """SEC-10: `by_owner` is the caller, and the statement requires the device to be the caller's
    own. The owner aiming at user B's device revokes nothing, answers "not found" like an unknown
    id, and leaves B's refresh hash and B's push subscription where they are."""
    async with open_pool() as fixtures:
        devices = AsyncpgDeviceStore(get_pool())
        users = AsyncpgUsersStore(get_pool())
        other = await users.ensure(uuid4(), "sec10-revoke-scope@example.test")
        endpoint = ENDPOINT + "-sec10"
        try:
            theirs = await devices.create_device(PREFIX + "theirs", "web", "b" * 64, other.id)
            await fixtures.execute(
                "INSERT INTO yawmi.push_subscriptions (user_id, endpoint, device_id, p256dh, auth)"
                " VALUES ($1, $2, $3, 'k', 'a')",
                other.id,
                endpoint,
                theirs,
            )

            assert await devices.revoke(theirs, by_owner=OWNER_ID) is False
            row = await fixtures.fetchrow(
                "SELECT revoked_at, refresh_hash FROM yawmi.devices WHERE id = $1", theirs
            )
            assert row is not None
            assert row["revoked_at"] is None and row["refresh_hash"] == "b" * 64
            assert (
                await fixtures.fetchval(
                    "SELECT count(*) FROM yawmi.push_subscriptions WHERE endpoint = $1", endpoint
                )
                == 1
            )

            # the operator CLI path (no `by_owner`) still reaches any user's device
            assert await devices.revoke(theirs) is True
            assert (
                await fixtures.fetchval(
                    "SELECT count(*) FROM yawmi.push_subscriptions WHERE endpoint = $1", endpoint
                )
                == 0
            )
        finally:
            await fixtures.execute(
                "DELETE FROM yawmi.push_subscriptions WHERE endpoint = $1", endpoint
            )
            await fixtures.execute("DELETE FROM yawmi.devices WHERE name LIKE $1", PREFIX + "%")
            await fixtures.execute("DELETE FROM yawmi.users WHERE id = $1", other.id)
