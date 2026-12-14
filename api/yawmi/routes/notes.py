"""The notes thread (V2-P7, D-158): `GET`, `POST /v1/notes` and `PATCH`, `DELETE /v1/notes/{note_id}`.

Dated notes a person writes on one of their tasks or habits, oldest first. A create carries an id
from the client (UUIDv7): a replay of the same id returns the stored note with 200 and adds
nothing, and an id already used on another item is a 409. The text can be changed for
`limits.NOTE_EDIT_HOURS` from its creation on the server clock (then 409); a delete is soft and
final. Another person's item or note, or one that does not exist, is the same 404. Up to
`limits.MAX_NOTES_PER_ITEM` notes per item (409 `item_note_limit`) and `limits.MAX_NOTES_TOTAL` per
person (409 `note_limit`). No note text is ever logged.
Device tokens only (`service` tokens get 403). This module is discovered automatically.
"""

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from pydantic_core import PydanticCustomError

from yawmi import limits
from yawmi.auth.deps import USER_KINDS, require_kind
from yawmi.auth.tenant import TenantDep
from yawmi.db.tenant import scoped, tenant_db
from yawmi.errors import FORBIDDEN, INVALID, UNAUTHORIZED, ErrorDetail, cap_response
from yawmi.events import models as event_models
from yawmi.notes.models import (
    EDIT_CLOSED,
    ITEM_NOT_FOUND,
    NOTE_ID_TAKEN,
    NOTE_NOT_FOUND,
    EditClosed,
    ItemKey,
    ItemKind,
    ItemNotFound,
    NoteIdTaken,
    NoteIn,
    NoteList,
    NoteNotFound,
    NoteOut,
    NotePatch,
    item_key,
)
from yawmi.notes.store import AsyncpgNoteStore, NoteStore
from yawmi.paging import decode_cursor, encode_cursor, parse_instant, parse_uuid

router = APIRouter(
    prefix="/v1",
    tags=["notes"],
    dependencies=[Depends(require_kind(*USER_KINDS))],
    responses={**UNAUTHORIZED, **FORBIDDEN},
)


def get_note_store(request: Request, tenant: TenantDep) -> NoteStore:
    """The store injected into the app (tests), else Postgres over the tenant's pool."""
    injected: NoteStore | None = scoped(getattr(request.app.state, "item_notes", None), tenant)
    return injected if injected is not None else AsyncpgNoteStore(tenant_db(tenant))


NoteStoreDep = Annotated[NoteStore, Depends(get_note_store)]


def _gone(detail: str) -> dict[int | str, dict[str, Any]]:
    return {404: {"model": ErrorDetail, "description": detail}}


def _conflict(detail: str) -> dict[int | str, dict[str, Any]]:
    return {409: {"model": ErrorDetail, "description": detail}}


def _item_query(kind: ItemKind, item: str) -> str:
    try:
        return item_key(kind, item)
    except PydanticCustomError:
        raise RequestValidationError(
            [{"loc": ("query", "item"), "type": "item_invalid", "msg": "invalid item"}]
        ) from None


@router.get(
    "/notes",
    summary="سلسلة ملاحظات مهمة أو عادة، الأقدم أولاً، بصفحات",
    responses=INVALID,
)
async def list_notes(
    store: NoteStoreDep,
    kind: Annotated[ItemKind, Query(description="نوع العنصر")],
    item: Annotated[ItemKey, Query(description="مفتاح العنصر")],
    limit: Annotated[
        int, Query(ge=1, le=limits.LIST_PAGE_MAX, description="أكبر عدد في الصفحة")
    ] = limits.LIST_PAGE_DEFAULT,
    cursor: Annotated[
        str | None, Query(max_length=512, description="`next_cursor` من الصفحة السابقة")
    ] = None,
) -> NoteList:
    key = _item_query(kind, item)
    after = None
    if cursor is not None:
        started, note_id = decode_cursor(cursor, (str, str))
        after = (parse_instant(started), parse_uuid(note_id))
    page = await store.thread(kind, key, limit, after)
    return NoteList(
        items=[n.out() for n in page.items],
        next_cursor=None if page.next_key is None else encode_cursor(page.next_key),
    )


@router.post(
    "/notes",
    status_code=201,
    summary="إضافة ملاحظة (تكرار المعرّف نفسه يعيد المحفوظة بـ200)",
    responses={
        200: {"model": NoteOut, "description": "الملاحظة محفوظة من قبل بهذا المعرّف"},
        **_gone(ITEM_NOT_FOUND),
        **cap_response(
            "item_note",
            f"{NOTE_ID_TAKEN} (`X-Yawmi-Error: note_id_taken`)، أو بلغ الحساب حدّ الملاحظات"
            " كلها (`X-Yawmi-Error: note_limit`)",
        ),
        **INVALID,
    },
)
async def create_note(note: NoteIn, store: NoteStoreDep, response: Response) -> NoteOut:
    try:
        stored, created = await store.create(
            note.id, note.kind, note.item, note.body, event_models.server_now()
        )
    except ItemNotFound:
        raise HTTPException(status_code=404, detail=ITEM_NOT_FOUND) from None
    except NoteIdTaken:
        raise HTTPException(
            status_code=409, detail=NOTE_ID_TAKEN, headers={"X-Yawmi-Error": "note_id_taken"}
        ) from None
    if not created:
        response.status_code = 200
    return stored.out()


@router.patch(
    "/notes/{note_id}",
    summary="تعديل نص ملاحظة خلال مدة التعديل",
    responses={**_gone(NOTE_NOT_FOUND), **_conflict(EDIT_CLOSED), **INVALID},
)
async def edit_note(note_id: UUID, patch: NotePatch, store: NoteStoreDep) -> NoteOut:
    try:
        stored = await store.edit(note_id, patch.body, event_models.server_now())
    except NoteNotFound:
        raise HTTPException(status_code=404, detail=NOTE_NOT_FOUND) from None
    except EditClosed:
        raise HTTPException(status_code=409, detail=EDIT_CLOSED) from None
    return stored.out()


@router.delete(
    "/notes/{note_id}",
    status_code=204,
    summary="حذف ملاحظة (حذف ناعم يمسح نصها، ولا تعود)",
    responses={**_gone(NOTE_NOT_FOUND), **INVALID},
)
async def delete_note(note_id: UUID, store: NoteStoreDep) -> Response:
    try:
        await store.delete(note_id, event_models.server_now())
    except NoteNotFound:
        raise HTTPException(status_code=404, detail=NOTE_NOT_FOUND) from None
    return Response(status_code=204)
