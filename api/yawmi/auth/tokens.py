"""Access tokens (HS256 JWT) and refresh tokens (stored only as SHA-256: random at pairing,
then each one derived from the token it replaces, `successor_refresh`).

Access tokens are stateless: `verify_access` never touches the database, so a revoked device
keeps a valid access token until it expires (`jwt_ttl_seconds`, 15 minutes by default) but can
no longer refresh it.
"""

import base64
import hashlib
import hmac
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID

import jwt

ALGORITHM = "HS256"
DEVICE_KINDS = ("iphone", "watch", "web", "service")

# Reuse detection (C-27): the token the device's last rotation replaced (its hash is kept as
# `devices.prev_refresh_hash`, 0026), presented again for a live device whose hash was last rotated
# longer ago than this, revokes the device. Inside the grace (D-186) it is accepted, as often as it
# comes, and answers with the successor that rotation issued (`successor_refresh`): a reload while
# the startup refresh was in flight, two reloads that both lost their reply, or refreshes racing
# with one token, must not sign the person out. Any other wrong token (random text with a known device id, a
# token two rotations old) is a plain 401 that changes nothing, whenever it comes: a device id alone
# must never log anyone out. Every accepted replay is one `yawmi.auth` audit line.
#
# 60 seconds, as C-27 had it: the web's refresh request gives up after 15 s and waits at most 20 s
# for another tab's lock (`web/src/api/auth.ts`), so a reload that lost the reply replays well
# inside a minute even on a slow phone. Shorter risks signing that reload out again; longer widens
# what a just-rotated token is worth to someone who copied it.
REFRESH_REUSE_GRACE = timedelta(seconds=60)

_SUCCESSOR_LABEL = b"yawmi/refresh-successor/v1"


class AuthError(Exception):
    """The presented token is missing, malformed, expired, or not signed by us."""


@dataclass(frozen=True)
class AccessClaims:
    """`sub` is the device; `uid` is its user, written since step T3. A token issued before (and
    a service token, which names no user) has no `uid`: its user is the device's `user_id`."""

    sub: UUID
    kind: str
    exp: datetime
    uid: UUID | None = None


def issue_access(
    device_id: UUID, kind: str, secret: str, ttl: int, *, user_id: UUID | None = None
) -> str:
    """Sign an access token for `device_id` (and its user, as `uid`) that expires `ttl` seconds
    from now."""
    payload: dict[str, object] = {
        "sub": str(device_id),
        "kind": kind,
        "exp": datetime.now(UTC) + timedelta(seconds=ttl),
    }
    if user_id is not None:
        payload["uid"] = str(user_id)
    return jwt.encode(payload, secret, algorithm=ALGORITHM)


def _decode(token: str, secret: str, *, verify_exp: bool) -> AccessClaims:
    """Check signature and claim shape, and expiry unless `verify_exp` is off; raise `AuthError`.

    The one decode both public functions use, so they cannot drift: the algorithm is pinned, `exp`,
    `sub` and `kind` are required, and the signature is always checked.
    """
    try:
        payload = jwt.decode(
            token,
            secret,
            algorithms=[ALGORITHM],  # pinned: rejects `alg: none` and algorithm confusion
            options={"require": ["exp", "sub", "kind"], "verify_exp": verify_exp},
        )
        kind = payload["kind"]
        if kind not in DEVICE_KINDS:
            raise AuthError("unknown device kind")
        uid: UUID | None = None
        if "uid" in payload:  # present means a UUID string: `null` or a number is refused
            if not isinstance(payload["uid"], str):
                raise AuthError("malformed uid claim")
            uid = UUID(payload["uid"])
        return AccessClaims(
            sub=UUID(payload["sub"]),
            kind=kind,
            exp=datetime.fromtimestamp(payload["exp"], tz=UTC),
            uid=uid,
        )
    except (jwt.PyJWTError, ValueError, TypeError, KeyError) as exc:
        raise AuthError("invalid access token") from exc


def verify_access(token: str, secret: str) -> AccessClaims:
    """Check signature, expiry and claim shape; raise `AuthError` for anything else."""
    return _decode(token, secret, verify_exp=True)


def claims_ignoring_expiry(token: str, secret: str) -> AccessClaims:
    """The claims of a token we signed, even if it has expired; `AuthError` for any other token.

    For the body-size cap only: an expired token must still reach its route and get its 401 there
    (the web refreshes and replays), so it must not be cut down to the anonymous cap. The signature
    is checked exactly as `verify_access` checks it; never decode with `verify_signature=False`,
    which would give any anonymous client a signed-in client's cap.
    """
    return _decode(token, secret, verify_exp=False)


def hash_refresh(raw: str) -> str:
    """SHA-256 hex digest of a raw refresh token: the only form that is ever stored.

    `surrogatepass` keeps this total: a client-sent lone surrogate (a JSON escape such as
    U+D800) hashes to a value no real token has, so the caller answers 401 instead of failing
    with `UnicodeEncodeError`. Real tokens are ASCII, so for them the result is unchanged.
    """
    return hashlib.sha256(raw.encode("utf-8", "surrogatepass")).hexdigest()


def successor_refresh(raw: str, device_id: UUID, secret: str) -> tuple[str, str]:
    """Return `(raw, sha256_hex)` of the token a rotation of `raw` issues for `device_id` (D-186).

    Derived, not random, so a replay of `raw` inside the grace can be answered with the very token
    its rotation issued without the server keeping any raw token: HMAC-SHA256 under a key derived
    from `secret` (the JWT secret, which already signs every access token) over the device id and
    `raw`. Without the secret it is as unpredictable as `new_refresh`, and it has the same shape
    (256 bits, 43 URL-safe chars). The store accepts it on a replay only while it is the device's
    current hash, so it never revives a token.
    """
    key = hmac.new(secret.encode("utf-8"), _SUCCESSOR_LABEL, hashlib.sha256).digest()
    message = device_id.bytes + raw.encode("utf-8", "surrogatepass")
    mac = hmac.new(key, message, hashlib.sha256).digest()
    successor = base64.urlsafe_b64encode(mac).rstrip(b"=").decode("ascii")
    return successor, hash_refresh(successor)


def new_refresh() -> tuple[str, str]:
    """Return `(raw, sha256_hex)`; `raw` (256 random bits, 43 URL-safe chars) goes to the client."""
    raw = secrets.token_urlsafe(32)
    return raw, hash_refresh(raw)
