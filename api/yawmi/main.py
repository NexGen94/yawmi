"""FastAPI application: app factory, lifespan, request-id/access-log middleware, health."""

import logging
import re
import sys
import time
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from yawmi import __version__
from yawmi.auth.deps import ERROR_HEADER, DeviceStore
from yawmi.auth.memory_store import InMemoryDeviceStore
from yawmi.auth.pg_store import AsyncpgDeviceStore
from yawmi.auth.session import KeyedGuard
from yawmi.auth.supabase import jwks_for
from yawmi.auth.users import AsyncpgUsersStore, InMemoryUsersStore, UsersStore
from yawmi.body_limit import BodyLimitMiddleware, ByteBudget, document_body_limit
from yawmi.caps import CapReached, cap_message
from yawmi.db.pool import create_pool, set_pool
from yawmi.db.selfcheck import check_legacy_grants
from yawmi.limits import MAX_PAIRING_FAILURES_GLOBAL
from yawmi.openapi_extra import install_extra_schemas
from yawmi.routes import include_all
from yawmi.settings import Settings
from yawmi.settings import settings as load_settings

access_log = logging.getLogger("yawmi.access")

LOG_FORMAT = "%(asctime)s %(levelname)s %(name)s %(message)s"


class _StderrHandler(logging.StreamHandler):  # type: ignore[type-arg]
    """A stream handler bound to whatever `sys.stderr` is when a record is written.

    uvicorn and pytest may replace `sys.stderr` after the app is built; a plain `StreamHandler`
    would keep writing to the stream it saw first.
    """

    def __init__(self) -> None:
        super().__init__(sys.stderr)

    @property  # type: ignore[override]
    def stream(self) -> object:
        return sys.stderr

    @stream.setter
    def stream(self, _value: object) -> None:
        pass


def configure_logging() -> None:
    """Switch the `yawmi` loggers on: INFO, one stderr handler, time and level in each line.

    uvicorn's logging config sets up only the `uvicorn*` loggers, so without this the access
    line (`yawmi.access`), `yawmi.ai` and `yawmi.push` inherit the root level WARNING and every
    INFO line is dropped. Idempotent: building several apps adds one handler, not several.
    Records still propagate to the root logger, which has no handler in production.
    """
    logger = logging.getLogger("yawmi")
    logger.setLevel(logging.INFO)
    if not any(isinstance(h, _StderrHandler) for h in logger.handlers):
        handler = _StderrHandler()
        handler.setFormatter(logging.Formatter(LOG_FORMAT))
        logger.addHandler(handler)


_REQUEST_ID = re.compile(r"[A-Za-z0-9._-]{1,64}")


def printable(text: str) -> str:
    """`text` with every non-printable character replaced by `?`.

    `scope["path"]` is percent-decoded, so a request for `/x%0Afake` carries a real newline: logged
    as is, it would forge a second log line. `str.isprintable` is false for all control characters
    and for the Unicode line/paragraph separators, so it covers more than line feeds.
    """
    return text if text.isprintable() else "".join(c if c.isprintable() else "?" for c in text)


class RequestIdMiddleware:
    """Tag every response with `X-Request-Id` and write one access-log line per request.

    The line carries method, path, status, duration and request id: never query strings,
    headers, cookies or bodies (request bodies are not logged anywhere). The path is logged with
    its non-printable characters neutralised (see `printable`), so it cannot forge log lines.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        incoming = Headers(scope=scope).get("x-request-id")
        # Echo a client id only when it is short and safe to log; otherwise mint our own.
        request_id = incoming if incoming and _REQUEST_ID.fullmatch(incoming) else str(uuid.uuid4())
        scope.setdefault("state", {})["request_id"] = request_id
        status = 500
        started = time.perf_counter()

        async def send_with_request_id(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                message.setdefault("headers", [])
                headers = MutableHeaders(scope=message)
                headers["X-Request-Id"] = request_id
                # Traefik sends /v1 straight here, past nginx: every answer is private user data
                # (journal, mood, events), so nothing is cached, sniffed or leaks a Referer.
                headers.setdefault("Cache-Control", "no-store")
                headers["X-Content-Type-Options"] = "nosniff"
                headers["Referrer-Policy"] = "no-referrer"
            await send(message)

        try:
            await self.app(scope, receive, send_with_request_id)
        finally:
            elapsed_ms = (time.perf_counter() - started) * 1000
            access_log.info(
                "%s %s -> %s %.1fms id=%s",
                scope["method"],
                printable(scope["path"]),
                status,
                elapsed_ms,
                request_id,
            )


class Live(BaseModel):
    ok: bool


async def _validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
    """Arabic summary plus where/what failed; the offending input is never echoed back."""
    errors = [{"loc": list(error["loc"]), "type": error["type"]} for error in exc.errors()]
    return JSONResponse(status_code=422, content={"detail": "طلب غير صالح", "errors": errors})


async def _cap_reached(_: Request, exc: CapReached) -> JSONResponse:
    """A per-user cap (`yawmi.caps`): 409 with an Arabic `detail` and `X-Yawmi-Error: <x>_limit`."""
    return JSONResponse(
        status_code=409,
        content={"detail": cap_message(exc.resource, exc.limit, noun=exc.noun)},
        headers={ERROR_HEADER: f"{exc.resource}_limit"},
    )


@asynccontextmanager
async def _lifespan(app: FastAPI) -> AsyncIterator[None]:
    pool = None
    reminders = None
    if app.state.use_db:
        config: Settings = app.state.settings or load_settings()
        if app.state.jwks is None:
            app.state.jwks = jwks_for(config)  # one key cache for the process
        if config.database_url:
            pool = await create_pool(config.database_url)
            set_pool(pool)
            await check_legacy_grants(pool)  # logs an error, never stops the start (selfcheck)
            app.state.devices = AsyncpgDeviceStore(pool)
            app.state.users = AsyncpgUsersStore(pool)
            if config.push_enabled:
                # imported here so that with push off pywebpush and aiohttp are never loaded
                from yawmi.push.scheduler import start_reminders

                try:
                    reminders = app.state.reminder_loop = start_reminders(pool, config)
                except Exception:
                    set_pool(None)
                    await pool.close()
                    raise
    try:
        yield
    finally:
        if reminders is not None:
            await reminders.stop()
        if pool is not None:
            set_pool(None)
            await pool.close()


def create_app(
    *,
    settings: Settings | None = None,
    devices: DeviceStore | None = None,
    users: UsersStore | None = None,
) -> FastAPI:
    """Build the app.

    Production calls it with no arguments: settings come from `YAWMI_*` at startup and the
    lifespan opens the Postgres pool. Tests pass `settings` and an in-memory `devices` store,
    which also switches `app.state.use_db` off so no database is ever touched; without `users`
    they get an in-memory users store holding the owner (and handing over that device store's
    rows on an owner claim).
    """
    configure_logging()
    # No /docs, /redoc or /openapi.json on the running API: peers on the shared Docker networks
    # must not browse it. The contract is `openapi/openapi.json` (tools/export_openapi.py calls
    # `app.openapi()`, which does not need the route).
    app = FastAPI(
        title="yawmi-api",
        version=__version__,
        lifespan=_lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.state.settings = settings
    app.state.devices = devices
    if users is None and devices is not None:
        users = InMemoryUsersStore(
            devices=devices if isinstance(devices, InMemoryDeviceStore) else None
        )
    app.state.users = users
    app.state.jwks = None  # the lifespan (or the first exchange) builds it; tests inject one
    app.state.use_db = devices is None
    app.state.body_budget = ByteBudget()
    app.state.pairing_guard_global = KeyedGuard(limit=MAX_PAIRING_FAILURES_GLOBAL)
    # added first, so it sits inside `RequestIdMiddleware` (Starlette inserts each at the front):
    # a 413 or 503 then carries the request id and the security headers, and is access-logged
    app.add_middleware(BodyLimitMiddleware)
    app.add_middleware(RequestIdMiddleware)
    app.add_exception_handler(RequestValidationError, _validation_error)  # type: ignore[arg-type]
    app.add_exception_handler(CapReached, _cap_reached)  # type: ignore[arg-type]
    include_all(app)
    install_extra_schemas(app)
    document_body_limit(app)

    @app.get("/v1/health/live", tags=["health"], summary="فحص الحياة (بلا مصادقة)")
    async def health_live() -> Live:
        return Live(ok=True)

    return app


app = create_app()


def run() -> None:
    """Console entry point (`uv run yawmi-api`)."""
    import uvicorn

    uvicorn.run(
        app, host="0.0.0.0", port=8000
    )  # bind all interfaces: the container is fronted by a proxy
