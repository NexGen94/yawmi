"""`yawmi-admin`: operator commands, run on the server by hand.

    uv run yawmi-admin pair-code --kind iphone|watch|web [--user <uuid>]
    uv run yawmi-admin users
    uv run yawmi-admin owner-claim-code --user <uuid>
    uv run yawmi-admin devices
    uv run yawmi-admin revoke --id <uuid>
    uv run yawmi-admin service-token --name <name> [--ttl-hours N] [--dry-run]
    uv run yawmi-admin import --from mirror [--dry-run | --apply] [--user <uuid>]
    uv run yawmi-admin parity [--user <uuid>]
    uv run yawmi-admin goals-source (--get | --set mirror | --set local [--force]) [--user <uuid>]
    uv run yawmi-admin seed [--user <uuid>]

`pair-code` prints an 8-digit, single-use pairing code valid for 10 minutes. It inserts into
`yawmi.pairing_codes` through `YAWMI_DATABASE_URL` (see `AsyncpgDeviceStore`). The device it
pairs belongs to `--user` (a `yawmi.users` id), the owner by default.

`users` prints a header line, then one tab-separated line per user (id, email, is_owner,
status, created_at), so the operator can find the id of the account that is to become the
owner's; the Supabase `sub` is never printed.

`owner-claim-code --user <uuid>` prints a 10-character, single-use code valid for 30 minutes,
bound to that user, and stores only its SHA-256 (`yawmi.owner_claims`); an earlier unused code
expires. The flow: the owner signs in once (an ordinary, empty account), reads its id from
`GET /v1/me`, the operator issues the code for that id, and the owner enters it
(`POST /v1/auth/claim-owner`, `UsersStore.claim_owner`). Only that account can use it. The code
is shown once and never again: lost, it is simply issued anew.

`devices` prints a header line, then one tab-separated line per device (id, name, kind,
paired_at, revoked_at, user_id); the refresh hash is never read. Names and emails come from
users, so every text field is printed escaped (`escaped`): a control or format character shows
as `\\x..` or `\\u....`, never as a raw byte that could forge a line or drive the terminal. `revoke --id` revokes one device in the
same transaction as `POST /v1/devices/{id}/revoke` (refresh hash cleared, Web Push
subscriptions deleted): this is how a lost phone is cut off, with no service token involved.

`service-token` registers a `service` device (for the scheduler and for `POST
/v1/devices/{id}/revoke`) and prints its access token on one line, and nothing else, on stdout.
Access tokens are stateless, so revoking the device row does not cut the token short: to
invalidate every outstanding token, rotate `YAWMI_JWT_SECRET`. There is no refresh token.

`import --from mirror` reads the Notion mirror (`yawmi.imports.mirror`) and previews the import
of its goals into the local tables: one line of counts per table, then the warnings. Without
`--apply` it is a dry run: the preview is made inside a transaction that is rolled back, so
nothing is written, not even the preview. With `--apply` the preview is stored and applied as
one run, every conflict keeping its local value. Re-importing an unchanged mirror inserts and
updates nothing.

`parity` compares what the app shows from the mirror and from the local tables
(`yawmi.imports.parity`) and prints one tab-separated line per difference (endpoint, path,
mirror value, local value as JSON); exit 0 with none, 1 with any. It never reads or writes the
`goals_source` setting, which `goals-source --get` prints and `goals-source --set` changes (read
again on every request: no restart).

`import`, `parity`, `goals-source` and `seed` take `--user` (a `yawmi.users` id, the owner by
default) and run in that user's tenant. They are the owner's: the mirror they read or switch is the
owner's only, and the system habits `seed` writes are the owner's too. For any other user they
refuse (exit 1, before the command's own work), except `goals-source --get`, which prints `local`,
the only source a user other than the owner has. A `--user` that is not in `yawmi.users` is
refused as unknown by all four; that is the only read made first. `seed` upserts the ten system habits
(`yawmi.db.seed`, the statement the loader runs) as the owner; running it again is harmless.

`goals-source --set local` runs the parity check first and switches only when it finds no
difference; otherwise it prints the differences as `parity` does, says it did not switch, and
exits 1 (also when the check itself fails). `--force` switches without the check.
`goals-source --set mirror` (the rollback) is never checked and never waits.
"""

import argparse
import asyncio
import json
import secrets
import sys
from collections.abc import AsyncIterator, Sequence
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any, cast
from uuid import UUID

import asyncpg

from yawmi.auth.deps import DeviceInfo, DeviceStore
from yawmi.auth.memory_store import InMemoryDeviceStore
from yawmi.auth.pg_store import AsyncpgDeviceStore
from yawmi.auth.tokens import issue_access, new_refresh
from yawmi.auth.users import AsyncpgUsersStore, UserInfo, UsersStore, hash_claim_code
from yawmi.db.pool import create_pool
from yawmi.db.seed import SeedRefused, seed_habits
from yawmi.db.tenant import OWNER_ID, Tenant, bind_tenant, require_owner, tenant_db
from yawmi.imports.engine import DATA_TABLES
from yawmi.imports.mirror import read_mirror_bundle
from yawmi.imports.models import PREVIEW_ACTIONS, ImportPreviewOut, ImportRunOut
from yawmi.imports.store import AsyncpgImportStore
from yawmi.prefs.store import AsyncpgPrefsStore, GoalsSourceName, PrefsStore
from yawmi.settings import settings

if TYPE_CHECKING:  # the parity check builds the whole app: imported only when it runs
    from yawmi.imports.parity import ParityDiff

CODE_TTL = timedelta(minutes=10)
PAIRABLE_KINDS = ("iphone", "watch", "web")
MAX_ATTEMPTS = 10

CLAIM_TTL = timedelta(minutes=30)
CLAIM_LENGTH = 10
# No 0/O, 1/I/L: the code is read off a terminal and typed on a phone (31 symbols, about 50 bits).
CLAIM_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"

# A day by default and a year at most (R-handover M-8): revocation is checked on every request
# now, but a leaked token should still age out on its own.
DEFAULT_SERVICE_TTL_HOURS = 24
MAX_SERVICE_TTL_HOURS = 8760
MAX_NAME_LENGTH = 100  # same bound as `PairRequest.name`


def generate_code() -> str:
    """Eight random digits, leading zeros kept."""
    return f"{secrets.randbelow(10**8):08d}"


async def issue_pairing_code(
    store: DeviceStore,
    kind: str,
    *,
    user_id: UUID = OWNER_ID,
    now: datetime | None = None,
) -> str:
    """Create a code for a `kind` device of `user_id` that expires `CODE_TTL` after `now`,
    retrying on a collision."""
    if kind not in PAIRABLE_KINDS:
        raise ValueError(f"نوع غير قابل للإقران: {kind}")
    expires_at = (now or datetime.now(UTC)) + CODE_TTL
    for _ in range(MAX_ATTEMPTS):
        code = generate_code()
        if await store.add_pairing_code(code, kind, expires_at, user_id):
            return code
    raise RuntimeError("تعذّر توليد كود غير مكرر")


def generate_claim_code() -> str:
    """`CLAIM_LENGTH` random symbols of `CLAIM_ALPHABET`."""
    return "".join(secrets.choice(CLAIM_ALPHABET) for _ in range(CLAIM_LENGTH))


async def issue_owner_claim_code(
    users: UsersStore, user_id: UUID, *, now: datetime | None = None
) -> str:
    """Store the hash of a new claim code for `user_id` that expires `CLAIM_TTL` after `now`
    (and expire any earlier unused code), and return the code itself: the only time it exists
    outside the operator's terminal. `ValueError` (an Arabic message) when `user_id` is not an
    active, signed-in user other than the owner, or the owner row is already linked."""
    if user_id == OWNER_ID:
        raise ValueError("لا يُصدر الكود لصف المالك نفسه، بل للحساب الذي سيصير حساب المالك")
    user = await users.get(user_id)
    if user is None:
        raise ValueError(
            "المستخدم غير موجود؛ المطلوب تسجيل الدخول أولاً ثم أخذ معرّفه من yawmi-admin users"
        )
    if user.status != "active":
        raise ValueError("المستخدم معطّل")
    if await users.owner_linked():
        raise ValueError("حساب المالك مربوط من قبل")
    expires_at = (now or datetime.now(UTC)) + CLAIM_TTL
    for _ in range(MAX_ATTEMPTS):
        code = generate_claim_code()
        if await users.add_owner_claim(hash_claim_code(code), user_id, expires_at):
            return code
    raise RuntimeError("تعذّر توليد كود غير مكرر")


def _checked_name(name: str) -> str:
    name = name.strip()
    if not 1 <= len(name) <= MAX_NAME_LENGTH:
        raise ValueError(f"الاسم من 1 إلى {MAX_NAME_LENGTH} حرفاً")
    return name


def _checked_ttl_hours(hours: int) -> int:
    if not 1 <= hours <= MAX_SERVICE_TTL_HOURS:
        raise ValueError(f"المدة من 1 إلى {MAX_SERVICE_TTL_HOURS} ساعة")
    return hours


async def issue_service_token(
    store: DeviceStore, name: str, *, secret: str, ttl_hours: int = DEFAULT_SERVICE_TTL_HOURS
) -> str:
    """Register a `service` device named `name` and return an access token for it.

    The token is the only credential: the row's refresh hash comes from a random token that is
    thrown away here, so no refresh token exists and `/v1/auth/refresh` can never succeed for it.
    """
    name = _checked_name(name)
    ttl_hours = _checked_ttl_hours(ttl_hours)
    _discarded_raw, discarded_hash = new_refresh()
    device_id = await store.create_device(name, "service", discarded_hash, OWNER_ID)  # the owner's
    return issue_access(device_id, "service", secret, ttl_hours * 3600)


_SHORT_ESCAPES = {"\\": "\\\\", "\n": "\\n", "\r": "\\r", "\t": "\\t"}


def escaped(text: str) -> str:
    """`text` safe for one terminal line: a backslash, a line break, a tab and every character
    that is not printable (control, format, separator, unassigned) as a Python escape. Letters
    of every script stay as they are, so an Arabic name reads normally."""
    out = []
    for char in text:
        if char in _SHORT_ESCAPES:
            out.append(_SHORT_ESCAPES[char])
        elif char.isprintable():
            out.append(char)
        elif ord(char) < 0x100:
            out.append(f"\\x{ord(char):02x}")
        elif ord(char) < 0x10000:
            out.append(f"\\u{ord(char):04x}")
        else:
            out.append(f"\\U{ord(char):08x}")
    return "".join(out)


def _when(value: datetime | None) -> str:
    return value.isoformat() if value is not None else "-"


def format_devices(devices: Sequence[DeviceInfo]) -> list[str]:
    """A header and one tab-separated line per device; `-` for an empty timestamp."""
    lines = ["id\tname\tkind\tpaired_at\trevoked_at\tuser_id"]
    for d in devices:
        fields = (
            str(d.id),
            escaped(d.name),
            escaped(d.kind),
            _when(d.paired_at),
            _when(d.revoked_at),
            str(d.user_id),
        )
        lines.append("\t".join(fields))
    return lines


def format_users(users: Sequence[UserInfo]) -> list[str]:
    """A header and one tab-separated line per user; `-` for no email."""
    lines = ["id\temail\tis_owner\tstatus\tcreated_at"]
    for u in users:
        email = escaped(u.email) if u.email is not None else "-"
        fields = (str(u.id), email, "yes" if u.is_owner else "no", u.status, _when(u.created_at))
        lines.append("\t".join(fields))
    return lines


async def revoke_device(store: DeviceStore, device_id: UUID) -> bool:
    """Revoke `device_id` exactly as the route does; `False` if no such device exists."""
    return await store.revoke(device_id)


# ---------------------------------------------------------------------------
# Phase A: the import from the mirror, the parity check and the goals_source switch
# ---------------------------------------------------------------------------

IMPORT_SOURCES = ("mirror",)
GOALS_SOURCES: tuple[GoalsSourceName, ...] = ("mirror", "local")


class _Borrowed:
    """A stand-in pool that lends one connection, already inside a transaction: the store's own
    transaction becomes a savepoint of it."""

    def __init__(self, conn: asyncpg.Connection) -> None:
        self._conn = conn

    @asynccontextmanager
    async def acquire(self) -> AsyncIterator[asyncpg.Connection]:
        yield self._conn


async def import_from_mirror(
    pool: asyncpg.Pool, *, apply: bool, now: datetime, user_id: UUID = OWNER_ID
) -> tuple[ImportPreviewOut, ImportRunOut | None]:
    """Preview the import of the mirror and, with `apply`, apply it (conflicts keep the local
    value). A dry run (`apply=False`) rolls its preview back: nothing is written.

    The import runs in `user_id`'s tenant, and the mirror is the owner's only: for anyone else it
    raises `MirrorUnavailable` before the pool is touched."""
    owner = Tenant(user_id)
    require_owner(owner)
    bundle = await read_mirror_bundle(pool, tenant=owner)
    if apply:
        store = AsyncpgImportStore(tenant_db(owner, pool=pool))
        preview = await store.create_preview("mirror", bundle, now)
        return preview, await store.apply_run(preview.run_id, {}, now)
    async with pool.acquire() as conn:
        transaction = conn.transaction()
        await transaction.start()
        try:
            await bind_tenant(conn, owner)
            borrowed = AsyncpgImportStore(cast(asyncpg.Pool, _Borrowed(conn)))
            preview = await borrowed.create_preview("mirror", bundle, now)
        finally:
            await transaction.rollback()
    return preview, None


def format_preview(preview: ImportPreviewOut, run: ImportRunOut | None) -> list[str]:
    """A headline, one line of counts per table, then one line per warning."""
    if run is None:
        lines = ["تشغيل تجريبي: لم يُكتب شيء"]
    else:
        lines = [f"طُبّق الاستيراد {run.id} (التعارضات أبقت القيمة المحلية)"]
    for table in DATA_TABLES:
        actions = [i.action for i in preview.items if i.table_name == table]
        counts = " ".join(f"{a}={actions.count(a)}" for a in PREVIEW_ACTIONS)
        lines.append(f"{table}\t{counts}")
    lines.extend(f"تنبيه\t{w.code}\t{w.table_name}\t{w.ref}" for w in preview.warnings)
    return lines


def _json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True)


def format_diffs(diffs: Sequence["ParityDiff"]) -> list[str]:
    """One tab-separated line per difference, then the count (or that there is none)."""
    if not diffs:
        return ["لا فروق بين المرآة والجداول المحلية"]
    lines = [f"{d.endpoint}\t{d.path}\t{_json(d.mirror)}\t{_json(d.local)}" for d in diffs]
    lines.append(f"عدد الفروق: {len(diffs)}")
    return lines


async def goals_source_command(prefs: PrefsStore, new: GoalsSourceName | None) -> GoalsSourceName:
    """Set the switch to `new` (if given), and return what it names now."""
    if new is not None:
        await prefs.set_goals_source(new)
    return await prefs.get_goals_source()


def _uuid_arg(value: str) -> UUID:
    try:
        return UUID(value)
    except ValueError:
        raise argparse.ArgumentTypeError("المعرّف ليس UUID صالحاً") from None


def _name_arg(value: str) -> str:
    try:
        return _checked_name(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(str(exc)) from None


def _ttl_hours_arg(value: str) -> int:
    try:
        hours = int(value)
    except ValueError:
        raise argparse.ArgumentTypeError("المدة عدد صحيح من الساعات") from None
    try:
        return _checked_ttl_hours(hours)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(str(exc)) from None


def _add_user(parser: argparse.ArgumentParser) -> None:
    parser.add_argument(
        "--user",
        type=_uuid_arg,
        default=OWNER_ID,
        help="معرّف المستخدم الذي ينفَّذ الأمر باسمه (الافتراضي: المالك، وهو وحده صاحب المرآة)",
    )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="yawmi-admin", description="أدوات إدارة خدمة يومي")
    commands = parser.add_subparsers(dest="command", required=True)
    pair_code = commands.add_parser("pair-code", help="توليد كود إقران لمرة واحدة صالح 10 دقائق")
    pair_code.add_argument(
        "--kind", required=True, choices=PAIRABLE_KINDS, help="نوع الجهاز المراد إقرانه"
    )
    pair_code.add_argument(
        "--user",
        type=_uuid_arg,
        default=OWNER_ID,
        help="معرّف المستخدم الذي يتبعه الجهاز (الافتراضي: المالك)",
    )
    commands.add_parser("users", help="عرض المستخدمين (المعرّف والبريد، بلا معرّف Supabase)")
    owner_claim = commands.add_parser(
        "owner-claim-code",
        help="توليد كود لمرة واحدة صالح 30 دقيقة لربط حساب المالك، لمستخدم واحد",
    )
    owner_claim.add_argument(
        "--user",
        required=True,
        type=_uuid_arg,
        help="معرّف الحساب الذي يصير حساب المالك (من GET /v1/me أو أمر users)",
    )
    commands.add_parser("devices", help="عرض الأجهزة المقترنة (بلا رمز التحديث)")
    revoke = commands.add_parser("revoke", help="إبطال جهاز وحذف اشتراكات إشعاراته")
    revoke.add_argument("--id", required=True, type=_uuid_arg, help="معرّف الجهاز من أمر devices")
    service_token = commands.add_parser(
        "service-token", help="إنشاء جهاز خدمة وطباعة رمز وصوله (سطر واحد، بلا رمز تحديث)"
    )
    service_token.add_argument(
        "--name", required=True, type=_name_arg, help="اسم الجهاز، مثل n8n-scheduler"
    )
    service_token.add_argument(
        "--ttl-hours",
        type=_ttl_hours_arg,
        default=DEFAULT_SERVICE_TTL_HOURS,
        help=f"صلاحية الرمز بالساعات (الافتراضي {DEFAULT_SERVICE_TTL_HOURS}، الأقصى {MAX_SERVICE_TTL_HOURS})",
    )
    service_token.add_argument(
        "--dry-run",
        action="store_true",
        help="بلا قاعدة بيانات: يُنشأ الجهاز في الذاكرة فقط (الرمز يبقى موقّعاً بالسر الحقيقي)",
    )
    import_cmd = commands.add_parser(
        "import", help="استيراد الأهداف إلى الجداول المحلية (تجريبي ما لم يُطلب --apply)"
    )
    import_cmd.add_argument(
        "--from", dest="source", required=True, choices=IMPORT_SOURCES, help="مصدر الاستيراد"
    )
    mode = import_cmd.add_mutually_exclusive_group()
    mode.add_argument(
        "--dry-run", dest="apply", action="store_false", help="معاينة بلا كتابة (الافتراضي)"
    )
    mode.add_argument("--apply", dest="apply", action="store_true", help="المعاينة ثم التطبيق")
    import_cmd.set_defaults(apply=False)
    _add_user(import_cmd)
    parity = commands.add_parser(
        "parity", help="مقارنة ما يعرضه التطبيق من المرآة ومن الجداول المحلية (0 بلا فروق)"
    )
    _add_user(parity)
    goals_source = commands.add_parser("goals-source", help="عرض مصدر الأهداف أو تغييره")
    which = goals_source.add_mutually_exclusive_group(required=True)
    which.add_argument("--get", action="store_true", help="عرض المصدر الحالي")
    which.add_argument(
        "--set", choices=GOALS_SOURCES, help="تغيير المصدر (local بعد فحص التطابق بلا فروق)"
    )
    goals_source.add_argument(
        "--force",
        action="store_true",
        help="التبديل إلى local دون فحص التطابق (لا أثر له مع mirror أو --get)",
    )
    _add_user(goals_source)
    seed = commands.add_parser("seed", help="كتابة العادات النظامية للمالك (آمن التكرار)")
    _add_user(seed)
    return parser


async def _pair_code(kind: str, user_id: UUID) -> str:
    pool = await create_pool(settings().database_url, min_size=1, max_size=1)
    try:
        return await issue_pairing_code(AsyncpgDeviceStore(pool), kind, user_id=user_id)
    finally:
        await pool.close()


async def _owner_claim_code(user_id: UUID) -> str:
    pool = await create_pool(settings().database_url, min_size=1, max_size=1)
    try:  # a system path: plain yawmi_api, no tenant
        return await issue_owner_claim_code(AsyncpgUsersStore(pool), user_id)
    finally:
        await pool.close()


async def _users() -> list[UserInfo]:
    pool = await create_pool(settings().database_url, min_size=1, max_size=1)
    try:
        return await AsyncpgUsersStore(pool).list_users()
    finally:
        await pool.close()


async def _devices() -> list[DeviceInfo]:
    pool = await create_pool(settings().database_url, min_size=1, max_size=1)
    try:
        return await AsyncpgDeviceStore(pool).list_devices()
    finally:
        await pool.close()


async def _revoke(device_id: UUID) -> bool:
    pool = await create_pool(settings().database_url, min_size=1, max_size=1)
    try:
        return await revoke_device(AsyncpgDeviceStore(pool), device_id)
    finally:
        await pool.close()


async def _service_token(name: str, ttl_hours: int, *, dry_run: bool) -> str:
    config = settings()
    secret = config.jwt_secret.get_secret_value()
    if dry_run:
        return await issue_service_token(
            InMemoryDeviceStore(), name, secret=secret, ttl_hours=ttl_hours
        )
    pool = await create_pool(config.database_url, min_size=1, max_size=1)
    try:
        return await issue_service_token(
            AsyncpgDeviceStore(pool), name, secret=secret, ttl_hours=ttl_hours
        )
    finally:
        await pool.close()


async def _import(*, apply: bool) -> tuple[ImportPreviewOut, ImportRunOut | None]:
    pool = await create_pool(settings().database_url, min_size=1, max_size=1)
    try:
        return await import_from_mirror(pool, apply=apply, now=datetime.now(UTC))
    finally:
        await pool.close()


async def _parity() -> list["ParityDiff"]:
    from yawmi.imports.parity import run_parity_check

    pool = await create_pool(settings().database_url, min_size=1, max_size=1)
    try:
        return await run_parity_check(pool)
    finally:
        await pool.close()


def require_seed_user(tenant: Tenant) -> None:
    """The system habits are the owner's: `SeedRefused` for anyone else."""
    if not tenant.is_owner:
        raise SeedRefused("العادات النظامية للمالك وحده")


async def _seed(user_id: UUID) -> int:
    tenant = Tenant(user_id)
    require_seed_user(tenant)  # before a pool is opened
    pool = await create_pool(settings().database_url, min_size=1, max_size=1)
    try:
        return await seed_habits(tenant_db(tenant, pool=pool), tenant=tenant)
    finally:
        await pool.close()


async def _goals_source(new: GoalsSourceName | None) -> GoalsSourceName:
    pool = await create_pool(settings().database_url, min_size=1, max_size=1)
    try:
        owner = tenant_db(Tenant(OWNER_ID), pool=pool)  # the switch is the owner's
        return await goals_source_command(AsyncpgPrefsStore(owner), new)
    finally:
        await pool.close()


NOT_THE_OWNER = "هذا الأمر للمالك وحده: المرآة والعادات النظامية له، ولا مرآة لغيره"
UNKNOWN_USER = "المستخدم غير موجود؛ المعرّف من أمر users"


async def _user_exists(user_id: UUID) -> bool:
    pool = await create_pool(settings().database_url, min_size=1, max_size=1)
    try:
        return await AsyncpgUsersStore(pool).get(user_id) is not None
    finally:
        await pool.close()


def _refused_for_a_user(args: argparse.Namespace) -> int | None:
    """The exit code of an owner-only command asked for another user, with its message, or `None`
    when the command goes on (the owner, or a command that is not owner-only). A user who is not
    in `yawmi.users` is unknown, for every command. For one who exists, nothing else is opened:
    `goals-source --get` says `local` (what any other user has), the rest refuse."""
    if args.command not in ("import", "parity", "goals-source", "seed") or args.user == OWNER_ID:
        return None
    try:
        known = asyncio.run(_user_exists(args.user))
    except Exception as exc:  # noqa: BLE001  # class name only: messages may carry connection details
        print(f"تعذّر التحقق من المستخدم ({type(exc).__name__})", file=sys.stderr)
        return 1
    if not known:
        print(UNKNOWN_USER, file=sys.stderr)
        return 1
    if args.command == "goals-source" and args.get:
        print("local")
        return 0
    print(NOT_THE_OWNER, file=sys.stderr)
    return 1


def main(argv: Sequence[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    args = build_parser().parse_args(argv)
    refused = _refused_for_a_user(args)
    if refused is not None:
        return refused
    if args.command == "seed":
        try:
            count = asyncio.run(_seed(args.user))
        except Exception as exc:  # noqa: BLE001  # class name only: messages may carry connection details
            print(f"تعذّرت كتابة العادات النظامية ({type(exc).__name__})", file=sys.stderr)
            return 1
        print(f"كُتبت العادات النظامية: {count}")
        return 0
    if args.command == "devices":
        try:
            devices = asyncio.run(_devices())
        except Exception as exc:  # noqa: BLE001  # class name only: messages may carry connection details
            print(f"تعذّر عرض الأجهزة ({type(exc).__name__})", file=sys.stderr)
            return 1
        for line in format_devices(devices):
            print(line)
        return 0
    if args.command == "revoke":
        try:
            found = asyncio.run(_revoke(args.id))
        except Exception as exc:  # noqa: BLE001  # class name only: messages may carry connection details
            print(f"تعذّر إبطال الجهاز ({type(exc).__name__})", file=sys.stderr)
            return 1
        if not found:
            print("الجهاز غير موجود", file=sys.stderr)
            return 1
        print("أُبطل الجهاز وحُذفت اشتراكات إشعاراته", file=sys.stderr)
        return 0
    if args.command == "import":
        try:
            preview, run = asyncio.run(_import(apply=args.apply))
        except Exception as exc:  # noqa: BLE001  # class name only: messages may carry connection details
            print(f"تعذّر الاستيراد ({type(exc).__name__})", file=sys.stderr)
            return 1
        for line in format_preview(preview, run):
            print(line)
        return 0
    if args.command == "parity":
        try:
            diffs = asyncio.run(_parity())
        except Exception as exc:  # noqa: BLE001  # class name only: messages may carry connection details
            print(f"تعذّر فحص التطابق ({type(exc).__name__})", file=sys.stderr)
            return 1
        for line in format_diffs(diffs):
            print(line)
        return 1 if diffs else 0
    if args.command == "goals-source":
        if args.set == "local" and not args.force:
            try:
                diffs = asyncio.run(_parity())
            except Exception as exc:  # noqa: BLE001  # class name only: messages may carry connection details
                print(
                    f"تعذّر فحص التطابق، ولم يُبدَّل المصدر ({type(exc).__name__})",
                    file=sys.stderr,
                )
                return 1
            if diffs:
                for line in format_diffs(diffs):
                    print(line)
                print(
                    "لم يُبدَّل المصدر إلى local: بين المرآة والجداول المحلية فروق."
                    " الحل: إعادة الاستيراد ثم الفحص، أو التبديل مع --force",
                    file=sys.stderr,
                )
                return 1
        try:
            current = asyncio.run(_goals_source(args.set))
        except Exception as exc:  # noqa: BLE001  # class name only: messages may carry connection details
            print(f"تعذّر قراءة مصدر الأهداف أو تغييره ({type(exc).__name__})", file=sys.stderr)
            return 1
        print(current)
        return 0
    if args.command == "users":
        try:
            users = asyncio.run(_users())
        except Exception as exc:  # noqa: BLE001  # class name only: messages may carry connection details
            print(f"تعذّر عرض المستخدمين ({type(exc).__name__})", file=sys.stderr)
            return 1
        for line in format_users(users):
            print(line)
        return 0
    if args.command == "owner-claim-code":
        try:
            code = asyncio.run(_owner_claim_code(args.user))
        except ValueError as exc:  # our own Arabic message: no connection detail in it
            print(f"لم يُولَّد الكود: {exc}", file=sys.stderr)
            return 1
        except Exception as exc:  # noqa: BLE001  # class name only: messages may carry connection details
            print(f"تعذّر توليد كود ربط المالك ({type(exc).__name__})", file=sys.stderr)
            return 1
        print(code)  # stdout carries only the code, so it can be piped
        print("الكود صالح 30 دقيقة ولاستخدام واحد، ولا يُعرض مرة ثانية", file=sys.stderr)
        return 0
    if args.command == "service-token":
        try:
            token = asyncio.run(_service_token(args.name, args.ttl_hours, dry_run=args.dry_run))
        except Exception as exc:  # noqa: BLE001  # class name only: messages may carry connection details
            print(f"تعذّر إنشاء رمز الخدمة ({type(exc).__name__})", file=sys.stderr)
            return 1
        print(token)  # stdout carries only the token, so it can be piped
        if args.dry_run:
            print("تشغيل تجريبي: لم يُسجَّل جهاز في قاعدة البيانات", file=sys.stderr)
        else:
            print(
                f"سُجّل جهاز الخدمة، والرمز صالح {args.ttl_hours} ساعة، ولا يُعرض مرة ثانية",
                file=sys.stderr,
            )
        return 0
    try:
        code = asyncio.run(_pair_code(args.kind, args.user))
    except Exception as exc:  # noqa: BLE001  # class name only: messages may carry connection details
        print(f"تعذّر توليد الكود ({type(exc).__name__})", file=sys.stderr)
        return 1
    print(code)  # stdout carries only the code, so it can be piped
    print("الكود صالح 10 دقائق ولاستخدام واحد", file=sys.stderr)
    return 0
