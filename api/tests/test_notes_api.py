"""The notes thread on a task or a habit (V2-P7, D-158): `GET`, `POST /v1/notes`,
`PATCH`, `DELETE /v1/notes/{note_id}`.

Every route test runs on the in-memory store and on Postgres (the app's pool a `yawmi_api`
session, the rows behind row-level security). A note is created with an id from the client, so a
replayed create returns the stored note and adds nothing; its text is 1 to 2,000 characters; it can
be edited for 24 hours from its creation on the server clock; a delete is soft, blanks the text and
is final (a replay does not bring it back). A note can only be written on an item of the caller.
"""

import asyncio
import json
import logging
from collections.abc import AsyncIterator
from datetime import timedelta
from typing import Any
from uuid import UUID, uuid4

import asyncpg
import httpx
import pytest
from api_harness import auth_header, build_app, http_client, open_pool
from conftest import SERVER_NOW

from yawmi import limits
from yawmi.auth.users import User
from yawmi.db.tenant import OWNER_ID, PerUser
from yawmi.notes.memory import InMemoryNoteStore

NOTES = "/v1/notes"
OTHER = UUID("00000000-0000-7000-8000-00000000b0b0")
HABIT = "h_thread"
DEVICES = {OWNER_ID: uuid4(), OTHER: uuid4()}


def me(user: UUID = OWNER_ID) -> dict[str, str]:
    return auth_header(DEVICES[user], user_id=user)


class Backend:
    """The app and the items it knows: one task and one habit for the owner and for OTHER."""

    def __init__(self, kind: str) -> None:
        self.kind = kind
        self.task = {OWNER_ID: uuid4(), OTHER: uuid4()}
        self.pool: asyncpg.Pool | None = None
        self.stores: PerUser[InMemoryNoteStore] | None = None

    def install(self, app: Any) -> None:
        for user, device in DEVICES.items():
            app.state.devices.add_device(device, "web", "notes", user)
        users = app.state.users
        users._users[OTHER] = User(id=OTHER, email=None, is_owner=False, status="active")
        users._created[OTHER] = SERVER_NOW
        if self.kind == "memory":
            self.stores = PerUser(InMemoryNoteStore)
            for user in (OWNER_ID, OTHER):
                store = self.stores.for_user(user)
                store.known |= {("task", str(self.task[user])), ("habit", HABIT)}
            app.state.item_notes = self.stores
        else:
            app.state.use_db = True

    async def seed(self) -> None:
        if self.pool is None:
            return
        await self.pool.execute(
            "INSERT INTO yawmi.users (id) VALUES ($1) ON CONFLICT DO NOTHING", OTHER
        )
        for user in (OWNER_ID, OTHER):
            await self.pool.execute(
                "INSERT INTO yawmi.goal_tasks (user_id, id, goal_ref, title)"
                " VALUES ($1, $2, NULL, 'مهمة')",
                user,
                self.task[user],
            )
            await self.pool.execute(
                "INSERT INTO yawmi.habits (user_id, code, title_ar, kind, target_per_period,"
                " period, start_day, created_by) VALUES ($1, $2, 'عادة', 'boolean', 1, 'day',"
                " '2026-11-01', 'user')",
                user,
                HABIT,
            )

    async def cleanup(self) -> None:
        if self.pool is None:
            return
        for user in (OWNER_ID, OTHER):
            # the notes go with their items (ON DELETE CASCADE)
            await self.pool.execute(
                "DELETE FROM yawmi.goal_tasks WHERE user_id = $1 AND id = $2", user, self.task[user]
            )
            await self.pool.execute(
                "DELETE FROM yawmi.habits WHERE user_id = $1 AND code = $2", user, HABIT
            )


@pytest.fixture(params=["memory", "postgres"])
async def backend(request: pytest.FixtureRequest) -> AsyncIterator[Backend]:
    b = Backend(request.param)
    if b.kind == "memory":
        yield b
        return
    async with open_pool() as pool:
        b.pool = pool
        await b.seed()
        try:
            yield b
        finally:
            await b.cleanup()


@pytest.fixture
async def client(backend: Backend) -> AsyncIterator[httpx.AsyncClient]:
    async with http_client(build_app(backend.install)) as c:
        yield c


def body(kind: str, item: str, text: str = "ملاحظة أولى", note_id: UUID | None = None) -> dict:
    return {"id": str(note_id or uuid4()), "kind": kind, "item": item, "body": text}


async def thread(client: httpx.AsyncClient, kind: str, item: str, **query: Any) -> dict:
    resp = await client.get(NOTES, params={"kind": kind, "item": item, **query}, headers=me())
    assert resp.status_code == 200, resp.text
    return resp.json()


def pin(monkeypatch: pytest.MonkeyPatch, delta: timedelta) -> None:
    monkeypatch.setattr("yawmi.events.models.server_now", lambda: SERVER_NOW + delta)


# --- the thread ----------------------------------------------------------------------------------


async def test_an_item_without_notes_has_an_empty_thread(
    backend: Backend, client: httpx.AsyncClient
) -> None:
    assert await thread(client, "habit", HABIT) == {"items": [], "next_cursor": None}
    assert (await thread(client, "task", str(backend.task[OWNER_ID])))["items"] == []


async def test_a_note_is_added_dated_by_the_server_and_listed_oldest_first(
    backend: Backend, client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    task = str(backend.task[OWNER_ID])
    first = await client.post(NOTES, json=body("task", task, "الأولى"), headers=me())
    assert first.status_code == 201, first.text
    note = first.json()
    assert set(note) == {
        "id",
        "kind",
        "item",
        "body",
        "created_at",
        "edited_at",
        "deleted_at",
        "editable_until",
    }
    assert (note["kind"], note["item"], note["body"]) == ("task", task, "الأولى")
    assert note["created_at"].startswith("2026-11-10T12:00:00")
    assert note["editable_until"].startswith("2026-11-11T12:00:00")
    assert note["edited_at"] is None and note["deleted_at"] is None
    pin(monkeypatch, timedelta(minutes=5))
    second = await client.post(NOTES, json=body("task", task, "الثانية"), headers=me())
    assert second.status_code == 201, second.text
    listed = await thread(client, "task", task)
    assert [n["body"] for n in listed["items"]] == ["الأولى", "الثانية"]
    # the thread of another item is its own
    assert (await thread(client, "habit", HABIT))["items"] == []


async def test_a_replayed_create_returns_the_stored_note_and_adds_nothing(
    backend: Backend, client: httpx.AsyncClient
) -> None:
    sent = body("habit", HABIT, "مرة واحدة")
    first = await client.post(NOTES, json=sent, headers=me())
    again = await client.post(NOTES, json={**sent, "body": "نص آخر"}, headers=me())
    assert (first.status_code, again.status_code) == (201, 200)
    assert again.json() == first.json()
    assert [n["body"] for n in (await thread(client, "habit", HABIT))["items"]] == ["مرة واحدة"]


async def test_an_id_reused_for_another_item_is_a_conflict(
    backend: Backend, client: httpx.AsyncClient
) -> None:
    sent = body("habit", HABIT)
    assert (await client.post(NOTES, json=sent, headers=me())).status_code == 201
    moved = {**sent, "kind": "task", "item": str(backend.task[OWNER_ID])}
    resp = await client.post(NOTES, json=moved, headers=me())
    assert resp.status_code == 409, resp.text
    assert resp.headers["X-Yawmi-Error"] == "note_id_taken"  # the client tells it from a cap
    assert (await thread(client, "task", str(backend.task[OWNER_ID])))["items"] == []


@pytest.mark.parametrize(
    ("kind", "item", "text"),
    [
        ("habit", HABIT, ""),
        ("habit", HABIT, "   \n "),
        ("habit", HABIT, "ن" * 2001),
        ("habit", HABIT, "x\x00y"),
        ("goal", HABIT, "x"),
        ("task", "not-a-uuid", "x"),
        ("habit", "", "x"),
        ("habit", "h" * 65, "x"),
        ("habit", "h\x00", "x"),
    ],
)
async def test_a_bad_note_is_refused(
    backend: Backend, client: httpx.AsyncClient, kind: str, item: str, text: str
) -> None:
    resp = await client.post(NOTES, json=body(kind, item, text), headers=me())
    assert resp.status_code == 422, resp.text


@pytest.mark.parametrize("item", ["h\x00", "not-a-uuid"])
async def test_a_bad_item_in_the_query_is_refused(
    backend: Backend, client: httpx.AsyncClient, item: str
) -> None:
    kind = "task" if item == "not-a-uuid" else "habit"
    resp = await client.get(NOTES, params={"kind": kind, "item": item}, headers=me())
    assert resp.status_code == 422, resp.text


@pytest.mark.parametrize("field", ["item", "body"])
async def test_a_lone_surrogate_is_refused(
    backend: Backend, client: httpx.AsyncClient, field: str
) -> None:
    # the JSON escape reaches Python as a lone surrogate, which no text column can hold
    sent = {"id": str(uuid4()), "kind": "habit", "item": HABIT, "body": "x"}
    raw = json.dumps(sent).replace(f'"{sent[field]}"', '"h\\ud800"')
    headers = {**me(), "Content-Type": "application/json"}
    resp = await client.post(NOTES, content=raw, headers=headers)
    assert resp.status_code == 422, resp.text


async def test_the_longest_note_is_kept_whole(backend: Backend, client: httpx.AsyncClient) -> None:
    text = "ن" * limits.MAX_NOTE_CHARS
    resp = await client.post(NOTES, json=body("habit", HABIT, text), headers=me())
    assert resp.status_code == 201, resp.text
    assert resp.json()["body"] == text


async def test_a_note_on_an_unknown_item_is_not_found(
    backend: Backend, client: httpx.AsyncClient
) -> None:
    for kind, item in (("task", str(uuid4())), ("habit", "h_none")):
        resp = await client.post(NOTES, json=body(kind, item), headers=me())
        assert resp.status_code == 404, resp.text


# --- edit and delete -----------------------------------------------------------------------------


async def test_a_note_is_edited_within_24_hours_and_not_after(
    backend: Backend, client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    created = (await client.post(NOTES, json=body("habit", HABIT, "قبل"), headers=me())).json()
    url = f"{NOTES}/{created['id']}"
    pin(monkeypatch, timedelta(hours=23, minutes=59))
    edited = await client.patch(url, json={"body": "بعد"}, headers=me())
    assert edited.status_code == 200, edited.text
    assert edited.json()["body"] == "بعد"
    assert edited.json()["edited_at"].startswith("2026-11-11T11:59:00")
    assert edited.json()["created_at"] == created["created_at"]
    pin(monkeypatch, timedelta(hours=24, seconds=1))
    late = await client.patch(url, json={"body": "متأخر"}, headers=me())
    assert late.status_code == 409, late.text
    assert [n["body"] for n in (await thread(client, "habit", HABIT))["items"]] == ["بعد"]


async def test_an_edit_to_the_same_text_is_no_edit(
    backend: Backend, client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    created = (await client.post(NOTES, json=body("habit", HABIT, "كما هي"), headers=me())).json()
    pin(monkeypatch, timedelta(hours=1))
    same = await client.patch(f"{NOTES}/{created['id']}", json={"body": "كما هي"}, headers=me())
    assert same.status_code == 200, same.text
    assert same.json()["edited_at"] is None
    assert [n["edited_at"] for n in (await thread(client, "habit", HABIT))["items"]] == [None]


async def test_an_edit_is_checked_as_a_create(backend: Backend, client: httpx.AsyncClient) -> None:
    created = (await client.post(NOTES, json=body("habit", HABIT), headers=me())).json()
    url = f"{NOTES}/{created['id']}"
    for bad in ({"body": ""}, {"body": "ن" * 2001}, {}, {"body": "x", "item": "h2"}):
        assert (await client.patch(url, json=bad, headers=me())).status_code == 422, bad
    assert (
        await client.patch(f"{NOTES}/{uuid4()}", json={"body": "x"}, headers=me())
    ).status_code == 404


async def test_a_deleted_note_leaves_the_thread_for_good(
    backend: Backend, client: httpx.AsyncClient
) -> None:
    sent = body("habit", HABIT, "تُحذف")
    created = (await client.post(NOTES, json=sent, headers=me())).json()
    url = f"{NOTES}/{created['id']}"
    assert (await client.delete(url, headers=me())).status_code == 204
    assert (await thread(client, "habit", HABIT))["items"] == []
    assert (await client.delete(url, headers=me())).status_code == 204  # again: still gone
    assert (await client.patch(url, json={"body": "x"}, headers=me())).status_code == 404
    replay = await client.post(NOTES, json=sent, headers=me())
    assert replay.status_code == 200, replay.text
    assert replay.json()["deleted_at"] is not None
    assert replay.json()["body"] == ""  # no deleted text is kept
    assert (await thread(client, "habit", HABIT))["items"] == []
    assert (await client.delete(f"{NOTES}/{uuid4()}", headers=me())).status_code == 404


# --- paging and the cap --------------------------------------------------------------------------


async def test_a_long_thread_is_read_in_pages(
    backend: Backend, client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    for minute in range(5):
        pin(monkeypatch, timedelta(minutes=minute))
        sent = body("habit", HABIT, f"رقم {minute}")
        assert (await client.post(NOTES, json=sent, headers=me())).status_code == 201
    seen: list[str] = []
    cursor = None
    for _ in range(4):
        query: dict[str, Any] = {"limit": 2} | ({"cursor": cursor} if cursor else {})
        page = await thread(client, "habit", HABIT, **query)
        seen += [n["body"] for n in page["items"]]
        cursor = page["next_cursor"]
        if cursor is None:
            break
    assert seen == [f"رقم {m}" for m in range(5)]
    bad = await client.get(
        NOTES, params={"kind": "habit", "item": HABIT, "cursor": "nope"}, headers=me()
    )
    assert bad.status_code == 422


async def test_one_item_holds_at_most_the_cap_and_a_replay_still_answers(
    backend: Backend, client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(limits, "MAX_NOTES_PER_ITEM", 2)
    first = body("habit", HABIT)
    assert (await client.post(NOTES, json=first, headers=me())).status_code == 201
    assert (await client.post(NOTES, json=body("habit", HABIT), headers=me())).status_code == 201
    full = await client.post(NOTES, json=body("habit", HABIT), headers=me())
    assert full.status_code == 409, full.text
    assert full.headers["X-Yawmi-Error"] == "item_note_limit"
    assert (await client.post(NOTES, json=first, headers=me())).status_code == 200
    # the cap is per item: another item still takes notes
    task = str(backend.task[OWNER_ID])
    assert (await client.post(NOTES, json=body("task", task), headers=me())).status_code == 201


async def test_a_person_holds_at_most_the_total_cap_of_notes(
    backend: Backend, client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(limits, "MAX_NOTES_TOTAL", 3)
    task = str(backend.task[OWNER_ID])
    first = body("habit", HABIT)
    for note in (first, body("habit", HABIT), body("task", task)):
        assert (await client.post(NOTES, json=note, headers=me())).status_code == 201
    full = await client.post(NOTES, json=body("task", task), headers=me())
    assert full.status_code == 409, full.text
    assert full.headers["X-Yawmi-Error"] == "note_limit"
    assert (await client.post(NOTES, json=first, headers=me())).status_code == 200  # a replay
    # the cap is the person's own: another person still writes
    assert (
        await client.post(NOTES, json=body("habit", HABIT), headers=me(OTHER))
    ).status_code == 201


async def test_creates_racing_at_the_total_cap_over_two_items_let_exactly_one_through(
    backend: Backend, client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(limits, "MAX_NOTES_TOTAL", 3)
    task = str(backend.task[OWNER_ID])
    for note in (body("habit", HABIT), body("task", task)):  # two exist
        assert (await client.post(NOTES, json=note, headers=me())).status_code == 201
    racing = [body("habit", HABIT), body("task", task), body("habit", HABIT), body("task", task)]
    answers = await asyncio.gather(*(client.post(NOTES, json=n, headers=me()) for n in racing))
    assert sorted(a.status_code for a in answers) == [201, 409, 409, 409]
    assert {a.headers.get("X-Yawmi-Error") for a in answers if a.status_code == 409} == {
        "note_limit"
    }


async def test_creates_racing_at_the_cap_let_exactly_one_through(
    backend: Backend, client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(limits, "MAX_NOTES_PER_ITEM", 3)
    for _ in range(2):  # cap - 1
        assert (
            await client.post(NOTES, json=body("habit", HABIT), headers=me())
        ).status_code == 201
    answers = await asyncio.gather(
        *(client.post(NOTES, json=body("habit", HABIT), headers=me()) for _ in range(4))
    )
    assert sorted(a.status_code for a in answers) == [201, 409, 409, 409]
    assert len((await thread(client, "habit", HABIT))["items"]) == 3


# --- one person never reaches another's notes ----------------------------------------------------


async def test_a_person_cannot_read_write_or_annotate_anothers_items(
    backend: Backend, client: httpx.AsyncClient
) -> None:
    mine = str(backend.task[OWNER_ID])
    created = (await client.post(NOTES, json=body("task", mine, "سرّي"), headers=me())).json()
    them = me(OTHER)
    # OTHER names the owner's task: nothing to read, nothing to write on
    read = await client.get(NOTES, params={"kind": "task", "item": mine}, headers=them)
    assert read.status_code == 200 and read.json()["items"] == []
    on_mine = await client.post(NOTES, json=body("task", mine, "تسلل"), headers=them)
    assert on_mine.status_code == 404, on_mine.text
    # OTHER aims at the owner's note
    url = f"{NOTES}/{created['id']}"
    assert (await client.patch(url, json={"body": "x"}, headers=them)).status_code == 404
    assert (await client.delete(url, headers=them)).status_code == 404
    # OTHER replays the owner's note id on its own habit: its own note, never the owner's
    stolen = await client.post(
        NOTES, json=body("habit", HABIT, "لي", note_id=UUID(created["id"])), headers=them
    )
    assert stolen.status_code == 201, stolen.text
    assert stolen.json()["body"] == "لي"
    assert [n["body"] for n in (await thread(client, "task", mine))["items"]] == ["سرّي"]


async def test_no_note_text_reaches_the_logs(
    backend: Backend, client: httpx.AsyncClient, caplog: pytest.LogCaptureFixture
) -> None:
    secret = f"نص-خاص-{uuid4()}"
    caplog.set_level(logging.DEBUG)
    created = await client.post(NOTES, json=body("habit", HABIT, secret), headers=me())
    note_id = created.json()["id"]
    await client.patch(f"{NOTES}/{note_id}", json={"body": secret + "!"}, headers=me())
    await client.post(NOTES, json=body("habit", HABIT, secret + "x" * 2001), headers=me())
    await client.post(NOTES, json=body("task", str(uuid4()), secret), headers=me())
    await thread(client, "habit", HABIT)
    await client.delete(f"{NOTES}/{note_id}", headers=me())
    assert caplog.records, "nothing was logged: the check below would pass on its own"
    assert secret not in caplog.text


# --- the export and the account deletion ---------------------------------------------------------


async def test_the_export_holds_the_notes_and_no_deleted_text(
    backend: Backend, client: httpx.AsyncClient
) -> None:
    if backend.kind == "memory":
        pytest.skip("the export is read from Postgres")
    kept = (await client.post(NOTES, json=body("habit", HABIT, "تبقى"), headers=me())).json()
    gone = (await client.post(NOTES, json=body("habit", HABIT, "تُحذف"), headers=me())).json()
    assert (await client.delete(f"{NOTES}/{gone['id']}", headers=me())).status_code == 204
    resp = await client.get("/v1/export", headers=me())
    assert resp.status_code == 200, resp.text
    rows = {r["id"]: r for r in resp.json()["tables"]["item_notes"]}
    assert set(rows) == {kept["id"], gone["id"]}
    assert set(rows[kept["id"]]) == {
        "id",
        "item_kind",
        "item_id",
        "body",
        "created_at",
        "edited_at",
        "deleted_at",
    }
    assert (rows[kept["id"]]["body"], rows[gone["id"]]["body"]) == ("تبقى", "")
    assert "تُحذف" not in resp.text
    other = await client.get("/v1/export", headers=me(OTHER))
    assert other.json()["tables"]["item_notes"] == []
