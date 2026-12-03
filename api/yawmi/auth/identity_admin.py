"""Deleting a Supabase identity (W15, S1 step 3): `DELETE {supabase_url}/auth/v1/admin/users/{sub}`.

The call carries the service key (`YAWMI_SUPABASE_SERVICE_KEY`, a `SecretStr`: read only here, to
build the request, and never logged). The answer is told in two words:

* `done`: 200 or any 2xx, or 404 (the identity is gone already);
* `pending`: anything else (a 4xx other than 404, a 5xx), a timeout, a network error, and no call at
  all when there is no key or no project URL. The tombstone stays and `yawmi-admin finish-deletions`
  tries again.

`httpx` logs every request URL at INFO on the `httpx` logger, and the URL carries the `sub`: a filter
on that logger drops the lines about the admin API, whatever level a process or a test sets (the
other lines of the library are left alone). An error is logged by its class name only: its text
carries the URL.
"""

import logging
from typing import Literal, Protocol
from uuid import UUID

import httpx

from yawmi.settings import Settings

IdentityResult = Literal["done", "pending"]

TIMEOUT_SECONDS = 10.0
log = logging.getLogger("yawmi.auth")


class IdentityAdmin(Protocol):
    async def delete_user(self, sub: UUID) -> IdentityResult:
        """Remove the Supabase identity `sub`; `done` only when it is gone."""
        ...


class _NoAdminUrl(logging.Filter):
    """Drops the HTTP client's lines about the admin API: they carry the request URL, so the `sub`."""

    def filter(self, record: logging.LogRecord) -> bool:
        return "/auth/v1/admin/" not in record.getMessage()


for _name in ("httpx", "httpcore"):
    logging.getLogger(_name).addFilter(_NoAdminUrl())


class SupabaseAdmin:
    """The Supabase admin API of one project. `client` is for tests only."""

    def __init__(self, settings: Settings, *, client: httpx.AsyncClient | None = None) -> None:
        self._base = settings.supabase_url
        key = settings.supabase_service_key
        self._key = key.get_secret_value() if key is not None else None
        self._client = client

    @property
    def configured(self) -> bool:
        return bool(self._base and self._key)

    async def delete_user(self, sub: UUID) -> IdentityResult:
        if not self.configured:
            return "pending"  # waits for the owner to put the key in the server environment
        url = f"{self._base}/auth/v1/admin/users/{sub}"
        headers = {"apikey": self._key or "", "Authorization": f"Bearer {self._key}"}
        try:
            if self._client is not None:
                response = await self._client.delete(url, headers=headers)
            else:
                async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS) as client:
                    response = await client.delete(url, headers=headers)
        except httpx.HTTPError as exc:
            log.warning("identity deletion: no answer (%s)", type(exc).__name__)
            return "pending"
        if response.is_success or response.status_code == 404:
            return "done"
        log.warning("identity deletion: refused with status %s", response.status_code)
        return "pending"
