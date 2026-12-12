"""C-48: unhandled exceptions to Sentry, off unless `YAWMI_ERROR_DSN_FILE` names the DSN's file.

Off (the default) nothing is imported or sent. On, the SDK runs with no integration that reads a
request: `yawmi.main._unhandled` hands it the exception itself, and the event carries the
exception class and the stack, never a body, header, cookie, query, user, local variable or the
exception's message (the same rule as the `yawmi.error` log line). `scrub` is the last guard: it
drops those parts of any event and blanks every e-mail address left in it.
"""

import re
from typing import Any

from yawmi import __version__
from yawmi.settings import Settings

# The SDK's own collection, at its narrowest (sentry-sdk 3: `data_collection` replaced
# `send_default_pii`, and its defaults collect user identity, bodies and local variables).
DATA_COLLECTION: dict[str, Any] = {
    "user_info": False,
    "cookies": {"mode": "off"},
    "http_headers": {"request": {"mode": "off"}, "response": {"mode": "off"}},
    "http_bodies": [],
    "url_query_params": {"mode": "off"},
    "graphql": {"document": False, "variables": False},
    "gen_ai": {"inputs": False, "outputs": False},
    "mcp": {"inputs": False, "outputs": False},
    "database_query_data": False,
    "queues": False,
    "stack_frame_variables": False,
}

# Parts of an event that can hold what a person sent or who they are.
_DROPPED = ("request", "user", "breadcrumbs", "extra", "tags", "logentry", "message")
_EMAIL = re.compile(r"[^\s@\"'<>]+@[^\s@\"'<>]+\.[^\s@\"'<>]+")
_EMAIL_MASK = "[email]"

_enabled = False


def _blank_emails(value: Any) -> Any:
    if isinstance(value, str):
        return _EMAIL.sub(_EMAIL_MASK, value)
    if isinstance(value, dict):
        return {key: _blank_emails(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_blank_emails(item) for item in value]
    return value


def scrub(event: dict[str, Any], _hint: dict[str, Any] | None = None) -> dict[str, Any]:
    """The event without request, user, breadcrumbs, extras, tags or messages, with every exception
    message and frame variable removed and every e-mail address left anywhere blanked."""
    for key in _DROPPED:
        event.pop(key, None)
    for exception in (event.get("exception") or {}).get("values") or []:
        exception.pop("value", None)
        for frame in (exception.get("stacktrace") or {}).get("frames") or []:
            frame.pop("vars", None)
    return _blank_emails(event)


def init_error_tracking(config: Settings) -> bool:
    """Start the SDK when `error_dsn_file` is set; whether it started. A set file that cannot be read
    or is empty stops the start: a tracker that quietly sends nothing would look switched on."""
    global _enabled
    if config.error_dsn_file is None:
        return False
    try:
        dsn = config.error_dsn_file.read_text(encoding="utf-8").strip()
    except OSError as exc:
        raise RuntimeError("YAWMI_ERROR_DSN_FILE is set but the file cannot be read") from exc
    if not dsn:
        raise RuntimeError("YAWMI_ERROR_DSN_FILE is set but the file is empty")

    import sentry_sdk
    from sentry_sdk.integrations.atexit import AtexitIntegration
    from sentry_sdk.integrations.dedupe import DedupeIntegration

    sentry_sdk.init(
        dsn=dsn,
        release=f"yawmi-api@{__version__}",
        server_name="yawmi-api",  # never the host's own name
        default_integrations=False,  # no logging, request or framework hooks
        integrations=[AtexitIntegration(), DedupeIntegration()],
        data_collection=DATA_COLLECTION,
        max_request_body_size="never",
        max_breadcrumbs=0,
        traces_sample_rate=0.0,
        before_send=scrub,
    )
    _enabled = True
    return True


def capture(exc: BaseException) -> None:
    """Send `exc` when tracking is on; never raises (the 500 answer must still go out)."""
    if not _enabled:
        return
    try:
        import sentry_sdk

        sentry_sdk.capture_exception(exc)
    except Exception:  # noqa: BLE001, S110  # a tracker failure must not change the answer
        pass
