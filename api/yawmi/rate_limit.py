"""Global rate limits that protect the shared server (W16, D.2).

Two limits, both process-wide and in memory, both over a one-minute window, both complementing
Traefik's per-address limit (which stays the first line, in front of this):

* per client address, in an ASGI middleware before routing: `client_address()` (the ASGI client
  uvicorn reports, an IPv6 address cut to its /64; `X-Forwarded-For` is applied by uvicorn only
  from the proxies it is told to trust, and never read here);
* per user, where the user is verified (`check_user_limit`, called by `current_tenant` once the
  device and the user are known): never from a token claim, so a forged claim costs the victim
  nothing.

A refusal is 429 with `Retry-After` and a neutral Arabic message. Exactly `GET /v1/health/live` and
`GET /v1/health/ready` are exempt from both; the health-data ingest under `/v1/health/` is not.
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from fastapi import FastAPI, Request
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from yawmi.auth.session import KeyedGuard, client_address
from yawmi.limits import RATE_WINDOW_SECONDS
from yawmi.settings import Settings
from yawmi.settings import settings as load_settings

RATE_LIMITED = "طلبات كثيرة في وقت قصير؛ تُعاد المحاولة بعد قليل"
EXEMPT = frozenset({("GET", "/v1/health/live"), ("GET", "/v1/health/ready")})
ERROR_DETAIL_REF = "#/components/schemas/ErrorDetail"


@dataclass
class RateLimits:
    ip: KeyedGuard
    user: KeyedGuard


def _settings(app: FastAPI) -> Settings:
    injected: Settings | None = getattr(app.state, "settings", None)
    return injected if injected is not None else load_settings()


def limits_for(app: FastAPI) -> RateLimits:
    """The app's two guards, built on first use from its settings (the app is built at import time,
    before any environment is read)."""
    existing: RateLimits | None = getattr(app.state, "rate_limits", None)
    if existing is None:
        config = _settings(app)
        existing = app.state.rate_limits = RateLimits(
            ip=KeyedGuard(limit=config.rate_ip_per_min, window=RATE_WINDOW_SECONDS),
            user=KeyedGuard(limit=config.rate_user_per_min, window=RATE_WINDOW_SECONDS),
        )
    return existing


def _refusal(retry_after: int) -> HTTPException:
    return HTTPException(
        status_code=429, detail=RATE_LIMITED, headers={"Retry-After": str(retry_after)}
    )


class RateLimitMiddleware:
    """The per-address limit, in front of routing (and so in front of the body limit)."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or (scope["method"], scope["path"]) in EXEMPT:
            await self.app(scope, receive, send)
            return
        limits = limits_for(scope["app"])
        key = client_address(Request(scope))
        if not limits.ip.try_acquire(key):
            refusal = _refusal(limits.ip.retry_after(key))
            response = JSONResponse(
                {"detail": refusal.detail}, status_code=429, headers=refusal.headers
            )
            await response(scope, receive, send)
            return
        await self.app(scope, receive, send)


def check_user_limit(request: Request, user_id: UUID) -> None:
    """Count one request of the verified `user_id`; raise 429 over the limit."""
    limits = limits_for(request.app)
    key = str(user_id)
    if not limits.user.try_acquire(key):
        raise _refusal(limits.user.retry_after(key))


def document_rate_limit(app: FastAPI) -> None:
    """Wrap `app.openapi` so the contract says every operation but the two probes can answer 429
    with `Retry-After`. Explicit entries (the AI limiter's own 429) are never overwritten."""
    inner: Callable[[], dict[str, Any]] = app.openapi

    def custom_openapi() -> dict[str, Any]:
        schema = inner()
        for path, item in schema["paths"].items():
            for method, operation in item.items():
                if (method.upper(), path) in EXEMPT:
                    continue
                operation.setdefault("responses", {}).setdefault(
                    "429",
                    {
                        "description": RATE_LIMITED,
                        "headers": {
                            "Retry-After": {
                                "description": "الثواني التي تُنتظر قبل إعادة المحاولة",
                                "schema": {"type": "integer"},
                            }
                        },
                        "content": {"application/json": {"schema": {"$ref": ERROR_DETAIL_REF}}},
                    },
                )
        app.openapi_schema = schema
        return schema

    app.openapi = custom_openapi  # type: ignore[method-assign]
