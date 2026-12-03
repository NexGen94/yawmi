"""Account deletion as one sequence, shared by the route and `yawmi-admin finish-deletions` (W15).

The order, each step safe to run again:

1. the tombstone (`UsersStore.begin_deletion`, its own committed write);
2. the data (`UsersStore.delete_data`: every owned table, then push endpoints, sync cursors,
   devices and pairing codes, in one transaction bound to the tenant);
3. the Supabase identity (`IdentityAdmin.delete_user`, outside any database connection);
4. the `users` row (`UsersStore.finish_deletion`), only once step 3 is `done`.

A failure leaves the tombstone: the account cannot sign in or sign up again, and the operator's
`finish-deletions` runs the same steps again until nothing is left. Errors are logged by class name
only (their text can carry a `sub`, an email or a connection detail).
"""

import logging
from dataclasses import dataclass
from typing import Literal

from yawmi.auth.identity_admin import IdentityAdmin
from yawmi.auth.users import Tombstone, UsersStore

DeletionOutcome = Literal["done", "pending_identity", "pending_data"]

log = logging.getLogger("yawmi.auth")


async def complete_deletion(
    users: UsersStore, identity: IdentityAdmin, tombstone: Tombstone
) -> DeletionOutcome:
    """Steps 2 to 4 for one tombstone."""
    try:
        await users.delete_data(tombstone.user_id)
    except Exception as exc:  # noqa: BLE001  # class name only: the text may carry details
        log.error("account deletion: the data step failed (%s)", type(exc).__name__)
        return "pending_data"
    if tombstone.sub is not None and await identity.delete_user(tombstone.sub) != "done":
        return "pending_identity"
    await users.finish_deletion(tombstone.user_id)
    return "done"


@dataclass(frozen=True)
class FinishReport:
    """What a `finish-deletions` run found and did: counts only, never an email or a `sub`."""

    tombstones: int = 0
    rows: int = 0  # rows removed by the data step (or, in a dry run, that it would remove)
    done: int = 0
    pending_identity: int = 0
    pending_data: int = 0
    dry_run: bool = False


async def finish_deletions(
    users: UsersStore, identity: IdentityAdmin, *, dry_run: bool = False
) -> FinishReport:
    """Run steps 2 to 4 for every tombstone. A second run finds none and changes nothing. With
    `dry_run` the data step is rolled back and no external service is called."""
    tombstones = await users.list_tombstones()
    rows = done = pending_identity = pending_data = 0
    for tombstone in tombstones:
        if dry_run:
            try:
                rows += await users.delete_data(tombstone.user_id, dry_run=True)
            except Exception as exc:  # noqa: BLE001  # class name only
                log.error("account deletion: the dry run failed (%s)", type(exc).__name__)
                pending_data += 1
            continue
        try:
            rows += await users.delete_data(tombstone.user_id)
        except Exception as exc:  # noqa: BLE001  # class name only
            log.error("account deletion: the data step failed (%s)", type(exc).__name__)
            pending_data += 1
            continue
        if tombstone.sub is not None and await identity.delete_user(tombstone.sub) != "done":
            pending_identity += 1
            continue
        await users.finish_deletion(tombstone.user_id)
        done += 1
    return FinishReport(
        tombstones=len(tombstones),
        rows=rows,
        done=done,
        pending_identity=pending_identity,
        pending_data=pending_data,
        dry_run=dry_run,
    )
