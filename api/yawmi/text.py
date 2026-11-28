"""Text that Postgres can store: no NUL character and no lone surrogate.

Python's JSON parser turns the escapes `\\u0000` and `\\ud800` into real characters. Neither can be
written to a `text` column (NUL is refused by Postgres, a lone surrogate cannot be UTF-8
encoded), so without a check they surface as a driver error, a 500, at insert time. Request
models refuse them at the door instead, as a 422 of type `text_invalid`.
"""

import unicodedata
from typing import Annotated

from pydantic import AfterValidator, BeforeValidator, Field, StringConstraints
from pydantic_core import PydanticCustomError

TEXT_INVALID = "النص يحوي محرفاً لا يمكن حفظه"
PAYLOAD_TEXT_INVALID = "نص الحمولة غير صالح"


def is_storable(text: str) -> bool:
    """`True` when `text` is valid UTF-8 text without NUL."""
    if "\x00" in text:
        return False
    try:
        text.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True


def check_text(
    value: object, code: str = "payload_text_invalid", message: str = PAYLOAD_TEXT_INVALID
) -> None:
    """Refuse NUL and lone surrogates anywhere in `value`, raising `PydanticCustomError(code)`.

    Walks dicts (keys and values) and lists of any depth; other values are ignored. The walk
    is iterative so a deeply nested value cannot exhaust the interpreter stack. Events pass
    `payload_text_invalid` (the default); the pair and AI routes use `text_invalid`.
    """
    stack: list[object] = [value]
    while stack:
        item = stack.pop()
        if isinstance(item, dict):
            for key, inner in item.items():
                stack.append(key)
                stack.append(inner)
        elif isinstance(item, list):
            stack.extend(item)
        elif isinstance(item, str) and not is_storable(item):
            raise PydanticCustomError(code, message)


def _storable(text: str) -> str:
    if not is_storable(text):
        raise PydanticCustomError("text_invalid", TEXT_INVALID)
    return text


StorableText = Annotated[str, AfterValidator(_storable)]
"""A `str` field that refuses NUL and lone surrogates with a 422 (`text_invalid`)."""


def _storable_first(value: object) -> object:
    return _storable(value) if isinstance(value, str) else value


def _note_or_none(text: str) -> str | None:
    """Keep non-blank note text verbatim; turn empty or whitespace-only text into `None`."""
    return text if text.strip() else None


NoteText = Annotated[
    str,
    Field(max_length=500),
    AfterValidator(_note_or_none),
    BeforeValidator(_storable_first),
]
"""An optional note up to 500 characters; blank text becomes `None`."""


# A device name is shown to the operator (`yawmi-admin devices`) and to the user: no control
# character (C0, C1: line breaks, tabs, terminal escape sequences), no format character
# (bidirectional overrides and isolates, zero-width marks), no line or paragraph separator,
# no surrogate or private-use character. Letters of every script, digits, punctuation, symbols
# and ordinary spaces pass.
_NOT_IN_A_NAME = frozenset({"Cc", "Cf", "Cs", "Co", "Zl", "Zp"})
NAME_INVALID = "الاسم يحوي محرف تحكّم أو تنسيق غير مسموح"


def is_plain_name(text: str) -> bool:
    return not any(unicodedata.category(c) in _NOT_IN_A_NAME for c in text)


def _plain_name(value: str) -> str:
    if not is_plain_name(value):
        raise PydanticCustomError("name_invalid", NAME_INVALID)
    return value


# The last metadata runs first: NUL and lone surrogates are refused as `text_invalid` before the
# string is stripped, then the length is checked, then the characters.
DeviceName = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=100),
    AfterValidator(_plain_name),
    BeforeValidator(_storable_first),
]
"""A device's name: storable (`text_invalid`), stripped, 1 to 100 characters, and refused
(422 `name_invalid`) with any control, format or separator character."""
