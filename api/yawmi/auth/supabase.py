"""Supabase Auth access tokens: verified against the project's JWKS (ES256 or RS256 only).

The JWKS document is fetched through an injected async callable (`http_jwks_fetcher` in
production), so tests need no network. `POST /v1/auth/session` and `POST /v1/auth/claim-owner`
(`yawmi.routes.account`) verify their Bearer token here.
"""

import asyncio
import base64
import binascii
import json
import logging
import re
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any
from uuid import UUID

import httpx
import jwt

from yawmi.auth.tokens import AuthError
from yawmi.settings import Settings

ALLOWED_ALGORITHMS = ("ES256", "RS256")  # never `none`, never HS256 (shared-secret confusion)
JWKS_TTL_SECONDS = 600.0
JWKS_MIN_REFETCH_SECONDS = 30.0
JWKS_MAX_STALE_SECONDS = 86400.0
JWKS_FETCH_TIMEOUT_SECONDS = 5.0
JWT_LEEWAY_SECONDS = 30
MAX_HEADER_SEGMENT_LENGTH = 4096  # encoded characters; a real Supabase header is ~100

_BASE64URL = re.compile(r"[A-Za-z0-9_-]+")  # unpadded, as RFC 7515 requires

JwksFetcher = Callable[[], Awaitable[dict[str, Any]]]

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Identity:
    """Who a verified Supabase token belongs to.

    `sub` is the only identifier: users are never looked up or linked by email (Supabase does
    any account linking). `email` is display data only. Nothing is read from `user_metadata`,
    which the end user can write.
    """

    sub: UUID
    email: str | None


def _header_of(token: str) -> dict[str, Any]:
    """The JOSE header of a compact JWS, used only to choose the verification key.

    Reads the first segment and nothing else: the payload stays untouched until `jwt.decode`
    has checked the signature. Anything but three segments, a base64url header of at most
    `MAX_HEADER_SEGMENT_LENGTH` characters and a JSON object inside it is an `AuthError`.
    """
    segments = token.split(".")
    if len(segments) != 3:
        raise AuthError("malformed token")
    encoded = segments[0]
    if (
        len(encoded) > MAX_HEADER_SEGMENT_LENGTH
        or len(encoded) % 4 == 1  # no base64 encoding has this length
        or not _BASE64URL.fullmatch(encoded)
    ):
        raise AuthError("malformed token")
    try:
        header = json.loads(base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4)))
    except (binascii.Error, UnicodeDecodeError, ValueError) as exc:
        raise AuthError("malformed token") from exc
    if not isinstance(header, dict):
        raise AuthError("malformed token")
    return header


def _usable_keys(document: object) -> dict[str, jwt.PyJWK]:
    """The signing keys of a JWKS document; an entry that cannot be used is skipped, not fatal."""
    entries = document.get("keys") if isinstance(document, dict) else None
    keys: dict[str, jwt.PyJWK] = {}
    for entry in entries if isinstance(entries, list) else []:
        if not isinstance(entry, dict):
            continue
        kid = entry.get("kid")
        if not isinstance(kid, str) or entry.get("use", "sig") != "sig":
            continue
        try:
            key = jwt.PyJWK(entry)
        except (jwt.PyJWTError, ValueError, TypeError, KeyError) as exc:
            # unknown kty or curve, alg/kty mismatch, bad encoding: skip this entry only
            logger.debug("skipping JWKS entry (%s)", type(exc).__name__)
            continue
        if key.algorithm_name in ALLOWED_ALGORITHMS:
            keys[kid] = key
    return keys


class JwksCache:
    """The project's signing keys by `kid`, cached for 10 minutes.

    One lock serialises refreshes, so concurrent callers on a cold or stale cache share a single
    fetch, and a slow older fetch can never overwrite a newer key set. An unknown `kid` forces one
    refetch (the project may have rotated its key), at most once every `JWKS_MIN_REFETCH_SECONDS`.
    A failed fetch (error, timeout, or a document with no usable key) keeps the keys already held
    and is retried after the same cooldown; those stale keys are served for at most
    `JWKS_MAX_STALE_SECONDS` after the last successful fetch, then every token is refused.
    """

    def __init__(
        self,
        fetcher: JwksFetcher,
        *,
        ttl: float = JWKS_TTL_SECONDS,
        clock: Callable[[], float] = time.monotonic,
        fetch_timeout: float = JWKS_FETCH_TIMEOUT_SECONDS,
    ) -> None:
        self._fetcher = fetcher
        self._ttl = ttl
        self._clock = clock
        self._fetch_timeout = fetch_timeout
        self._lock = asyncio.Lock()
        self._keys: dict[str, jwt.PyJWK] = {}
        self._fetched_at: float | None = None
        self._failed_at: float | None = None
        self._forced_at: float | None = None

    def _fresh(self, now: float) -> bool:
        return self._fetched_at is not None and now - self._fetched_at < self._ttl

    @staticmethod
    def _cooled(since: float | None, now: float) -> bool:
        return since is None or now - since >= JWKS_MIN_REFETCH_SECONDS

    async def key_for(self, kid: str) -> jwt.PyJWK:
        key = self._keys.get(kid)
        if key is not None and self._fresh(self._clock()):
            return key
        async with self._lock:
            # re-checked after waiting: the caller ahead may have just refreshed
            now = self._clock()
            if not self._fresh(now):
                # a failed fetch leaves the cache stale, so its cooldown is enforced here, for
                # known and unknown kids alike
                if self._cooled(self._failed_at, now):
                    await self._refresh()
            elif kid not in self._keys and self._cooled(self._forced_at, now):
                self._forced_at = now
                await self._refresh()
            key = self._keys.get(kid)
            if key is None:
                if not self._keys:
                    raise AuthError("signing keys unavailable")
                raise AuthError("unknown signing key")
            assert self._fetched_at is not None  # keys exist only after a successful fetch
            if self._clock() - self._fetched_at > JWKS_MAX_STALE_SECONDS:
                raise AuthError("signing keys too stale")
            return key

    async def _refresh(self) -> None:
        """Fetch and install a new key set; on failure keep the old one. Called under the lock."""
        started = self._clock()
        try:
            async with asyncio.timeout(self._fetch_timeout):
                document = await self._fetcher()
            keys = _usable_keys(document)
            if not keys:
                raise ValueError("no usable signing key in the JWKS document")
        # The fetcher is injected (any HTTP client), so its error types are open-ended; every one
        # of them, a timeout and an empty document are the same thing here: a failed fetch.
        except Exception as exc:  # noqa: BLE001
            self._failed_at = self._clock()
            # the exception type only: a URL or response body never reaches the log
            logger.warning(
                "supabase JWKS refresh failed (%s); %s",
                type(exc).__name__,
                "serving cached keys" if self._keys else "no keys cached",
            )
            return
        if self._fetched_at is not None and started < self._fetched_at:
            return  # a newer key set is already installed
        self._keys = keys
        self._fetched_at = started
        self._failed_at = None


def http_jwks_fetcher(
    url: str,
    *,
    timeout: float = JWKS_FETCH_TIMEOUT_SECONDS,
    transport: httpx.AsyncBaseTransport | None = None,
) -> JwksFetcher:
    """A fetcher of the JWKS document at `url` over HTTPS, with its own timeout and no redirects
    (the cache adds an overall one). Anything but a JSON object is a failed fetch. `transport`
    is for tests."""

    async def fetch() -> dict[str, Any]:
        async with httpx.AsyncClient(
            timeout=timeout, follow_redirects=False, transport=transport
        ) as client:
            response = await client.get(url, headers={"Accept": "application/json"})
            response.raise_for_status()
            document = response.json()
        if not isinstance(document, dict):
            raise TypeError("the JWKS document is not a JSON object")
        return document

    return fetch


def jwks_for(settings: Settings) -> JwksCache:
    """The app's one key cache, over the project's JWKS URL."""
    return JwksCache(http_jwks_fetcher(settings.supabase_jwks_url))


async def verify_supabase_token(token: str, jwks: JwksCache, settings: Settings) -> Identity:
    """Check signature, `exp`, `aud` and `iss`, and that `sub` is a UUID; `AuthError` otherwise.

    Anonymous sign-ins (`is_anonymous`) are refused. Only `sub` and `email` leave this function.
    """
    if not settings.supabase_url:
        raise AuthError("supabase is not configured")
    try:
        header = _header_of(token)  # selects the key only; the signature is checked below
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
            leeway=JWT_LEEWAY_SECONDS,
            options={"require": ["exp", "sub", "aud", "iss"]},
        )
        if payload.get("is_anonymous") not in (None, False):
            raise AuthError("anonymous sign-in not accepted")
        email = payload.get("email")
        return Identity(sub=UUID(payload["sub"]), email=email if isinstance(email, str) else None)
    except AuthError:
        raise
    except (jwt.PyJWTError, ValueError, TypeError, KeyError, AttributeError) as exc:
        raise AuthError("invalid supabase token") from exc
