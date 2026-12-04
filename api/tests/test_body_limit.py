"""The server edge (SEC-1: F1, F39, F42): request-body caps chosen by token, and a process-wide
in-flight byte budget for large bodies.

Every test drives the real app (`create_app`) over ASGI. Symbols that exist only after the
change (`BodyLimitMiddleware`, `ByteBudget`, `app.state.body_budget`) are touched only after the
assertion on the HTTP answer, so a missing symbol is never what turns a test red.
"""

import asyncio
import base64
import json
import logging
from collections.abc import AsyncIterator, Awaitable, Callable
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

import httpx
import jwt
import pytest
from api_harness import TokenDevices, http_client
from fastapi import FastAPI
from pydantic import SecretStr

from yawmi.auth.tokens import issue_access
from yawmi.body_limit import BODY_BUSY, BODY_TOO_LARGE
from yawmi.db.tenant import OWNER_ID
from yawmi.events.memory_store import InMemoryEventStore
from yawmi.events.models import dump_payload
from yawmi.limits import (
    BODY_BUSY_RETRY_AFTER,
    BODY_INFLIGHT_BUDGET,
    BODY_INFLIGHT_THRESHOLD,
    BODY_LIMIT_ANONYMOUS,
    BODY_LIMIT_DEFAULT,
    BODY_LIMIT_EVENTS,
    EVENT_ENVELOPE_BYTES,
    MAX_BATCH,
    MAX_PAYLOAD_BYTES,
)
from yawmi.main import create_app
from yawmi.prefs.memory import InMemoryPrefsStore
from yawmi.settings import Settings

SECRET = "test-secret-for-unit-tests-only-0123456789"
JSON_HEADERS = {"content-type": "application/json"}
Receive = Callable[[], Awaitable[dict[str, Any]]]


def make_settings() -> Settings:
    return Settings(
        database_url="postgresql://yawmi_api@localhost:5432/raqib",
        jwt_secret=SecretStr(SECRET),
    )


@pytest.fixture
def app() -> FastAPI:
    app = create_app(settings=make_settings(), devices=TokenDevices())
    app.state.events = InMemoryEventStore()
    app.state.prefs = InMemoryPrefsStore()
    return app


@pytest.fixture
async def client(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    async with http_client(app) as c:
        yield c


def token(kind: str = "web", *, ttl: int = 900) -> str:
    return issue_access(uuid4(), kind, SECRET, ttl, user_id=OWNER_ID)


def auth(kind: str = "web", *, ttl: int = 900) -> dict[str, str]:
    return {**JSON_HEADERS, "Authorization": f"Bearer {token(kind, ttl=ttl)}"}


def padded(size: int) -> bytes:
    """Valid JSON, exactly `size` bytes: `{"pad":"xxx..."}`."""
    body = b'{"pad":"' + b"x" * (size - len(b'{"pad":"') - 2) + b'"}'
    assert len(body) == size
    return body


def event(payload: dict[str, Any] | None = None) -> dict[str, Any]:
    return {
        "id": str(uuid4()),
        "type": "app_opened",  # no projection: only the envelope and the payload size matter
        "payload": payload or {},
        "occurred_at": "2026-11-10T09:00:00Z",  # before the pinned server clock
        "tz": "Asia/Riyadh",
    }


def batch_bytes(events: list[dict[str, Any]]) -> bytes:
    """Compact UTF-8 JSON without escaping, as the web writes it (`JSON.stringify`)."""
    return json.dumps({"events": events}, ensure_ascii=False, separators=(",", ":")).encode()


def small_batch(events: int = 100, pad: int = 400) -> bytes:
    return batch_bytes([event({"note": "x" * pad}) for _ in range(events)])


def padded_payload(size: int) -> dict[str, Any]:
    """A payload whose stored form (`dump_payload`) is exactly `size` bytes of UTF-8."""
    filler = "ب"  # two bytes in UTF-8: the worst case the web writes for Arabic text
    payload = {"pad": ""}
    base = len(dump_payload(payload).encode())
    payload["pad"] = filler * ((size - base) // 2) + "x" * ((size - base) % 2)
    assert len(dump_payload(payload).encode()) == size
    return payload


# --- direct ASGI calls ---------------------------------------------------------------------------


async def call(
    app: Any,
    path: str,
    *,
    receive: Receive,
    headers: dict[str, str],
    method: str = "POST",
    content_length: int | None = None,
) -> tuple[int, dict[str, str], bytes]:
    """One request straight into the ASGI app: its own `receive`, so that tests can park it."""
    raw = {k.lower(): v for k, v in headers.items()}
    if content_length is not None:
        raw["content-length"] = str(content_length)
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method,
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "query_string": b"",
        "root_path": "",
        "headers": [(k.encode(), v.encode()) for k, v in raw.items()],
        "client": ("203.0.113.9", 5000),
        "server": ("test", 80),
    }
    status = 0
    out_headers: dict[str, str] = {}
    out_body = b""

    async def send(message: dict[str, Any]) -> None:
        nonlocal status, out_body
        if message["type"] == "http.response.start":
            status = message["status"]
            out_headers.update({k.decode().lower(): v.decode() for k, v in message["headers"]})
        elif message["type"] == "http.response.body":
            out_body += message.get("body", b"")

    await app(scope, receive, send)
    return status, out_headers, out_body


class Stream:
    """A request body of `total` bytes, in chunks; counts what the app pulled."""

    def __init__(self, total: int, chunk: int = 64 * 1024, *, body: bytes = b"x") -> None:
        self.total = total
        self.chunk = chunk
        self.body = body
        self.sent = 0
        self.calls = 0

    async def __call__(self) -> dict[str, Any]:
        self.calls += 1
        size = min(self.chunk, self.total - self.sent)
        self.sent += size
        return {
            "type": "http.request",
            "body": self.body * size if len(self.body) == 1 else self.body[:size],
            "more_body": self.sent < self.total,
        }


class Parked(Stream):
    """Like `Stream`, but after `first` bytes the next `receive` waits until `release` is set
    (`entered` says it is waiting), then the rest arrives."""

    def __init__(self, total: int, first: int = 1024) -> None:
        super().__init__(total)
        self.first = first
        self.entered = asyncio.Event()
        self.release = asyncio.Event()

    async def __call__(self) -> dict[str, Any]:
        self.calls += 1
        if self.sent == 0:
            self.sent = self.first
            return {"type": "http.request", "body": b"x" * self.first, "more_body": True}
        if not self.release.is_set():
            self.entered.set()
            await self.release.wait()
        rest = self.total - self.sent
        self.sent = self.total
        return {"type": "http.request", "body": b"x" * rest, "more_body": False}


def in_flight(app: FastAPI) -> int:
    return app.state.body_budget.in_flight()


# --- T1..T4: anonymous requests are capped small, by every route and every kind of body ----------


async def test_t1_an_anonymous_body_over_the_cap_is_refused_before_the_route_runs(
    app: FastAPI, client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: list[object] = []
    store = app.state.devices
    real = store.get_device

    async def spy(device_id: Any) -> Any:
        seen.append(device_id)
        return await real(device_id)

    monkeypatch.setattr(store, "get_device", spy)
    pad = "a" * BODY_LIMIT_ANONYMOUS
    body = json.dumps({"device_id": str(uuid4()), "refresh_token": pad}).encode()
    assert len(body) > BODY_LIMIT_ANONYMOUS
    response = await client.post("/v1/auth/refresh", content=body, headers=JSON_HEADERS)
    assert response.status_code == 413
    assert response.json() == {"detail": BODY_TOO_LARGE}
    assert "x-request-id" in response.headers
    assert seen == []  # the route (and so the store) never ran


async def test_t2_an_anonymous_stream_is_stopped_at_the_cap(
    client: httpx.AsyncClient,
) -> None:
    pulled = 0
    chunk = b"x" * 1024
    total_chunks = 10 * BODY_LIMIT_ANONYMOUS // 1024

    async def stream() -> AsyncIterator[bytes]:
        nonlocal pulled
        for _ in range(total_chunks):
            pulled += 1
            yield chunk

    response = await client.post("/v1/devices/pair", content=stream(), headers=JSON_HEADERS)
    assert response.status_code == 413  # not the 400 FastAPI makes of a body-read error
    assert pulled <= BODY_LIMIT_ANONYMOUS // 1024 + 2


async def test_t3_a_lying_content_length_cannot_buy_a_bigger_body(app: FastAPI) -> None:
    stream = Stream(2 * BODY_LIMIT_ANONYMOUS, chunk=1024)
    status, _, body = await call(
        app, "/v1/devices/pair", receive=stream, headers=JSON_HEADERS, content_length=10
    )
    assert status == 413
    assert json.loads(body) == {"detail": BODY_TOO_LARGE}
    assert stream.sent <= BODY_LIMIT_ANONYMOUS + 1024


@pytest.mark.parametrize("authorization", [None, "Bearer forged.jwt.value"])
async def test_t4_an_anonymous_client_never_gets_the_events_cap(
    client: httpx.AsyncClient, authorization: str | None
) -> None:
    headers = dict(JSON_HEADERS)
    if authorization is not None:
        headers["Authorization"] = authorization
    response = await client.post(
        "/v1/events", content=padded(BODY_LIMIT_ANONYMOUS + 1), headers=headers
    )
    assert response.status_code == 413
    assert response.json() == {"detail": BODY_TOO_LARGE}


def _b64(data: dict[str, Any]) -> str:
    raw = json.dumps(data, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _claims(kind: str = "web") -> dict[str, Any]:
    import time

    return {"sub": str(uuid4()), "kind": kind, "exp": int(time.time()) + 900, "uid": str(OWNER_ID)}


def wrong_secret_token() -> str:
    return jwt.encode(_claims(), "another-secret-that-is-long-enough-0123456789", algorithm="HS256")


def alg_none_token() -> str:
    """Built by hand: header, payload, and an empty signature."""
    return f"{_b64({'alg': 'none', 'typ': 'JWT'})}.{_b64(_claims())}."


@pytest.mark.parametrize("forged", [wrong_secret_token, alg_none_token], ids=["secret", "none"])
async def test_t4b_a_well_formed_token_we_did_not_sign_gets_the_anonymous_cap(
    client: httpx.AsyncClient, forged: Callable[[], str]
) -> None:
    response = await client.post(
        "/v1/events",
        content=padded(BODY_LIMIT_ANONYMOUS + 1),
        headers={**JSON_HEADERS, "Authorization": f"Bearer {forged()}"},
    )
    assert response.status_code == 413
    assert response.json() == {"detail": BODY_TOO_LARGE}


# --- T5, T6: signed-in requests --------------------------------------------------------------------


async def test_t5_an_expired_token_keeps_its_401(client: httpx.AsyncClient) -> None:
    """The web refreshes and replays on a 401 (`auth.ts`): it must not become a 413."""
    body = batch_bytes([event({"note": "x" * 10_000}), event({"note": "x" * 10_000})])
    assert BODY_LIMIT_ANONYMOUS < len(body) <= BODY_LIMIT_DEFAULT
    response = await client.post("/v1/events", content=body, headers=auth(ttl=-60))
    assert response.status_code == 401


async def test_t6_a_signed_in_request_has_the_default_cap(client: httpx.AsyncClient) -> None:
    response = await client.patch(
        "/v1/settings", content=padded(BODY_LIMIT_DEFAULT + 1), headers=auth("web")
    )
    assert response.status_code == 413
    assert response.json() == {"detail": BODY_TOO_LARGE}


async def test_t6_a_service_token_does_not_get_the_events_cap(client: httpx.AsyncClient) -> None:
    response = await client.post(
        "/v1/events", content=padded(BODY_LIMIT_DEFAULT + 1), headers=auth("service")
    )
    assert response.status_code == 413


async def test_t7_the_largest_legal_batch_fits_its_cap_and_is_accepted(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    events = [event(padded_payload(MAX_PAYLOAD_BYTES)) for _ in range(MAX_BATCH)]
    body = batch_bytes(events)
    assert len(body) <= BODY_LIMIT_EVENTS, (len(body), BODY_LIMIT_EVENTS)
    response = await client.post("/v1/events", content=body, headers=auth("web"))
    assert response.status_code == 200, response.text
    assert response.json() == {"accepted": MAX_BATCH, "duplicates": 0}


def test_t7b_the_events_cap_stays_small_enough_for_the_memory_bound() -> None:
    """D-119: one maximal body is parsed whole, at roughly 26 bytes of memory per byte of body.

    The real-path measure (SEC-1 step 6) peaked at 308.7 MB with the cap at 8.7 MB, over the 300 MB
    bound. At 100 events the cap is about 1.7 MB. A cap above 2 MiB is a return to that failure.
    """
    assert MAX_BATCH == 100
    assert BODY_LIMIT_EVENTS == MAX_BATCH * (MAX_PAYLOAD_BYTES + EVENT_ENVELOPE_BYTES) + 1024
    assert BODY_LIMIT_EVENTS <= 2 * 1024 * 1024, BODY_LIMIT_EVENTS


async def test_t11_the_bearer_scheme_is_matched_without_regard_to_case(
    client: httpx.AsyncClient,
) -> None:
    """The route accepts `bearer`; a stricter parse here would make it a 413."""
    body = batch_bytes([event({"note": "x" * 10_000}), event({"note": "x" * 10_000})])
    assert len(body) > BODY_LIMIT_ANONYMOUS
    headers = {**JSON_HEADERS, "Authorization": f"bearer {token('web')}"}
    response = await client.post("/v1/events", content=body, headers=headers)
    assert response.status_code == 200, response.text


# --- T9: where it sits in the stack ------------------------------------------------------------------


async def test_t9_a_refusal_carries_the_request_id_and_is_access_logged(
    client: httpx.AsyncClient, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO, logger="yawmi.access")
    response = await client.post(
        "/v1/auth/refresh", content=padded(BODY_LIMIT_ANONYMOUS + 1), headers=JSON_HEADERS
    )
    assert response.status_code == 413
    assert response.headers.get("cache-control") == "no-store"
    assert response.headers.get("x-request-id")
    assert response.headers.get("x-content-type-options") == "nosniff"
    lines = [r.getMessage() for r in caplog.records if r.name == "yawmi.access"]
    assert len(lines) == 1
    assert "-> 413" in lines[0]


# --- T10: the in-flight budget ---------------------------------------------------------------------


def source_headers() -> dict[str, str]:
    return auth("web")


async def test_t10a_a_second_large_body_that_does_not_fit_is_refused_at_once(app: FastAPI) -> None:
    size = BODY_INFLIGHT_BUDGET // 2 + 1
    first = Parked(size)
    holder = asyncio.create_task(
        call(app, "/v1/events", receive=first, headers=source_headers(), content_length=size)
    )
    await asyncio.wait_for(first.entered.wait(), 10)
    second = Stream(size)
    status, headers, body = await call(
        app, "/v1/events", receive=second, headers=source_headers(), content_length=size
    )
    assert status == 503
    assert json.loads(body) == {"detail": BODY_BUSY}
    assert headers.get("retry-after") == str(BODY_BUSY_RETRY_AFTER)
    assert second.calls == 0  # the body of the refused request was never read
    first.release.set()
    await asyncio.wait_for(holder, 10)
    third = Stream(size)
    status, _, _ = await call(
        app, "/v1/events", receive=third, headers=source_headers(), content_length=size
    )
    assert status != 503  # admitted (it is a 422 for a body that is not JSON)
    assert in_flight(app) == 0


async def test_t10b_the_reservation_is_released_on_every_exit(app: FastAPI) -> None:
    size = BODY_INFLIGHT_THRESHOLD + 1
    # a stream longer than its Content-Length: 413
    status, _, _ = await call(
        app,
        "/v1/events",
        receive=Stream(2 * size),
        headers=source_headers(),
        content_length=size,
    )
    assert status == 413
    assert in_flight(app) == 0

    # the client goes away mid-body
    disconnected = 0

    async def disconnect() -> dict[str, Any]:
        nonlocal disconnected
        disconnected += 1
        if disconnected == 1:
            return {"type": "http.request", "body": b"x" * 1024, "more_body": True}
        return {"type": "http.disconnect"}

    await call(app, "/v1/events", receive=disconnect, headers=source_headers(), content_length=size)
    assert in_flight(app) == 0

    # the app raises
    from yawmi.body_limit import BodyLimitMiddleware, ByteBudget

    async def boom(scope: Any, receive: Any, send: Any) -> None:
        raise RuntimeError("boom")

    budget = ByteBudget()
    fake = SimpleNamespace(state=SimpleNamespace(settings=make_settings(), body_budget=budget))
    middleware = BodyLimitMiddleware(boom)

    async def send(message: dict[str, Any]) -> None:
        pass

    scope = {
        "type": "http",
        "method": "POST",
        "path": "/v1/events",
        "headers": [
            (b"authorization", source_headers()["Authorization"].encode()),
            (b"content-length", str(size).encode()),
        ],
        "app": fake,
    }
    with pytest.raises(RuntimeError):
        await middleware(scope, Stream(size), send)
    assert budget.in_flight() == 0


async def test_t10c_an_unknown_length_reserves_the_whole_cap(app: FastAPI) -> None:
    first = Parked(BODY_INFLIGHT_THRESHOLD + 1024, first=BODY_INFLIGHT_THRESHOLD + 1)
    holder = asyncio.create_task(
        call(app, "/v1/events", receive=first, headers=source_headers())  # no Content-Length
    )
    await asyncio.wait_for(first.entered.wait(), 10)
    second = Stream(BODY_INFLIGHT_THRESHOLD + 1)
    status, _, _ = await call(
        app,
        "/v1/events",
        receive=second,
        headers=source_headers(),
        content_length=BODY_INFLIGHT_THRESHOLD + 1,
    )
    assert status == 503
    assert in_flight(app) == BODY_LIMIT_EVENTS
    first.release.set()
    await asyncio.wait_for(holder, 10)
    assert in_flight(app) == 0


async def test_t10d_small_batches_never_wait_on_the_budget(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    body = small_batch(100, 400)
    assert 40_000 < len(body) <= BODY_LIMIT_DEFAULT
    holder_stream = Parked(BODY_INFLIGHT_BUDGET)
    holder = asyncio.create_task(
        call(
            app,
            "/v1/events",
            receive=holder_stream,
            headers=source_headers(),
            content_length=BODY_INFLIGHT_BUDGET,  # the whole budget
        )
    )
    await asyncio.wait_for(holder_stream.entered.wait(), 10)
    response = await client.post("/v1/events", content=body, headers=source_headers())
    assert response.status_code == 200, response.text
    holder_stream.release.set()
    await asyncio.wait_for(holder, 20)


async def test_t10e_the_budget_refusal_of_a_stream_is_a_503_not_a_400(app: FastAPI) -> None:
    holder_stream = Parked(BODY_INFLIGHT_BUDGET)
    holder = asyncio.create_task(
        call(
            app,
            "/v1/events",
            receive=holder_stream,
            headers=source_headers(),
            content_length=BODY_INFLIGHT_BUDGET,
        )
    )
    await asyncio.wait_for(holder_stream.entered.wait(), 10)
    second = Stream(BODY_INFLIGHT_THRESHOLD + 4096)
    status, headers, body = await call(
        app, "/v1/events", receive=second, headers=source_headers()
    )  # no Content-Length: the stream passes the threshold
    assert status == 503
    assert json.loads(body) == {"detail": BODY_BUSY}
    assert headers.get("retry-after") == str(BODY_BUSY_RETRY_AFTER)
    assert in_flight(app) == BODY_INFLIGHT_BUDGET  # the refused stream reserved nothing
    holder_stream.release.set()
    await asyncio.wait_for(holder, 20)
    assert in_flight(app) == 0


# --- T12: the contract says so -----------------------------------------------------------------------


def test_t12_413_is_documented_on_every_operation_with_a_body(app: FastAPI) -> None:
    schema = app.openapi()
    missing: list[str] = []
    for path, item in schema["paths"].items():
        for method, operation in item.items():
            if "requestBody" not in operation:
                continue
            response = operation["responses"].get("413")
            ref = response["content"]["application/json"]["schema"]["$ref"] if response else None
            if ref != "#/components/schemas/ErrorDetail":
                missing.append(f"{method.upper()} {path}")
    assert missing == []
    busy = schema["paths"]["/v1/events"]["post"]["responses"]["503"]
    assert busy["headers"]["Retry-After"]
    assert app.openapi() is app.openapi()


# --- T8: every body route fits its cap -----------------------------------------------------------------
# A static upper bound, in bytes, of what the web can write for each request model with
# `JSON.stringify` (no escaping of non-ASCII or `/`; see `yawmi.limits`), computed from the OpenAPI
# schema. No valid request may be refused for its size, so the bound must fit the cap its route gets.
#
# Rules (a strict upper bound):
# * a string with `maxLength` is `maxLength * 6 + 2`: six bytes is the most `JSON.stringify` writes
#   for one code point (a control character or a lone surrogate is `\uXXXX`; anything else is at most
#   four bytes of UTF-8, and a quote or backslash is two);
# * a string with a `format` and no `maxLength`: uuid 38, date 12, date-time 40 (at most six fraction
#   digits and a `+hh:mm` offset);
# * a number is 24, a boolean 5, null 4; an enum or const is its longest value, quoted;
# * anyOf/oneOf is the largest branch; an array is `maxItems * (item + 1) + 2`; an object is the sum
#   over its properties of `len(key) + 4 + value`, plus 2.
# Anything without a bound fails the test unless it is in `UNBOUNDED`, with the fixed size it is
# given and the reason that size is safe.

UNBOUNDED: dict[tuple[str, str], tuple[int, str | None]] = {
    ("EventIn", "payload"): (MAX_PAYLOAD_BYTES, None),  # `_check_storable` caps it at this
    ("EventIn", "tz"): (64, None),  # only an IANA zone name is accepted (domain.days)
    ("FocusPlanIO", "start_time"): (7, r"^([01][0-9]|2[0-3]):[0-5][0-9]$"),
    ("FocusPlanPatch", "start_time"): (7, r"^([01][0-9]|2[0-3]):[0-5][0-9]$"),
    ("ReminderIO", "time"): (7, r"^([01][0-9]|2[0-3]):[0-5][0-9]$"),
    ("SettingsPatch", "late_notice_time"): (7, r"^([01][0-9]|2[0-3]):[0-5][0-9]$"),
    ("HabitIn", "outcome"): (12, r"^G-[0-9a-f]{8}$"),
    ("HabitPatch", "outcome"): (12, r"^G-[0-9a-f]{8}$"),
    # the only value the server accepts is one it issued: 43 characters (`auth.tokens.new_refresh`)
    ("RefreshRequest", "refresh_token"): (64, None),
}
FORMAT_SIZES = {"uuid": 38, "date": 12, "date-time": 40}


class Bounder:
    def __init__(self, schema: dict[str, Any]) -> None:
        self.components = schema["components"]["schemas"]
        self.unbounded: set[tuple[str, str]] = set()

    def resolve(self, node: dict[str, Any]) -> tuple[dict[str, Any], str | None]:
        if "$ref" in node:
            name = node["$ref"].rsplit("/", 1)[-1]
            return self.components[name], name
        return node, None

    def size(self, node: dict[str, Any], owner: str = "", prop: str = "") -> int:
        node, name = self.resolve(node)
        owner = name or owner
        if "anyOf" in node or "oneOf" in node:
            branches = node.get("anyOf") or node["oneOf"]
            return max(self.size(b, owner, prop) for b in branches)
        if "allOf" in node:
            return max(self.size(b, owner, prop) for b in node["allOf"])
        if "const" in node:
            return len(json.dumps(node["const"], ensure_ascii=False))
        if "enum" in node:
            return max(len(json.dumps(v, ensure_ascii=False)) for v in node["enum"])
        match node.get("type"):
            case "null":
                return 4
            case "boolean":
                return 5
            case "integer" | "number":
                return 24
            case "string":
                if "maxLength" in node:
                    return node["maxLength"] * 6 + 2
                if node.get("format") in FORMAT_SIZES:
                    return FORMAT_SIZES[node["format"]]
                return self.unbounded_leaf(owner, prop)
            case "array":
                if "maxItems" not in node:
                    return self.unbounded_leaf(owner, prop)
                return node["maxItems"] * (self.size(node["items"], owner, prop) + 1) + 2
            case "object":
                if node.get("additionalProperties") not in (None, False):
                    return self.unbounded_leaf(owner, prop)  # unknown keys: no bound by schema
                total = 2
                for key, child in node.get("properties", {}).items():
                    total += len(key) + 4 + self.size(child, owner, key)
                return total
        raise AssertionError(f"T8 does not know this schema: {owner}.{prop}: {node}")

    def unbounded_leaf(self, owner: str, prop: str) -> int:
        self.unbounded.add((owner, prop))
        assert (owner, prop) in UNBOUNDED, f"no bound for {owner}.{prop}: add one, or allow it here"
        return UNBOUNDED[owner, prop][0]


def body_operations() -> list[tuple[str, str, dict[str, Any]]]:
    schema = create_app().openapi()
    found = []
    for path, item in schema["paths"].items():
        for method, operation in item.items():
            if "requestBody" in operation:
                found.append((method.upper(), path, operation))
    return found


def signed_in(operation: dict[str, Any]) -> bool:
    """The route takes our own device token (`HTTPBearer`); `/v1/auth/session` takes Supabase's."""
    return any("HTTPBearer" in requirement for requirement in operation.get("security", []))


BOUNDS: dict[str, int] = {}


@pytest.mark.parametrize(
    ("method", "path", "operation"),
    body_operations(),
    ids=lambda v: v if isinstance(v, str) else "",
)
def test_t8_every_route_body_fits_the_cap_it_is_given(
    method: str, path: str, operation: dict[str, Any]
) -> None:
    schema = create_app().openapi()
    content = operation["requestBody"]["content"]["application/json"]["schema"]
    bound = Bounder(schema).size(content)
    BOUNDS[f"{method} {path}"] = bound
    if method == "POST" and path == "/v1/events":
        cap, which = BODY_LIMIT_EVENTS, "BODY_LIMIT_EVENTS"
    elif signed_in(operation):
        cap, which = BODY_LIMIT_DEFAULT, "BODY_LIMIT_DEFAULT"
    else:
        cap, which = BODY_LIMIT_ANONYMOUS, "BODY_LIMIT_ANONYMOUS"
    assert bound <= cap, f"{method} {path}: bound {bound} B > {which} {cap} B"
    print(f"T8 {method} {path}: bound {bound} B <= {which} {cap} B")


def test_t8_the_allow_list_names_what_it_relies_on() -> None:
    from yawmi.auth.tokens import new_refresh
    from yawmi.domain.days import is_valid_tz

    schema = create_app().openapi()["components"]["schemas"]
    for (owner, prop), (_, pattern) in UNBOUNDED.items():
        node = schema[owner]["properties"][prop]
        node = next((b for b in node.get("anyOf", [node]) if b.get("type") != "null"), node)
        if pattern is not None:
            assert node.get("pattern") == pattern, f"{owner}.{prop}: pattern changed"
    assert schema["EventIn"]["properties"]["payload"].get("additionalProperties") is True
    assert not is_valid_tz("Europe/" + "x" * 60)
    from yawmi.domain import days

    assert max(len(name) for name in days._known_zones()) <= 64
    assert len(new_refresh()[0]) == 43
