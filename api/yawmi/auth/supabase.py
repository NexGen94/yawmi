"""Supabase Auth access tokens: verified against the project's JWKS (ES256 or RS256 only).

The JWKS document is fetched through an injected async callable, so this module does no I/O of
its own and tests need no network. It is not wired into any route yet.
"""

import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any
from uuid import UUID

import jwt

from yawmi.auth.tokens import AuthError
from yawmi.settings import Settings

ALLOWED_ALGORITHMS = ("ES256", "RS256")  # never `none`, never HS256 (shared-secret confusion)
JWKS_TTL_SECONDS = 600.0

JwksFetcher = Callable[[], Awaitable[dict[str, Any]]]


@dataclass(frozen=True)
class Identity:
    sub: UUID
    email: str | None
    email_verified: bool


class JwksCache:
    """The project's signing keys by `kid`, cached for 10 minutes.

    An unknown `kid` triggers at most one refetch (the project may have rotated its key) before
    `AuthError` is raised.
    """

    def __init__(
        self,
        fetcher: JwksFetcher,
        *,
        ttl: float = JWKS_TTL_SECONDS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._fetcher = fetcher
        self._ttl = ttl
        self._clock = clock
        self._keys: dict[str, jwt.PyJWK] = {}
        self._fetched_at: float | None = None

    async def key_for(self, kid: str) -> jwt.PyJWK:
        fresh = self._fetched_at is not None and self._clock() - self._fetched_at < self._ttl
        refetched = False
        if not fresh:
            await self._refresh()
            refetched = True
        key = self._keys.get(kid)
        if key is None and not refetched:
            await self._refresh()
            key = self._keys.get(kid)
        if key is None:
            raise AuthError("unknown signing key")
        return key

    async def _refresh(self) -> None:
        try:
            document = await self._fetcher()
            keys: dict[str, jwt.PyJWK] = {}
            for entry in document.get("keys", []):
                kid = entry.get("kid")
                if isinstance(kid, str) and entry.get("alg", "") in ("", *ALLOWED_ALGORITHMS):
                    keys[kid] = jwt.PyJWK(entry)
        except Exception as exc:  # a network or parse failure is a failed verification
            raise AuthError("signing keys unavailable") from exc
        self._keys = keys
        self._fetched_at = self._clock()


async def verify_supabase_token(token: str, jwks: JwksCache, settings: Settings) -> Identity:
    """Check signature, `exp`, `aud` and `iss`, and that `sub` is a UUID; `AuthError` otherwise."""
    try:
        header = jwt.get_unverified_header(token)
        alg = header.get("alg")
        kid = header.get("kid")
        if alg not in ALLOWED_ALGORITHMS:  # refused before any key lookup
            raise AuthError("algorithm not allowed")
        if not isinstance(kid, str):
            raise AuthError("missing key id")
        key = await jwks.key_for(kid)
        payload = jwt.decode(
            token,
            key.key,
            algorithms=[alg],
            audience=settings.supabase_audience,
            issuer=f"{settings.supabase_url}/auth/v1",
            options={"require": ["exp", "sub", "aud", "iss"]},
        )
        email = payload.get("email")
        metadata = payload.get("user_metadata")
        verified = isinstance(metadata, dict) and metadata.get("email_verified") is True
        return Identity(
            sub=UUID(payload["sub"]),
            email=email if isinstance(email, str) else None,
            email_verified=verified,
        )
    except AuthError:
        raise
    except (jwt.PyJWTError, ValueError, TypeError, KeyError, AttributeError) as exc:
        raise AuthError("invalid supabase token") from exc
