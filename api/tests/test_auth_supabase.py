"""Supabase access-token verification: JWKS lookup, algorithm pinning and claim checks.

Unit tests only: an ES256 key pair is generated here and a fake fetcher serves its JWKS, so no
network and no database are touched.
"""

import json
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from jwt.algorithms import ECAlgorithm, RSAAlgorithm
from pydantic import SecretStr

from yawmi.auth.supabase import Identity, JwksCache, verify_supabase_token
from yawmi.auth.tokens import AuthError
from yawmi.settings import Settings

SUPABASE_URL = "https://project-ref.supabase.test"
ISSUER = f"{SUPABASE_URL}/auth/v1"
KID = "test-key-1"


def make_settings() -> Settings:
    return Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib",
        jwt_secret=SecretStr("test-secret-for-unit-tests-only-0123456789"),
        supabase_url=SUPABASE_URL,
        supabase_jwks_url=f"{ISSUER}/.well-known/jwks.json",
    )


class FakeFetcher:
    """Serves a fixed JWKS document and counts how often it is asked."""

    def __init__(self, document: dict) -> None:
        self.document = document
        self.calls = 0
        self.fail = False

    async def __call__(self) -> dict:
        self.calls += 1
        if self.fail:
            raise OSError("jwks endpoint unreachable")
        return self.document


@pytest.fixture
def private_key() -> ec.EllipticCurvePrivateKey:
    return ec.generate_private_key(ec.SECP256R1())


@pytest.fixture
def fetcher(private_key: ec.EllipticCurvePrivateKey) -> FakeFetcher:
    jwk = json.loads(ECAlgorithm.to_jwk(private_key.public_key()))
    jwk.update({"kid": KID, "alg": "ES256", "use": "sig"})
    return FakeFetcher({"keys": [jwk]})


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


async def test_expired_token_is_rejected(private_key, jwks):
    token = sign(private_key, claims(exp=datetime.now(UTC) - timedelta(seconds=1)))

    with pytest.raises(AuthError):
        await verify_supabase_token(token, jwks, make_settings())


async def test_wrong_audience_is_rejected(private_key, jwks):
    token = sign(private_key, claims(aud="anon"))

    with pytest.raises(AuthError):
        await verify_supabase_token(token, jwks, make_settings())


async def test_wrong_issuer_is_rejected(private_key, jwks):
    token = sign(private_key, claims(iss="https://elsewhere.supabase.test/auth/v1"))

    with pytest.raises(AuthError):
        await verify_supabase_token(token, jwks, make_settings())


async def test_unknown_kid_refetches_once_then_rejects(private_key, jwks, fetcher):
    settings = make_settings()
    await verify_supabase_token(sign(private_key, claims()), jwks, settings)  # warms the cache
    assert fetcher.calls == 1

    with pytest.raises(AuthError):
        await verify_supabase_token(sign(private_key, claims(), kid="rotated"), jwks, settings)

    assert fetcher.calls == 2


async def test_alg_none_and_hs256_are_rejected(jwks, fetcher):
    settings = make_settings()
    unsigned = jwt.encode(claims(), None, algorithm="none", headers={"kid": KID})
    hmac = jwt.encode(claims(), "x" * 32, algorithm="HS256", headers={"kid": KID})

    for token in (unsigned, hmac):
        with pytest.raises(AuthError):
            await verify_supabase_token(token, jwks, settings)

    assert fetcher.calls == 0  # refused on the header, before any key lookup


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


async def test_sub_not_a_uuid_is_rejected(private_key, jwks):
    token = sign(private_key, claims(sub="not-a-uuid"))

    with pytest.raises(AuthError):
        await verify_supabase_token(token, jwks, make_settings())


async def test_unknown_kid_refetch_is_rate_limited(private_key, fetcher):
    now = [1000.0]
    jwks = JwksCache(fetcher, clock=lambda: now[0])
    settings = make_settings()
    await verify_supabase_token(sign(private_key, claims()), jwks, settings)  # warms the cache

    with pytest.raises(AuthError):
        await verify_supabase_token(sign(private_key, claims(), kid="rotated"), jwks, settings)
    assert fetcher.calls == 2  # the first unknown kid forces one refetch

    now[0] += 29
    with pytest.raises(AuthError):
        await verify_supabase_token(sign(private_key, claims(), kid="other"), jwks, settings)
    assert fetcher.calls == 2  # within the cooldown: refused without fetching

    now[0] += 2
    with pytest.raises(AuthError):
        await verify_supabase_token(sign(private_key, claims(), kid="other"), jwks, settings)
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

    with pytest.raises(AuthError):  # a kid absent from the stale keys is still refused
        await verify_supabase_token(sign(private_key, claims(), kid="rotated"), jwks, settings)


async def test_fetch_failure_without_cached_keys_rejects(private_key, fetcher):
    fetcher.fail = True
    jwks = JwksCache(fetcher)

    with pytest.raises(AuthError):
        await verify_supabase_token(sign(private_key, claims()), jwks, make_settings())


async def test_unconfigured_supabase_url_rejects(private_key, jwks, fetcher):
    settings = make_settings().model_copy(update={"supabase_url": ""})

    with pytest.raises(AuthError):
        await verify_supabase_token("not even a jwt", jwks, settings)
    with pytest.raises(AuthError):
        await verify_supabase_token(sign(private_key, claims()), jwks, settings)
    assert fetcher.calls == 0


async def test_algorithm_must_match_key_type(private_key):
    rsa_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    ec_jwk = json.loads(ECAlgorithm.to_jwk(private_key.public_key()))
    ec_jwk.update({"kid": "ec"})
    rsa_jwk = json.loads(RSAAlgorithm.to_jwk(rsa_key.public_key()))
    rsa_jwk.update({"kid": "rsa"})
    jwks = JwksCache(FakeFetcher({"keys": [ec_jwk, rsa_jwk]}))
    settings = make_settings()

    es256_on_rsa = jwt.encode(claims(), private_key, algorithm="ES256", headers={"kid": "rsa"})
    rs256_on_ec = jwt.encode(claims(), rsa_key, algorithm="RS256", headers={"kid": "ec"})
    for token in (es256_on_rsa, rs256_on_ec):
        with pytest.raises(AuthError):
            await verify_supabase_token(token, jwks, settings)

    # each key still verifies its own algorithm
    good_rsa = jwt.encode(claims(), rsa_key, algorithm="RS256", headers={"kid": "rsa"})
    assert isinstance((await verify_supabase_token(good_rsa, jwks, settings)).sub, UUID)


async def test_user_metadata_is_ignored(private_key, jwks):
    """`user_metadata` is writable by the end user, so nothing in it reaches the Identity."""
    sub = uuid4()
    payload = claims(sub=str(sub), user_metadata={"email_verified": True, "role": "admin"})

    identity = await verify_supabase_token(sign(private_key, payload), jwks, make_settings())

    assert identity == Identity(sub=sub, email="person@example.test")
    assert set(vars(identity)) == {"sub", "email"}
