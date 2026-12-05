"""Shared error bodies and OpenAPI response entries, imported by every route module.

Two shapes exist, and only two:

* `ErrorDetail` `{"detail": "<Arabic>"}` for 400/401/403/404/409.
* `ValidationErrorBody` `{"detail": "طلب غير صالح", "errors": [{"loc": [...], "type": "<code>"}]}`
  for every 422; the handler that writes it is `yawmi.main._validation_error`. The offending
  input is never echoed back.

Route modules import these from here, never from one another, so no route module depends on
another one's internals.
"""

from typing import Any

from pydantic import BaseModel


class ErrorDetail(BaseModel):
    detail: str


class ValidationErrorItem(BaseModel):
    loc: list[str | int]
    type: str


class ValidationErrorBody(BaseModel):
    detail: str
    errors: list[ValidationErrorItem]


def validation_response(description: str = "طلب غير صالح") -> dict[str, Any]:
    """The 422 entry for `responses=`: documents the app's real 422 body, not FastAPI's."""
    return {"model": ValidationErrorBody, "description": description}


UNAUTHORIZED: dict[int | str, dict[str, Any]] = {
    401: {"model": ErrorDetail, "description": "غير مصرّح"},
}
FORBIDDEN: dict[int | str, dict[str, Any]] = {
    403: {"model": ErrorDetail, "description": "غير مسموح"},
}
INVALID: dict[int | str, dict[str, Any]] = {422: validation_response()}


def cap_response(resource: str, existing: str | None = None) -> dict[int | str, dict[str, Any]]:
    """The 409 entry of a route that creates a capped row (`yawmi.caps`).

    A route that already has a 409 (a name conflict, a system habit) passes its description as
    `existing`, and the two are joined in one entry.
    """
    cap = (
        f"بلغ الحساب حدّ العدد الأقصى؛ الترويسة `X-Yawmi-Error: {resource}_limit` "
        "تميّزه عن غيره من حالات 409"
    )
    description = cap if existing is None else f"{existing}، أو {cap}"
    return {409: {"model": ErrorDetail, "description": description}}
