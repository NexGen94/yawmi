"""Request-body caps and the in-flight budget of the server edge (SEC-1: F1, F39, F42).

FastAPI reads and parses a whole JSON body before any auth dependency runs, and neither Starlette
nor uvicorn caps it. `BodyLimitMiddleware` is the cap, in front of every route:

* It picks the cap before reading anything, by token and then by path: a request without an access
  token signed by us gets `BODY_LIMIT_ANONYMOUS`, whatever the path; a signed-in request gets
  `BODY_LIMIT_DEFAULT`, and only a signed-in source device posting events gets `BODY_LIMIT_EVENTS`.
  The signature is checked (expiry is not: an expired token still reaches its route and its 401).
* A declared `Content-Length` over the cap is answered 413 at once; a stream is counted as it is
  read and stopped at the cap, or at its declared length when that is smaller.
* A body above `BODY_INFLIGHT_THRESHOLD` first reserves its size from one process-wide byte budget,
  so only a bounded number of large bodies is ever parsed at once; one that does not fit gets 503.

Pure ASGI, never buffering the body. The 413 and the 503 of a stream are raised as Starlette's
`HTTPException` from the wrapped `receive`: FastAPI turns any other exception during the body read
into a 400, but re-raises this one, and `ExceptionMiddleware` renders it. Answers sent before the
app is called have the same body and headers.
"""

import logging
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from fastapi import FastAPI
from fastapi.security.utils import get_authorization_scheme_param
from starlette.datastructures import Headers
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from yawmi.auth.tokens import AccessClaims, AuthError, claims_ignoring_expiry
from yawmi.limits import (
    BODY_BUSY_RETRY_AFTER,
    BODY_INFLIGHT_BUDGET,
    BODY_INFLIGHT_THRESHOLD,
    BODY_LIMIT_ANONYMOUS,
    BODY_LIMIT_DEFAULT,
    BODY_LIMIT_EVENTS,
)
from yawmi.routes.events import SOURCE_KINDS
from yawmi.settings import Settings
from yawmi.settings import settings as load_settings

BODY_TOO_LARGE = "حجم الطلب أكبر من المسموح"
BODY_BUSY = "الخادم مشغول بطلبات كبيرة الآن، وتُعاد المحاولة بعد قليل"

EVENTS_PATH = "/v1/events"
ERROR_DETAIL_REF = "#/components/schemas/ErrorDetail"

log = logging.getLogger("yawmi.body_limit")


class ByteBudget:
    """Bytes of large bodies held at once. Synchronous: no `await` between the check and the count,
    so it is atomic under asyncio."""

    def __init__(self, capacity: int = BODY_INFLIGHT_BUDGET) -> None:
        self.capacity = capacity
        self._in_flight = 0

    def try_reserve(self, n: int) -> bool:
        """Reserve `n` bytes if they fit; `False` (nothing reserved) otherwise."""
        if self._in_flight + n > self.capacity:
            return False
        self._in_flight += n
        return True

    def release(self, n: int) -> None:
        self._in_flight = max(0, self._in_flight - n)

    def in_flight(self) -> int:
        return self._in_flight


def too_large() -> HTTPException:
    return HTTPException(status_code=413, detail=BODY_TOO_LARGE)


def busy() -> HTTPException:
    log.warning("large body refused: in-flight budget full")  # no sizes, no token
    return HTTPException(
        status_code=503, detail=BODY_BUSY, headers={"Retry-After": str(BODY_BUSY_RETRY_AFTER)}
    )


def _answer(exc: HTTPException) -> JSONResponse:
    """What `ExceptionMiddleware` renders for `exc`: the same body and headers."""
    return JSONResponse({"detail": exc.detail}, status_code=exc.status_code, headers=exc.headers)


def declared_length(headers: Headers) -> int | None:
    """The `Content-Length` as a number, or `None` when absent or not plain ASCII digits (`int()`
    would also take `+5`, `1_0` and spaces; the stream is counted either way)."""
    raw = headers.get("content-length")
    if raw is None or not (raw.isascii() and raw.isdigit()):
        return None
    return int(raw)


def _settings(scope: Scope) -> Settings:
    """The app's settings, else the process-wide ones: the rule of `auth.deps.get_settings`."""
    app = scope.get("app")
    injected: Settings | None = getattr(getattr(app, "state", None), "settings", None)
    return injected if injected is not None else load_settings()


def signed_in_claims(scope: Scope, headers: Headers) -> AccessClaims | None:
    """The claims of the Bearer token if it carries our signature, else `None`.

    Parsed as `HTTPBearer` parses it (`bearer` in any case, a non-empty token), so a request the
    route would accept is never cut down to the anonymous cap."""
    scheme, token = get_authorization_scheme_param(headers.get("authorization"))
    if scheme.lower() != "bearer" or not token:
        return None
    try:
        return claims_ignoring_expiry(token, _settings(scope).jwt_secret.get_secret_value())
    except AuthError:
        return None


def cap_for(scope: Scope, headers: Headers) -> int:
    claims = signed_in_claims(scope, headers)
    if claims is None:
        return BODY_LIMIT_ANONYMOUS
    if scope["method"] == "POST" and scope["path"] == EVENTS_PATH and claims.kind in SOURCE_KINDS:
        return BODY_LIMIT_EVENTS
    return BODY_LIMIT_DEFAULT


@dataclass
class _Counted:
    """What one request has read, and what it holds from the budget."""

    received: int = 0
    reserved: int = 0


class BodyLimitMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = Headers(scope=scope)
        cap = cap_for(scope, headers)
        declared = declared_length(headers)
        if declared is not None and declared > cap:
            await _answer(too_large())(scope, receive, send)
            return
        budget = _budget(scope)
        state = _Counted()
        if declared is not None and declared > BODY_INFLIGHT_THRESHOLD:
            if not budget.try_reserve(declared):
                await _answer(busy())(scope, receive, send)
                return
            state.reserved = declared

        async def counted_receive() -> Message:
            message = await receive()
            if message["type"] != "http.request":
                return message
            state.received += len(message.get("body", b""))
            if state.received > cap or (declared is not None and state.received > declared):
                raise too_large()
            if declared is None and not state.reserved and state.received > BODY_INFLIGHT_THRESHOLD:
                # no usable length: hold the request's whole cap, the most it can still send
                if not budget.try_reserve(cap):
                    raise busy()
                state.reserved = cap
            return message

        try:
            await self.app(scope, counted_receive, send)
        finally:
            # after the app has answered (the parse is over by then), whatever way it ended
            budget.release(state.reserved)


def _budget(scope: Scope) -> ByteBudget:
    state = scope["app"].state
    budget: ByteBudget | None = getattr(state, "body_budget", None)
    if budget is None:
        budget = state.body_budget = ByteBudget()
    return budget


def document_body_limit(app: FastAPI) -> None:
    """Wrap `app.openapi` so the contract says what the middleware can answer: 413 on every
    operation with a request body, and 503 with `Retry-After` on `POST /v1/events`.

    One helper, not route by route: the middleware sits in front of all of them. Explicit entries
    are never overwritten (`setdefault`)."""
    inner: Callable[[], dict[str, Any]] = app.openapi

    def custom_openapi() -> dict[str, Any]:
        if app.openapi_schema is not None:
            return app.openapi_schema
        schema = inner()
        for path, item in schema["paths"].items():
            for method, operation in item.items():
                if "requestBody" not in operation:
                    continue
                responses = operation.setdefault("responses", {})
                responses.setdefault("413", _documented(BODY_TOO_LARGE))
                if path == EVENTS_PATH and method == "post":
                    busy_response = _documented(BODY_BUSY)
                    busy_response["headers"] = {
                        "Retry-After": {
                            "description": "الثواني التي تُنتظر قبل إعادة المحاولة",
                            "schema": {"type": "integer"},
                        }
                    }
                    responses.setdefault("503", busy_response)
        app.openapi_schema = schema
        return schema

    app.openapi = custom_openapi  # type: ignore[method-assign]


def _documented(description: str) -> dict[str, Any]:
    return {
        "description": description,
        "content": {"application/json": {"schema": {"$ref": ERROR_DETAIL_REF}}},
    }
