"""In-memory `DeviceStore`: for tests and local experiments, never for production."""

import hmac
from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from yawmi.auth.deps import Device, DeviceInfo, HeldSession, PairingCode, log_grace_replay
from yawmi.auth.tokens import REFRESH_REUSE_GRACE
from yawmi.db.tenant import OWNER_ID


def _utc_now() -> datetime:
    return datetime.now(UTC)


class InMemoryDeviceStore:
    """Single-process store with the same semantics as the SQL one.

    `clock` is public so tests can move time without patching globals.
    """

    def __init__(
        self,
        clock: Callable[[], datetime] = _utc_now,
        on_revoke: Callable[[UUID], None] | None = None,
    ) -> None:
        self.clock = clock
        # stands in for the Postgres store's second statement (deleting push subscriptions)
        self.on_revoke = on_revoke
        # the users the owner-scoped revoke accepts (`users.is_owner` in Postgres)
        self.owner_ids: set[UUID] = {OWNER_ID}
        self._codes: dict[str, tuple[PairingCode, bool]] = {}  # code -> (row, used)
        self._devices: dict[UUID, Device] = {}
        self._rotated_at: dict[UUID, datetime] = {}  # the column `refresh_rotated_at`
        self._prev_hash: dict[UUID, str] = {}  # the column `prev_refresh_hash` (0026)

    async def add_pairing_code(
        self, code: str, kind: str, expires_at: datetime, user_id: UUID = OWNER_ID
    ) -> bool:
        if code in self._codes:
            return False
        row = PairingCode(code=code, kind=kind, expires_at=expires_at, user_id=user_id)
        self._codes[code] = (row, False)
        return True

    async def consume_pairing_code(self, code: str) -> PairingCode | None:
        entry = self._codes.get(code)
        if entry is None:
            return None
        row, used = entry
        if used or row.expires_at <= self.clock():
            return None
        self._codes[code] = (row, True)
        return row

    async def create_device(
        self,
        name: str,
        kind: str,
        refresh_hash: str,
        user_id: UUID,
        *,
        replacing: HeldSession | None = None,
    ) -> UUID:
        replaced = self._held_device(replacing)
        device_id = self._insert(name, kind, refresh_hash, user_id)
        if replaced is not None:
            await self.revoke(replaced)
        return device_id

    def _held_device(self, held: HeldSession | None) -> UUID | None:
        """The live, non-service device whose current refresh hash `held` carries, as
        `rotate_refresh` would accept it; `None` for anything else."""
        if held is None:
            return None
        device = self._devices.get(held.device_id)
        if device is None or device.kind == "service" or device.revoked_at is not None:
            return None
        if device.refresh_hash is None:
            return None
        if not hmac.compare_digest(device.refresh_hash, held.refresh_hash):
            return None
        rotated_at = self._rotated_at.get(device.id)
        if rotated_at is None or rotated_at <= self.clock() - held.max_age:
            return None
        return device.id

    def _insert(self, name: str, kind: str, refresh_hash: str, user_id: UUID) -> UUID:
        device_id = uuid4()
        self._devices[device_id] = Device(
            id=device_id,
            name=name,
            kind=kind,
            refresh_hash=refresh_hash,
            paired_at=self.clock(),
            revoked_at=None,
            user_id=user_id,
        )
        self._rotated_at[device_id] = self.clock()
        return device_id

    def add_device(
        self, device_id: UUID, kind: str, name: str = "test device", user_id: UUID = OWNER_ID
    ) -> None:
        """Register a device under a chosen id: a test's service token, the parity check's reader."""
        self._devices[device_id] = Device(
            id=device_id,
            name=name,
            kind=kind,
            refresh_hash=None,
            paired_at=self.clock(),
            revoked_at=None,
            user_id=user_id,
        )
        self._rotated_at[device_id] = self.clock()

    async def get_device(self, device_id: UUID) -> Device | None:
        return self._devices.get(device_id)

    async def rotate_refresh(
        self, device_id: UUID, old_hash: str, new_hash: str, *, max_age: timedelta
    ) -> bool:
        device = self._devices.get(device_id)
        if device is None or device.revoked_at is not None or device.refresh_hash is None:
            return False
        now = self.clock()
        rotated_at = self._rotated_at.get(device_id)
        if not hmac.compare_digest(device.refresh_hash, old_hash):
            previous = self._prev_hash.get(device_id)
            reused = previous is not None and hmac.compare_digest(previous, old_hash)
            if reused and device.kind != "service" and rotated_at is not None:
                if rotated_at > now - REFRESH_REUSE_GRACE:
                    if hmac.compare_digest(device.refresh_hash, new_hash):
                        # the token the last rotation replaced, once inside the grace, and the
                        # current hash is the successor it issued: hand it out again and close the
                        # grace (`_ACCEPT_REPLAY`, D-186)
                        self._rotated_at[device_id] = rotated_at - REFRESH_REUSE_GRACE
                        log_grace_replay(device_id, rotated_at, now)
                        return True
                else:
                    # past the grace, or a second time: reuse, so revoke the device
                    # (`_REVOKE_REUSED`, C-27)
                    await self.revoke(device_id)
            return False  # any other wrong token changes nothing
        if rotated_at is None or rotated_at <= now - max_age:
            return False
        self._devices[device_id] = replace(device, refresh_hash=new_hash)
        self._prev_hash[device_id] = device.refresh_hash
        self._rotated_at[device_id] = now
        return True

    async def revoke(self, device_id: UUID, *, by_owner: UUID | None = None) -> bool:
        if by_owner is not None and by_owner not in self.owner_ids:
            return False
        device = self._devices.get(device_id)
        if device is None or (by_owner is not None and device.user_id != by_owner):
            return False
        self._devices[device_id] = replace(
            device,
            refresh_hash=None,
            revoked_at=device.revoked_at or self.clock(),
        )
        self._prev_hash.pop(device_id, None)
        if self.on_revoke is not None:
            self.on_revoke(device_id)
        return True

    async def list_devices(self) -> list[DeviceInfo]:
        return [
            DeviceInfo(
                id=d.id,
                name=d.name,
                kind=d.kind,
                paired_at=d.paired_at,
                revoked_at=d.revoked_at,
                user_id=d.user_id,
            )
            for d in self._devices.values()
        ]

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
        # no `await` before the last revocation: atomic under asyncio, like the SQL transaction
        replaced = self._held_device(replacing)
        live = [
            d
            for d in self._devices.values()
            if d.user_id == user_id and d.revoked_at is None and d.id != replaced
        ]
        victim = None
        if len(live) >= max_active:
            webs = sorted((d for d in live if d.kind == "web"), key=lambda d: d.paired_at)
            if kind != "web" or not webs:
                return None  # refused: the replaced device stays as it was
            victim = webs[0]  # sorted() is stable: equal times keep their pairing order
        device_id = self._insert(name, kind, refresh_hash, user_id)
        if victim is not None:
            await self.revoke(victim.id)
        if replaced is not None:
            await self.revoke(replaced)
        return device_id

    def move_device(self, device_id: UUID, user_id: UUID) -> None:
        """Tests only: hand a device to another user, as no route ever does."""
        self._devices[device_id] = replace(self._devices[device_id], user_id=user_id)

    def counts_for(self, user_id: UUID) -> tuple[int, int, int]:
        """(devices, live devices, unused pairing codes) of `user_id`: what a hand-over would move,
        counted as the Postgres store counts it."""
        devices = [d for d in self._devices.values() if d.user_id == user_id]
        active = sum(1 for d in devices if d.revoked_at is None)
        codes = sum(1 for row, used in self._codes.values() if row.user_id == user_id and not used)
        return len(devices), active, codes

    def hand_over_devices(self, from_user: UUID, to_user: UUID) -> None:
        """Revoke every device of `from_user` and move it to `to_user`, and expire and move its
        unused pairing codes, as the owner link does (`AsyncpgUsersStore.link_user`) before it
        deletes an empty account."""
        now = self.clock()
        for device_id, device in list(self._devices.items()):
            if device.user_id == from_user:
                self._devices[device_id] = replace(
                    device, refresh_hash=None, revoked_at=device.revoked_at or now, user_id=to_user
                )
        for code, (row, used) in list(self._codes.items()):
            if row.user_id == from_user:
                moved = replace(row, user_id=to_user, expires_at=min(row.expires_at, now))
                self._codes[code] = (moved, used)

    def delete_for_user(self, user_id: UUID) -> int:
        """Account deletion: remove every device and pairing code of `user_id` (a device row is
        deleted here and nowhere else); the count of rows removed."""
        gone_devices = [d for d, row in self._devices.items() if row.user_id == user_id]
        gone_codes = [c for c, (row, _) in self._codes.items() if row.user_id == user_id]
        for device_id in gone_devices:
            del self._devices[device_id]
            self._rotated_at.pop(device_id, None)
        for code in gone_codes:
            del self._codes[code]
        return len(gone_devices) + len(gone_codes)

    async def expire_pairing_codes(self) -> int:
        now = self.clock()
        expired = 0
        for code, (row, used) in list(self._codes.items()):
            if not used and row.expires_at > now:
                self._codes[code] = (replace(row, expires_at=now), False)
                expired += 1
        return expired
