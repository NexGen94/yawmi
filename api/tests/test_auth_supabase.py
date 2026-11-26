"""Supabase access-token verification: JWKS lookup, algorithm pinning and claim checks.

Unit tests only: key pairs are generated here and a fake fetcher serves their JWKS, so no
network and no database are touched. Every negative test names the reason it expects (`match=`
or the chained cause), so it cannot pass because something else broke.
"""

import asyncio
import base64
import hashlib
import hmac
import json
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from jwt.algorithms import ECAlgorithm, RSAAlgorithm
from pydantic import SecretStr, ValidationError

from yawmi.auth.supabase import (
    JWKS_MAX_STALE_SECONDS,
    JWT_LEEWAY_SECONDS,
    Identity,
    JwksCache,
    verify_supabase_token,
)
from yawmi.auth.tokens import AuthError
from yawmi.settings import Settings

SUPABASE_URL = "https://project-ref.supabase.test"
ISSUER = f"{SUPABASE_URL}/auth/v1"
KID = "test-key-1"
DSN = "postgresql://yawmi_api@localhost:5432/raqib"
# random per run: no credential is written into the source
JWT_SECRET = SecretStr(secrets.token_urlsafe(32))


def make_settings(**overrides: object) -> Settings:
    values: dict = {
        "database_url": DSN,
        "jwt_secret": JWT_SECRET,
        "supabase_url": SUPABASE_URL,
        "supabase_jwks_url": f"{ISSUER}/.well-known/jwks.json",
    }
    values.update(overrides)
    return Settings(**values)


class FakeFetcher:
    """Serves a JWKS document, optionally after a delay, and counts how often it is asked."""

    def __init__(self, document: dict, *, delay: float = 0.0) -> None:
        self.document = document
        self.delay = delay
        self.calls = 0
        self.fail = False

    async def __call__(self) -> dict:
        self.calls += 1
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.fail:
            raise OSError("jwks endpoint unreachable")
        return self.document


def ec_jwk(key: ec.EllipticCurvePrivateKey, kid: str = KID) -> dict:
    jwk = json.loads(ECAlgorithm.to_jwk(key.public_key()))
    jwk.update({"kid": kid, "alg": "ES256", "use": "sig"})
    return jwk


@pytest.fixture
def private_key() -> ec.EllipticCurvePrivateKey:
    return ec.generate_private_key(ec.SECP256R1())


@pytest.fixture
def fetcher(private_key: ec.EllipticCurvePrivateKey) -> FakeFetcher:
    return FakeFetcher({"keys": [ec_jwk(private_key)]})


@pytest.fixture
def jwks(fetcher: FakeFetcher) -> JwksCache:
    return JwksCache(fetcher)


def claims(**overrides: object) -> dict:
    payload: dict = {
        "sub": str(uuid4()),
        "aud": "authenticated",
        "iss": ISSUER,
        "exp": datetime.now(UTC) + timedelta(minutes=5),
        "email": "person@example.test",
        "user_metadata": {"email_verified": True},
    }
    payload.update(overrides)
    return payload


def sign(private_key: ec.EllipticCurvePrivateKey, payload: dict, *, kid: str = KID) -> str:
    return jwt.encode(payload, private_key, algorithm="ES256", headers={"kid": kid})


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def b64url_json(value: dict) -> str:
    def encode(item: object) -> object:  # datetimes become NumericDate, as PyJWT writes them
        if isinstance(item, datetime):
            return int(item.timestamp())
        raise TypeError(type(item).__name__)

    return b64url(json.dumps(value, separators=(",", ":"), default=encode).encode())


def raw_token(header: dict, payload: dict, signature: bytes = b"") -> str:
    """A compact JWS built by hand, for attack tokens that no JWT library should produce."""
    return f"{b64url_json(header)}.{b64url_json(payload)}.{b64url(signature)}"


def hs256_token(header: dict, payload: dict, key: bytes) -> str:
    """An HMAC-SHA256 token: what an attacker sends to try algorithm confusion."""
    signing_input = f"{b64url_json(header)}.{b64url_json(payload)}".encode()
    return raw_token(header, payload, hmac.new(key, signing_input, hashlib.sha256).digest())


async def rejects(
    token: str,
    jwks: JwksCache,
    settings: Settings | None = None,
    *,
    match: str = "invalid supabase token",
    cause: type[BaseException] | None = None,
) -> None:
    settings = settings or make_settings()
    with pytest.raises(AuthError, match=match) as info:
        await verify_supabase_token(token, jwks, settings)
    if cause is not None:
        assert isinstance(info.value.__cause__, cause), repr(info.value.__cause__)


# --- the happy path -------------------------------------------------------------------------


async def test_valid_token_returns_identity(private_key, jwks):
    sub = uuid4()
    token = sign(private_key, claims(sub=str(sub)))

    identity = await verify_supabase_token(token, jwks, make_settings())

    assert identity == Identity(sub=sub, email="person@example.test")
    assert isinstance(identity.sub, UUID)


async def test_email_is_optional(private_key, jwks):
    payload = claims()
    del payload["user_metadata"]
    del payload["email"]

    identity = await verify_supabase_token(sign(private_key, payload), jwks, make_settings())

    assert identity.email is None


async def test_audience_given_as_a_list_is_accepted(private_key, jwks):
    token = sign(private_key, claims(aud=["authenticated", "other"]))

    assert isinstance((await verify_supabase_token(token, jwks, make_settings())).sub, UUID)


async def test_user_metadata_is_ignored(private_key, jwks):
    """`user_metadata` is writable by the end user, so nothing in it reaches the Identity."""
    sub = uuid4()
    payload = claims(sub=str(sub), user_metadata={"email_verified": True, "role": "admin"})

    identity = await verify_supabase_token(sign(private_key, payload), jwks, make_settings())

    assert identity == Identity(sub=sub, email="person@example.test")
    assert set(vars(identity)) == {"sub", "email"}


# --- signature (M1) -------------------------------------------------------------------------


async def test_token_signed_by_another_key_with_trusted_kid_is_rejected(jwks):
    forger = ec.generate_private_key(ec.SECP256R1())

    await rejects(sign(forger, claims(), kid=KID), jwks, cause=jwt.InvalidSignatureError)


async def test_tampered_payload_is_rejected(private_key, jwks):
    header, payload, signature = sign(private_key, claims()).split(".")
    body = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    body["sub"] = str(uuid4())  # one claim changed, the original signature kept
    forged = b64url_json(body)

    await rejects(f"{header}.{forged}.{signature}", jwks, cause=jwt.InvalidSignatureError)


@pytest.mark.parametrize("claim", ["exp", "sub", "aud", "iss"])
async def test_missing_required_claim_is_rejected(private_key, jwks, claim):
    payload = claims()
    del payload[claim]

    await rejects(sign(private_key, payload), jwks, cause=jwt.MissingRequiredClaimError)


async def test_missing_or_non_string_kid_is_rejected(private_key, jwks, fetcher):
    no_kid = jwt.encode(claims(), private_key, algorithm="ES256")
    await rejects(no_kid, jwks, match="missing key id")

    # PyJWT will not encode a non-string kid, so the header is built by hand
    _, payload, signature = sign(private_key, claims()).split(".")
    header = b64url_json({"alg": "ES256", "kid": 7})
    await rejects(f"{header}.{payload}.{signature}", jwks, match="missing key id")

    assert fetcher.calls == 0  # both refused on the header, before any key lookup


async def test_alg_none_and_hs256_are_rejected(jwks, fetcher):
    settings = make_settings()
    unsigned = raw_token({"alg": "none", "typ": "JWT", "kid": KID}, claims())
    hs256 = hs256_token(
        {"alg": "HS256", "typ": "JWT", "kid": KID}, claims(), secrets.token_bytes(32)
    )

    for token in (unsigned, hs256):
        await rejects(token, jwks, settings, match="algorithm not allowed")

    assert fetcher.calls == 0  # refused on the header, before any key lookup


# --- the header is parsed by hand, strictly, before any key is chosen -----------------------

GOOD_HEADER = {"alg": "ES256", "typ": "JWT", "kid": KID}


@pytest.mark.parametrize("segments", [1, 2, 4, 5])
async def test_wrong_segment_count_is_rejected(private_key, jwks, fetcher, segments):
    parts = sign(private_key, claims()).split(".")
    token = ".".join((parts * 2)[:segments])

    await rejects(token, jwks, match="malformed token")
    assert fetcher.calls == 0


@pytest.mark.parametrize("value", [["ES256"], "ES256", 7, None, True])
async def test_header_that_is_not_an_object_is_rejected(jwks, fetcher, value):
    header = b64url(json.dumps(value).encode())

    await rejects(f"{header}.{b64url_json(claims())}.", jwks, match="malformed token")
    assert fetcher.calls == 0


async def test_oversized_header_is_rejected(jwks, fetcher):
    token = raw_token({**GOOD_HEADER, "pad": "x" * 4096}, claims())

    await rejects(token, jwks, match="malformed token")
    assert fetcher.calls == 0


@pytest.mark.parametrize(
    "header",
    [
        "!!!not-base64!!!",
        # foreign characters around a valid header: a lax decoder would drop them and accept it
        f"!!!!{b64url_json(GOOD_HEADER)}",
        f"{b64url_json(GOOD_HEADER)}+/+/",
        "eyJhbGciOiJFUzI1NiJ9=",  # padding is not allowed in base64url JWS
        "e",  # a length no base64 encoding can have
        b64url(b"not json at all"),
        b64url(b'{"alg": "ES256"'),  # truncated JSON
        b64url(b"\xff\xfe{}"),  # not UTF-8
        "",  # empty header segment
    ],
)
async def test_undecodable_header_is_rejected(jwks, fetcher, header):
    await rejects(f"{header}.{b64url_json(claims())}.", jwks, match="malformed token")
    assert fetcher.calls == 0


async def test_header_at_the_size_limit_is_accepted(private_key, jwks):
    # the limit is on the encoded segment: just under it still verifies
    pad = "x" * (4096 * 3 // 4 - 80)
    token = jwt.encode(claims(), private_key, algorithm="ES256", headers={"kid": KID, "pad": pad})
    assert len(token.split(".")[0]) <= 4096

    assert isinstance((await verify_supabase_token(token, jwks, make_settings())).sub, UUID)


async def test_algorithm_must_match_key_type(private_key):
    rsa_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    ec_key = json.loads(ECAlgorithm.to_jwk(private_key.public_key()))
    ec_key.update({"kid": "ec"})
    rsa_jwk = json.loads(RSAAlgorithm.to_jwk(rsa_key.public_key()))
    rsa_jwk.update({"kid": "rsa"})
    jwks = JwksCache(FakeFetcher({"keys": [ec_key, rsa_jwk]}))
    settings = make_settings()

    es256_on_rsa = jwt.encode(claims(), private_key, algorithm="ES256", headers={"kid": "rsa"})
    rs256_on_ec = jwt.encode(claims(), rsa_key, algorithm="RS256", headers={"kid": "ec"})
    for token in (es256_on_rsa, rs256_on_ec):
        # the explicit key/header check refuses it, not a later library error
        await rejects(token, jwks, settings, match="algorithm does not match key")

    # each key still verifies its own algorithm
    good_rsa = jwt.encode(claims(), rsa_key, algorithm="RS256", headers={"kid": "rsa"})
    assert isinstance((await verify_supabase_token(good_rsa, jwks, settings)).sub, UUID)


# --- claims ---------------------------------------------------------------------------------


async def test_expired_token_is_rejected(private_key, jwks):
    expired = datetime.now(UTC) - timedelta(seconds=JWT_LEEWAY_SECONDS + 5)  # past the leeway

    await rejects(sign(private_key, claims(exp=expired)), jwks, cause=jwt.ExpiredSignatureError)


async def test_clock_skew_within_leeway_is_accepted(private_key, jwks):
    now = datetime.now(UTC)
    token = sign(
        private_key,
        claims(exp=now - timedelta(seconds=10), nbf=now + timedelta(seconds=10), iat=now),
    )

    assert isinstance((await verify_supabase_token(token, jwks, make_settings())).sub, UUID)


async def test_not_yet_valid_token_is_rejected(private_key, jwks):
    nbf = datetime.now(UTC) + timedelta(seconds=JWT_LEEWAY_SECONDS + 30)

    await rejects(sign(private_key, claims(nbf=nbf)), jwks, cause=jwt.ImmatureSignatureError)


async def test_wrong_audience_is_rejected(private_key, jwks):
    token = sign(private_key, claims(aud="anon"))

    await rejects(token, jwks, cause=jwt.InvalidAudienceError)


async def test_wrong_issuer_is_rejected(private_key, jwks):
    token = sign(private_key, claims(iss="https://elsewhere.supabase.test/auth/v1"))

    await rejects(token, jwks, cause=jwt.InvalidIssuerError)


async def test_sub_not_a_uuid_is_rejected(private_key, jwks):
    token = sign(private_key, claims(sub="not-a-uuid"))

    await rejects(token, jwks, cause=ValueError)


async def test_anonymous_token_is_rejected(private_key, jwks):
    token = sign(private_key, claims(is_anonymous=True, email=None))

    await rejects(token, jwks, match="anonymous sign-in not accepted")


async def test_is_anonymous_false_is_accepted(private_key, jwks):
    token = sign(private_key, claims(is_anonymous=False))

    assert isinstance((await verify_supabase_token(token, jwks, make_settings())).sub, UUID)


async def test_unconfigured_supabase_url_rejects(private_key, jwks, fetcher):
    settings = make_settings().model_copy(update={"supabase_url": ""})

    await rejects("not even a jwt", jwks, settings, match="supabase is not configured")
    await rejects(sign(private_key, claims()), jwks, settings, match="supabase is not configured")
    assert fetcher.calls == 0


# --- JWKS cache -----------------------------------------------------------------------------


async def test_jwks_is_cached_between_calls(private_key, jwks, fetcher):
    settings = make_settings()

    for _ in range(3):
        await verify_supabase_token(sign(private_key, claims()), jwks, settings)

    assert fetcher.calls == 1


async def test_jwks_cache_expires_after_ttl(private_key, fetcher):
    now = [1000.0]
    jwks = JwksCache(fetcher, clock=lambda: now[0])
    settings = make_settings()

    await verify_supabase_token(sign(private_key, claims()), jwks, settings)
    now[0] += 599
    await verify_supabase_token(sign(private_key, claims()), jwks, settings)
    assert fetcher.calls == 1

    now[0] += 2
    await verify_supabase_token(sign(private_key, claims()), jwks, settings)
    assert fetcher.calls == 2


async def test_unknown_kid_refetches_once_then_rejects(private_key, jwks, fetcher):
    settings = make_settings()
    await verify_supabase_token(sign(private_key, claims()), jwks, settings)  # warms the cache
    assert fetcher.calls == 1

    await rejects(
        sign(private_key, claims(), kid="rotated"), jwks, settings, match="unknown signing key"
    )

    assert fetcher.calls == 2


async def test_unknown_kid_refetch_is_rate_limited(private_key, fetcher):
    now = [1000.0]
    jwks = JwksCache(fetcher, clock=lambda: now[0])
    settings = make_settings()
    await verify_supabase_token(sign(private_key, claims()), jwks, settings)  # warms the cache

    unknown = "unknown signing key"
    await rejects(sign(private_key, claims(), kid="rotated"), jwks, settings, match=unknown)
    assert fetcher.calls == 2  # the first unknown kid forces one refetch

    now[0] += 29
    await rejects(sign(private_key, claims(), kid="other"), jwks, settings, match=unknown)
    assert fetcher.calls == 2  # within the cooldown: refused without fetching

    now[0] += 2
    await rejects(sign(private_key, claims(), kid="other"), jwks, settings, match=unknown)
    assert fetcher.calls == 3


async def test_fetch_failure_serves_cached_keys(private_key, fetcher):
    now = [1000.0]
    jwks = JwksCache(fetcher, clock=lambda: now[0])
    settings = make_settings()
    await verify_supabase_token(sign(private_key, claims()), jwks, settings)
    fetcher.fail = True

    now[0] += 601  # cache expired, refresh fails: the stale keys still verify
    await verify_supabase_token(sign(private_key, claims()), jwks, settings)
    assert fetcher.calls == 2

    now[0] += 10  # within the cooldown after the failure: no new fetch
    await verify_supabase_token(sign(private_key, claims()), jwks, settings)
    assert fetcher.calls == 2

    now[0] += 21  # cooldown over: the fetch is retried
    await verify_supabase_token(sign(private_key, claims()), jwks, settings)
    assert fetcher.calls == 3

    # a kid absent from the stale keys is still refused
    await rejects(
        sign(private_key, claims(), kid="rotated"), jwks, settings, match="unknown signing key"
    )


async def test_fetch_failure_without_cached_keys_rejects(private_key, fetcher):
    fetcher.fail = True
    jwks = JwksCache(fetcher)

    await rejects(sign(private_key, claims()), jwks, match="signing keys unavailable")


async def test_stale_keys_expire_after_max_staleness(private_key, fetcher):
    now = [1000.0]
    jwks = JwksCache(fetcher, clock=lambda: now[0])
    settings = make_settings()
    await verify_supabase_token(sign(private_key, claims()), jwks, settings)
    fetcher.fail = True

    now[0] += JWKS_MAX_STALE_SECONDS - 1  # endpoint down for a day less a second: still served
    await verify_supabase_token(sign(private_key, claims()), jwks, settings)

    now[0] += 2  # past the limit: fail closed
    await rejects(sign(private_key, claims()), jwks, settings, match="signing keys too stale")


async def test_failure_cooldown_applies_to_unknown_kid(private_key, fetcher):
    now = [1000.0]
    jwks = JwksCache(fetcher, clock=lambda: now[0])
    settings = make_settings()
    await verify_supabase_token(sign(private_key, claims()), jwks, settings)
    fetcher.fail = True
    now[0] += 601
    await verify_supabase_token(sign(private_key, claims()), jwks, settings)  # refresh fails
    assert fetcher.calls == 2

    await rejects(
        sign(private_key, claims(), kid="rotated"), jwks, settings, match="unknown signing key"
    )
    assert fetcher.calls == 2  # the failed fetch's cooldown covers the forced path too


async def test_fetch_timeout_counts_as_failure(private_key):
    calls = 0

    async def hanging() -> dict:
        nonlocal calls
        calls += 1
        await asyncio.Event().wait()
        return {}

    jwks = JwksCache(hanging, fetch_timeout=0.05)

    async with asyncio.timeout(2):  # without the fetch timeout this would hang, not fail
        await rejects(sign(private_key, claims()), jwks, match="signing keys unavailable")
        await rejects(sign(private_key, claims()), jwks, match="signing keys unavailable")
    assert calls == 1  # the timeout was recorded as a failure, so the cooldown applies


async def test_malformed_jwks_entry_is_skipped(private_key):
    bad = {"kid": "bad", "kty": "EC", "crv": "P-999", "x": "AA", "y": "AA"}
    no_kid = {k: v for k, v in ec_jwk(private_key).items() if k != "kid"}
    jwks = JwksCache(FakeFetcher({"keys": [bad, "not an object", no_kid, ec_jwk(private_key)]}))

    assert isinstance(
        (await verify_supabase_token(sign(private_key, claims()), jwks, make_settings())).sub, UUID
    )


async def test_empty_jwks_keeps_old_keys(private_key, fetcher):
    now = [1000.0]
    jwks = JwksCache(fetcher, clock=lambda: now[0])
    settings = make_settings()
    await verify_supabase_token(sign(private_key, claims()), jwks, settings)

    fetcher.document = {"keys": []}
    now[0] += 601
    await verify_supabase_token(sign(private_key, claims()), jwks, settings)  # old keys kept
    assert fetcher.calls == 2

    now[0] += 10  # an empty document is a failed fetch: the cooldown applies
    await verify_supabase_token(sign(private_key, claims()), jwks, settings)
    assert fetcher.calls == 2


async def test_empty_jwks_on_cold_cache_rejects(private_key):
    jwks = JwksCache(FakeFetcher({"keys": []}))

    await rejects(sign(private_key, claims()), jwks, match="signing keys unavailable")


# --- concurrency (M2) -----------------------------------------------------------------------


async def test_concurrent_cold_cache_fetches_once(private_key):
    fetcher = FakeFetcher({"keys": [ec_jwk(private_key)]}, delay=0.01)
    jwks = JwksCache(fetcher)
    settings = make_settings()

    results = await asyncio.gather(
        *(verify_supabase_token(sign(private_key, claims()), jwks, settings) for _ in range(50))
    )

    assert len(results) == 50
    assert fetcher.calls == 1


async def test_concurrent_stale_cache_fetches_once(private_key):
    now = [1000.0]
    fetcher = FakeFetcher({"keys": [ec_jwk(private_key)]}, delay=0.01)
    jwks = JwksCache(fetcher, clock=lambda: now[0])
    settings = make_settings()
    await verify_supabase_token(sign(private_key, claims()), jwks, settings)
    now[0] += 601

    await asyncio.gather(
        *(verify_supabase_token(sign(private_key, claims()), jwks, settings) for _ in range(50))
    )

    assert fetcher.calls == 2


async def test_rotation_under_concurrency_succeeds_after_one_refetch(private_key):
    fetcher = FakeFetcher({"keys": [ec_jwk(private_key)]}, delay=0.01)
    jwks = JwksCache(fetcher)
    settings = make_settings()
    await verify_supabase_token(sign(private_key, claims()), jwks, settings)

    rotated = ec.generate_private_key(ec.SECP256R1())
    fetcher.document = {"keys": [ec_jwk(private_key), ec_jwk(rotated, kid="rotated")]}
    results = await asyncio.gather(
        *(
            verify_supabase_token(sign(rotated, claims(), kid="rotated"), jwks, settings)
            for _ in range(5)
        )
    )

    assert all(isinstance(identity.sub, UUID) for identity in results)
    assert fetcher.calls == 2


async def test_refresh_never_reinstalls_older_keys(private_key):
    rotated = ec.generate_private_key(ec.SECP256R1())
    old = {"keys": [ec_jwk(private_key)]}
    new = {"keys": [ec_jwk(private_key), ec_jwk(rotated, kid="rotated")]}
    replies = [(0.05, old), (0.0, new)]  # the first, older fetch is the slow one
    calls = 0

    async def fetch() -> dict:
        nonlocal calls
        delay, document = replies[min(calls, len(replies) - 1)]
        calls += 1
        await asyncio.sleep(delay)
        return document

    jwks = JwksCache(fetch)
    settings = make_settings()
    await asyncio.gather(
        verify_supabase_token(sign(private_key, claims()), jwks, settings),
        verify_supabase_token(sign(rotated, claims(), kid="rotated"), jwks, settings),
    )
    # the newer set stays installed: the rotated key verifies with no further fetch
    await verify_supabase_token(sign(rotated, claims(), kid="rotated"), jwks, settings)
    assert calls == 2


# --- settings (S4) --------------------------------------------------------------------------


def test_supabase_url_trailing_slash_is_stripped():
    settings = make_settings(supabase_url=f"{SUPABASE_URL}/", supabase_jwks_url="")

    assert settings.supabase_url == SUPABASE_URL


async def test_trailing_slash_url_still_verifies(private_key, jwks):
    settings = make_settings(supabase_url=f"{SUPABASE_URL}/")

    assert isinstance(
        (await verify_supabase_token(sign(private_key, claims()), jwks, settings)).sub, UUID
    )


def test_jwks_url_is_derived_from_supabase_url():
    settings = make_settings(supabase_jwks_url="")

    assert settings.supabase_jwks_url == f"{SUPABASE_URL}/auth/v1/.well-known/jwks.json"


def test_supabase_defaults_stay_empty():
    settings = Settings(database_url=DSN, jwt_secret=JWT_SECRET)

    assert (settings.supabase_url, settings.supabase_jwks_url) == ("", "")


@pytest.mark.parametrize(
    "url", ["http://project-ref.supabase.test", "ftp://project-ref.supabase.test", "no-scheme"]
)
def test_supabase_url_must_be_https(url):
    with pytest.raises(ValidationError, match="supabase_url"):
        make_settings(supabase_url=url, supabase_jwks_url="")


@pytest.mark.parametrize("host", ["localhost:54321", "127.0.0.1:54321"])
def test_local_supabase_may_use_http(host):
    settings = make_settings(supabase_url=f"http://{host}", supabase_jwks_url="")

    assert settings.supabase_jwks_url == f"http://{host}/auth/v1/.well-known/jwks.json"


@pytest.mark.parametrize(
    "jwks_url",
    [
        "https://attacker.test/auth/v1/.well-known/jwks.json",
        f"{SUPABASE_URL}.attacker.test/auth/v1/.well-known/jwks.json",
        "http://project-ref.supabase.test/auth/v1/.well-known/jwks.json",
    ],
)
def test_jwks_url_must_live_under_supabase_url(jwks_url):
    with pytest.raises(ValidationError, match="supabase_jwks_url"):
        make_settings(supabase_jwks_url=jwks_url)


def test_jwks_url_without_supabase_url_is_refused():
    with pytest.raises(ValidationError, match="supabase_jwks_url"):
        make_settings(supabase_url="")
