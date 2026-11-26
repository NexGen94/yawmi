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
JWKS_MIN_REFETCH_SECONDS = 30.0

JwksFetcher = Callable[[], Awaitable[dict[str, Any]]]


@dataclass(frozen=True)
class Identity:
    """Who a verified Supabase token belongs to.

    `sub` is the only identifier: users are never looked up or linked by email (Supabase does
    any account linking). `email` is display data only. Nothing is read from `user_metadata`,
    which the end user can write.
    """

    sub: UUID
    email: str | None


class JwksCache:
    """The project's signing keys by `kid`, cached for 10 minutes.

    An unknown `kid` forces one refetch (the project may have rotated its key), at most once
    every `JWKS_MIN_REFETCH_SECONDS`; inside that window it is refused without fetching. A failed
    refresh keeps serving the keys already held (stale) and is retried after the same cooldown.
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
        self._failed_at: float | None = None
        self._forced_at: float | None = None

    def _cooled(self, since: float | None, now: float) -> bool:
        return since is None or now - since >= JWKS_MIN_REFETCH_SECONDS

    async def key_for(self, kid: str) -> jwt.PyJWK:
        now = self._clock()
        fresh = self._fetched_at is not None and now - self._fetched_at < self._ttl
        fetched = False
        if not fresh and self._cooled(self._failed_at, now):
            await self._refresh(now)
            fetched = True
        key = self._keys.get(kid)
        if key is None and not fetched and self._cooled(self._forced_at, now):
            self._forced_at = now
            await self._refresh(now)
            key = self._keys.get(kid)
        if key is None:
            raise AuthError("unknown signing key")
        return key

    async def _refresh(self, now: float) -> None:
        try:
            document = await self._fetcher()
            keys: dict[str, jwt.PyJWK] = {}
            for entry in document.get("keys", []):
                kid = entry.get("kid")
                if isinstance(kid, str) and entry.get("alg", "") in ("", *ALLOWED_ALGORITHMS):
                    keys[kid] = jwt.PyJWK(entry)
        except Exception as exc:  # a network or parse failure is a failed verification
            self._failed_at = now
            if not self._keys:
                raise AuthError("signing keys unavailable") from exc
            return  # keep serving the cached keys until a retry succeeds
        self._keys = keys
        self._fetched_at = now
        self._failed_at = None


async def verify_supabase_token(token: str, jwks: JwksCache, settings: Settings) -> Identity:
    """Check signature, `exp`, `aud` and `iss`, and that `sub` is a UUID; `AuthError` otherwise."""
    if not settings.supabase_url:
        raise AuthError("supabase is not configured")
    try:
        header = jwt.get_unverified_header(token)
        alg = header.get("alg")
        kid = header.get("kid")
        if alg not in ALLOWED_ALGORITHMS:  # refused before any key lookup
            raise AuthError("algorithm not allowed")
        if not isinstance(kid, str):
            raise AuthError("missing key id")
        key = await jwks.key_for(kid)
        # the key decides the algorithm: a header naming the other family is refused
        key_alg = key.algorithm_name
        if key_alg not in ALLOWED_ALGORITHMS or key_alg != alg:
            raise AuthError("algorithm does not match key")
        payload = jwt.decode(
            token,
            key.key,
            algorithms=[key_alg],
            audience=settings.supabase_audience,
            issuer=f"{settings.supabase_url}/auth/v1",
            options={"require": ["exp", "sub", "aud", "iss"]},
        )
        email = payload.get("email")
        return Identity(sub=UUID(payload["sub"]), email=email if isinstance(email, str) else None)
    except AuthError:
        raise
    except (jwt.PyJWTError, ValueError, TypeError, KeyError, AttributeError) as exc:
        raise AuthError("invalid supabase token") from exc
