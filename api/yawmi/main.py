"""FastAPI application: app factory, lifespan, request-id/access-log middleware, health."""

import json
import logging
import re
import sys
import time
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel
from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from yawmi import __version__
from yawmi.alerts import alerts_for, error_rate_for
from yawmi.auth.deps import ERROR_HEADER, DeviceStore
from yawmi.auth.memory_store import InMemoryDeviceStore
from yawmi.auth.pg_store import AsyncpgDeviceStore
from yawmi.auth.session import KeyedGuard
from yawmi.auth.supabase import jwks_for
from yawmi.auth.users import AsyncpgUsersStore, InMemoryUsersStore, UsersStore
from yawmi.body_limit import BodyLimitMiddleware, ByteBudget, document_body_limit
from yawmi.caps import CapReached, cap_message
from yawmi.db.pool import create_pool, ping, set_pool
from yawmi.db.selfcheck import check_legacy_grants
from yawmi.error_tracking import capture, init_error_tracking
from yawmi.limits import MAX_PAIRING_FAILURES_GLOBAL
from yawmi.openapi_extra import install_extra_schemas
from yawmi.rate_limit import RateLimitMiddleware, document_rate_limit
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


error_log = logging.getLogger("yawmi.error")

SERVER_ERROR = "حدث خطأ في الخادم"
READY_TIMEOUT_SECONDS = 2.0
_UVICORN_TRACEBACK = "Exception in ASGI application"


class _WithholdExceptionText(logging.Filter):
    """uvicorn logs every unhandled exception with its traceback and message. A message can quote
    user text or a row value (a database error does), so that record keeps its place but loses the
    text: the structured line of `yawmi.error` is the record of the failure."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.msg, str) and record.msg.startswith(_UVICORN_TRACEBACK):
            record.msg = _UVICORN_TRACEBACK + " (details withheld; see the yawmi.error line)"
            record.args = ()
            record.exc_info = None
            record.exc_text = None
        return True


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
    # one JSON object a line on stderr for an unhandled exception, with nothing else in the line
    if not any(isinstance(h, _StderrHandler) for h in error_log.handlers):
        json_handler = _StderrHandler()
        json_handler.setFormatter(logging.Formatter("%(message)s"))
        error_log.addHandler(json_handler)
        error_log.propagate = False
    uvicorn_errors = logging.getLogger("uvicorn.error")
    if not any(isinstance(f, _WithholdExceptionText) for f in uvicorn_errors.filters):
        uvicorn_errors.addFilter(_WithholdExceptionText())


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


def _route_template(request: Request) -> str:
    """The matched route's path template (`/v1/habits/{code}`), never the raw path."""
    route = request.scope.get("route")
    if route is not None:
        return str(getattr(route, "path", ""))
    for candidate in request.app.router.routes:
        if candidate.matches(request.scope)[0].name == "FULL":
            return str(getattr(candidate, "path", ""))
    return ""


async def _unhandled(request: Request, exc: Exception) -> JSONResponse:
    """The answer to an exception no route handled: a generic 500, one structured log line, and the
    count behind the `error_rate` alert. The line holds the exception class, the route template, the
    status, the request id and the time; no body, query, header, cookie, user id or text of any
    kind, and never the exception's message."""
    request_id = (request.scope.get("state") or {}).get("request_id", "")
    error_log.error(
        json.dumps(
            {
                "event": "unhandled_exception",
                "exception": type(exc).__name__,
                "route": _route_template(request),
                "status": 500,
                "request_id": request_id,
                "time": datetime.now(UTC).isoformat(),
            },
            ensure_ascii=False,
        )
    )
    capture(exc)  # C-48: off unless YAWMI_ERROR_DSN_FILE is set; the class and stack only
    try:
        if error_rate_for(request.app).add():
            alerts_for(request.app).fire_soon("error_rate")
    except Exception:  # noqa: BLE001  # the answer must still go out
        error_log.error(json.dumps({"event": "error_rate_unavailable"}))
    # outside RequestIdMiddleware here (the server-error layer answers), so its headers are added
    return JSONResponse(
        {"detail": SERVER_ERROR},
        status_code=500,
        headers={
            "X-Request-Id": request_id,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
        },
    )


async def database_ready(app: FastAPI) -> bool:
    """Whether the database answers a `SELECT 1` within two seconds. A test or in-memory app has no
    database to ask: it is ready."""
    if not app.state.use_db:
        return True
    return await ping(READY_TIMEOUT_SECONDS)


def log_push_off(config: Settings) -> None:
    """Say once, at start, that settings turned push off and why (no value is logged)."""
    if config.push_off_reason is not None:
        logging.getLogger("yawmi").error("push is off: %s", config.push_off_reason)


@asynccontextmanager
async def _lifespan(app: FastAPI) -> AsyncIterator[None]:
    pool = None
    reminders = None
    if app.state.use_db:
        config: Settings = app.state.settings or load_settings()
        init_error_tracking(config)  # C-48: a no-op while YAWMI_ERROR_DSN_FILE is unset
        log_push_off(config)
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
    # the per-address limit sits outside the body limit (a refused request is never read) and
    # inside the request id (a 429 carries it and the security headers)
    app.add_middleware(RateLimitMiddleware)
    app.add_middleware(RequestIdMiddleware)
    app.add_exception_handler(Exception, _unhandled)
    app.add_exception_handler(RequestValidationError, _validation_error)  # type: ignore[arg-type]
    app.add_exception_handler(CapReached, _cap_reached)  # type: ignore[arg-type]
    include_all(app)
    install_extra_schemas(app)
    document_body_limit(app)
    document_rate_limit(app)

    @app.get("/v1/health/live", tags=["health"], summary="فحص الحياة (بلا مصادقة)")
    async def health_live() -> Live:
        return Live(ok=True)

    @app.get(
        "/v1/health/ready",
        tags=["health"],
        summary="فحص الجاهزية: هل تجيب القاعدة (بلا مصادقة، بلا بيانات)",
        response_model=Live,
        responses={503: {"model": Live, "description": "القاعدة لا تجيب"}},
    )
    async def health_ready(request: Request) -> Response:
        check = getattr(request.app.state, "ready_check", None)
        ready = await (check() if check is not None else database_ready(request.app))
        if ready:
            return JSONResponse({"ok": True})
        alerts_for(request.app).fire_soon("ready_failed")
        return JSONResponse({"ok": False}, status_code=503)

    return app


app = create_app()


def run() -> None:
    """Console entry point (`uv run yawmi-api`)."""
    import uvicorn

    uvicorn.run(
        app, host="0.0.0.0", port=8000
    )  # bind all interfaces: the container is fronted by a proxy
