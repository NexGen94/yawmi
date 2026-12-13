"""`yawmi-admin`: operator commands, run on the server by hand.

    uv run yawmi-admin pair-code --kind iphone|watch|web --user <uuid>
    uv run yawmi-admin users
    uv run yawmi-admin link-user --user <supabase uuid> [--dry-run]
    uv run yawmi-admin devices
    uv run yawmi-admin revoke --id <uuid>
    uv run yawmi-admin service-token --name <name> --user <owner uuid> [--ttl-hours N] [--dry-run]
    uv run yawmi-admin convert-mirror --user <owner uuid> [--dry-run]
    uv run yawmi-admin finish-deletions [--dry-run]
    uv run yawmi-admin migrate --backup-sha256 <hex> --backup-file <path> [--to NNNN] [--dry-run]
                               [--baseline] [--param-file name=path]

`--user` is required by every command that acts for a user (`USER_COMMANDS`): none defaults to
the owner. Without it the command exits 2 before it opens the database. `users`, `devices` and
`revoke --id` list everything or name a device by its own id, and take no user. Except for
`link-user`, `--user` is a `yawmi.users` id, the one `users` prints; `link-user` takes the Supabase
user id (the `sub`), which `users` never prints.

`pair-code` prints an 8-digit, single-use pairing code valid for 10 minutes. It inserts into
`yawmi.pairing_codes` through `YAWMI_DATABASE_URL` (see `AsyncpgDeviceStore`). The device it
pairs belongs to `--user`.

`users` prints a header line, then one tab-separated line per user (id, email, is_owner,
status, created_at); the Supabase `sub` is never printed.

`link-user --user <supabase uuid>` is the only way the reserved owner row is linked to the product
owner's real account (no request can do it). The owner signs in once, which makes an ordinary,
empty account; the operator then runs the command with that account's Supabase user id. In ONE
transaction it refuses unless the account exists, is active, owns no row in any owned table
(`OWNED_TABLES`; the refusal names the tables) and the owner row is not linked yet, then drops
the empty account (its devices are revoked and handed to the owner, its unused pairing codes
expired and handed over) and binds the `sub` and the email to the owner row. `--dry-run` does it
all and rolls it back, printing what the real run would do (`devices=`, `pairing_codes=`); a second run after success changes nothing and says so (exit 0). It connects as
`YAWMI_DATABASE_URL` like every other command here, which is the `yawmi_api` login: that role
already holds the grants this transaction needs and switches to the account's tenant role to
count its rows.

`devices` prints a header line, then one tab-separated line per device (id, name, kind,
paired_at, revoked_at, user_id); the refresh hash is never read. Names and emails come from
users, so every text field is printed escaped (`escaped`): a control or format character shows
as `\\x..` or `\\u....`, never as a raw byte that could forge a line or drive the terminal. `revoke --id` revokes one device in the
same transaction as `POST /v1/devices/{id}/revoke` (refresh hash cleared, Web Push
subscriptions deleted): this is how a lost phone is cut off, with no service token involved.

`service-token` registers a `service` device (for the scheduler and for `POST
/v1/devices/{id}/revoke`, which is scoped to the owner) and prints its access token on one line, and nothing else, on stdout.
Access tokens are stateless, so revoking the device row does not cut the token short: to
invalidate every outstanding token, rotate `YAWMI_JWT_SECRET`. There is no refresh token.

`convert-mirror --user <owner uuid>` is the one-off conversion of the owner's goal mirror into
ordinary local data (`yawmi.convert_mirror`): custom `G-` outcomes, local cards and milestones, and
every reference re-mapped, in ONE transaction. `--dry-run` runs it all and rolls it back, printing
the counts the real run would write; a second run after success changes nothing and says so (exit
0); a reference that would stay dangling refuses it (exit 1, nothing written). It connects like
every command here, as the `yawmi_api` login of `YAWMI_DATABASE_URL`, and switches inside the
transaction to the role `yawmi_owner`, which alone can still read the mirror. It must run before
migration 0010, which takes that role and the mirror grants away, and after the sync that feeds
the mirror is stopped (a mirror row written after the run is stranded; 0010 refuses over one). After 0010 a run
says the conversion is done.

`finish-deletions` completes every account deletion that stopped half way (W15): for each user in
status `deleting` (the tombstone a request writes first) it runs the data step again (bound to that
user's tenant), then removes the Supabase identity with `YAWMI_SUPABASE_SERVICE_KEY`, then deletes the
`users` row. It takes no `--user` (it acts on every tombstone) and prints counts only (`tombstones=`,
`rows=`, `done=`, `pending_identity=`, `pending_data=`), never an email or a `sub`. A second run finds
nothing and changes nothing. `--dry-run` rolls the data step back and calls no external service. It
exits 1 while any tombstone is still pending (no key set, Supabase down, a database error), so run
it again once the cause is fixed.

`migrate` (W16) applies the migration files up to `--to` (default: all) or, for a target below the
applied files, their down files in reverse; `--baseline` builds a new database from `db/baseline.sql`.
It refuses unless the service is stopped (no `yawmi_api` session in the cluster) and the backup file
has the given sha256, switches statement logging off before a statement that carries a password
(`--param-file name=path`: the value is read from a file, never from argv or env), sets
`lock_timeout` (`YAWMI_MIGRATE_LOCK_TIMEOUT`, 5s), re-applies the grant section on a database built
from the baseline and verifies the grants on every database. It connects as `YAWMI_DATABASE_URL`
(the operator role of the one-off container), reads the files from `YAWMI_MIGRATIONS_DIR`, and
prints the fingerprint, the plan, one line per file, `grants=reapplied|verify-only` and `verify=ok`.

`service-token` and `convert-mirror` are the owner's: for any other user they refuse (exit 1,
before the command's own work). A `--user` that is not in `yawmi.users` is refused as unknown;
that is the only read made first.
"""

import argparse
import asyncio
import json
import os
import secrets
import sys
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID

import asyncpg

from yawmi.account_deletion import FinishReport, finish_deletions
from yawmi.auth.deps import DeviceInfo, DeviceStore, StaleAccount
from yawmi.auth.identity_admin import SupabaseAdmin
from yawmi.auth.memory_store import InMemoryDeviceStore
from yawmi.auth.pg_store import AsyncpgDeviceStore
from yawmi.auth.tokens import issue_access, new_refresh
from yawmi.auth.users import (
    AsyncpgUsersStore,
    LinkRefused,
    LinkResult,
    UserInfo,
    UsersStore,
)
from yawmi.convert_mirror import REFUSALS, ConversionRefused, ConversionReport, convert_mirror
from yawmi.db.migrate import MigrateRefused, MigrationError, parse_param_files, run_migrate
from yawmi.db.pool import create_pool
from yawmi.db.tenant import OWNER_ID
from yawmi.settings import settings

CODE_TTL = timedelta(minutes=10)
PAIRABLE_KINDS = ("iphone", "watch", "web")
MAX_ATTEMPTS = 10

# The commands that act for a user and so need `--user`; `users`, `devices` and `revoke` take none.
USER_COMMANDS = ("pair-code", "service-token", "link-user", "convert-mirror")
MISSING_USER = "الخيار --user مطلوب: لا أمر هنا يعمل باسم المالك افتراضياً، ويلزم ذكر المستخدم صراحةً"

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
    user_id: UUID,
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
    store: DeviceStore,
    name: str,
    *,
    secret: str,
    user_id: UUID,
    ttl_hours: int = DEFAULT_SERVICE_TTL_HOURS,
) -> str:
    """Register a `service` device named `name` for `user_id` and return an access token for it.

    The token is the only credential: the row's refresh hash comes from a random token that is
    thrown away here, so no refresh token exists and `/v1/auth/refresh` can never succeed for it.
    """
    name = _checked_name(name)
    ttl_hours = _checked_ttl_hours(ttl_hours)
    _discarded_raw, discarded_hash = new_refresh()
    device_id = await store.create_device(name, "service", discarded_hash, user_id)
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


LINK_REFUSALS: dict[str, str] = {
    "not_found": "لا حساب بهذا المعرّف: المطلوب معرّف Supabase (sub) لحساب دخل التطبيق مرة،"
    " لا معرّف أمر users",
    "owner_linked": "حساب المالك مربوط بحساب آخر من قبل",
    "owner_missing": "صف المالك المحجوز غير موجود في قاعدة البيانات",
    "disabled": "الحساب معطّل",
    "has_data": "في الحساب بيانات، فلا يُربط بحساب المالك",
}


async def link_user_command(users: UsersStore, sub: UUID, *, dry_run: bool) -> LinkResult:
    """Link the owner row to the Supabase account `sub` (see `UsersStore.link_user`)."""
    return await users.link_user(sub, dry_run=dry_run)


def format_link(result: LinkResult) -> list[str]:
    """What the operator reads: the outcome, then the counts of what moved (or would move)."""
    if result.plan is None:
        return ["حساب المالك مربوط بهذا الحساب من قبل؛ لم يتغيّر شيء"]
    plan = result.plan
    headline = (
        "تشغيل تجريبي: لم يُكتب شيء، وهذا ما كان سيحدث"
        if result.outcome == "dry_run"
        else "رُبط حساب المالك بالحساب، وحُذف صفه الفارغ"
    )
    counts = (
        f"devices={plan.devices} active_devices={plan.active_devices}"
        f" pairing_codes={plan.pairing_codes}"
    )
    if result.outcome != "dry_run":
        return [headline, counts]
    email = escaped(plan.email) if plan.email is not None else "-"
    return [headline, f"email={email} created_at={_when(plan.created_at)}", counts]


# ---------------------------------------------------------------------------
# The one-off conversion of the owner's mirror
# ---------------------------------------------------------------------------


def format_conversion(report: ConversionReport) -> list[str]:
    """A headline, one `name=count` line per step, then the warnings (each once, with its count)."""
    if report.already_converted:
        return ["حُوّلت المرآة من قبل؛ لم يتغيّر شيء"]
    headline = (
        "تشغيل تجريبي: لم يُكتب شيء، وهذا ما كان سيحدث"
        if report.dry_run
        else "حُوّلت المرآة إلى أهداف محلية"
    )
    lines = [headline]
    lines.extend(f"{name}={count}" for name, count in report.counts.items())
    for warning in sorted(set(report.warnings)):
        lines.append(f"تنبيه	{warning}	{report.warnings.count(warning)}")
    return lines


def format_refusal(refused: ConversionRefused) -> list[str]:
    """The reason, then each table and column that holds references with no counterpart, and the
    references (escaped, a few of them): they are the owner's own goal references."""
    lines = [f"لم تُحوَّل المرآة: {REFUSALS[refused.reason]}"]
    for name, refs in refused.found.items():
        lines.append(f"{name}	" + " ".join(escaped(r) for r in refs))
    return lines


def format_deletions(report: FinishReport) -> list[str]:
    """What the operator reads after `finish-deletions`: counts only."""
    headline = (
        "تشغيل تجريبي: لم يُكتب شيء، ولم تُستدعَ أي خدمة خارجية"
        if report.dry_run
        else "نتيجة إكمال عمليات الحذف"
    )
    counts = (
        f"tombstones={report.tombstones} rows={report.rows} done={report.done}"
        f" pending_identity={report.pending_identity} pending_data={report.pending_data}"
    )
    return [headline, counts]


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


def _add_user(
    parser: argparse.ArgumentParser, help_text: str = "معرّف المستخدم الذي ينفَّذ الأمر باسمه"
) -> None:
    """`--user`, required of every command in `USER_COMMANDS`: it has no default (an owner by
    omission is how data moved by accident), so `main` refuses a missing one in Arabic."""
    parser.add_argument("--user", type=_uuid_arg, default=None, help=help_text)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="yawmi-admin", description="أدوات إدارة خدمة يومي")
    commands = parser.add_subparsers(dest="command", required=True)
    pair_code = commands.add_parser("pair-code", help="توليد كود إقران لمرة واحدة صالح 10 دقائق")
    pair_code.add_argument(
        "--kind", required=True, choices=PAIRABLE_KINDS, help="نوع الجهاز المراد إقرانه"
    )
    _add_user(pair_code, "معرّف المستخدم الذي يتبعه الجهاز (مطلوب)")
    commands.add_parser("users", help="عرض المستخدمين (المعرّف والبريد، بلا معرّف Supabase)")
    link = commands.add_parser(
        "link-user",
        help="ربط صف المالك بحساب المالك الحقيقي في Supabase، في معاملة واحدة (لمرة واحدة)",
    )
    _add_user(link, "معرّف مستخدم Supabase (sub) للحساب الذي دخل التطبيق، لا معرّف أمر users")
    link.add_argument("--dry-run", action="store_true", help="يعرض ما سيحدث وأعداده ولا يغيّر شيئاً")
    commands.add_parser("devices", help="عرض الأجهزة المقترنة (بلا رمز التحديث)")
    revoke = commands.add_parser("revoke", help="إبطال جهاز وحذف اشتراكات إشعاراته")
    revoke.add_argument("--id", required=True, type=_uuid_arg, help="معرّف الجهاز من أمر devices")
    service_token = commands.add_parser(
        "service-token", help="إنشاء جهاز خدمة وطباعة رمز وصوله (سطر واحد، بلا رمز تحديث)"
    )
    service_token.add_argument(
        "--name", required=True, type=_name_arg, help="اسم الجهاز، مثل n8n-scheduler"
    )
    _add_user(service_token, "معرّف المالك (مطلوب؛ أجهزة الخدمة للمالك وحده)")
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
    convert = commands.add_parser(
        "convert-mirror",
        help="تحويل مرآة المالك إلى أهداف محلية وإعادة ربط كل المراجع، في معاملة واحدة (لمرة واحدة)",
    )
    _add_user(convert, "معرّف المالك (من أمر users)")
    convert.add_argument("--dry-run", action="store_true", help="يعرض أعداد ما سيُكتب ولا يغيّر شيئاً")
    finish = commands.add_parser(
        "finish-deletions",
        help="إكمال عمليات حذف الحسابات المتوقفة (البيانات، ثم هوية Supabase، ثم صف الحساب)",
    )
    finish.add_argument("--dry-run", action="store_true", help="يعرض الأعداد ولا يغيّر شيئاً")
    migrate = commands.add_parser(
        "migrate",
        help="تطبيق ملفات الترحيل (صعوداً أو نزولاً) أو بناء قاعدة جديدة من خط الأساس، بحراسات",
    )
    migrate.add_argument("--to", type=_number_arg, help="رقم الترحيل المستهدف (الافتراضي: الأحدث)")
    migrate.add_argument("--dry-run", action="store_true", help="يطبع الخطة ولا يغيّر شيئاً")
    migrate.add_argument(
        "--baseline", action="store_true", help="يبني قاعدة بلا مخطط yawmi من خط الأساس"
    )
    migrate.add_argument(
        "--backup-sha256", required=True, help="بصمة sha256 لملف النسخة الاحتياطية"
    )
    migrate.add_argument(
        "--backup-file", required=True, type=Path, help="ملف النسخة الاحتياطية الذي أُخذت بصمته"
    )
    migrate.add_argument(
        "--param-file",
        action="append",
        default=[],
        metavar="name=path",
        help="معامل سرّي يُقرأ من ملف (كلمة مرور yawmi_api مثلاً)، لا من سطر الأوامر",
    )
    return parser


def _number_arg(value: str) -> str:
    if len(value) != 4 or not value.isdecimal():
        raise argparse.ArgumentTypeError("رقم من أربع خانات مثل 0012")
    return value


async def _finish_deletions(*, dry_run: bool) -> FinishReport:
    pool = await create_pool(settings().database_url, min_size=1, max_size=1)
    try:  # a system path: plain yawmi_api; the store switches to each tombstone's tenant itself
        return await finish_deletions(
            AsyncpgUsersStore(pool), SupabaseAdmin(settings()), dry_run=dry_run
        )
    finally:
        await pool.close()


async def _pair_code(kind: str, user_id: UUID) -> str:
    pool = await create_pool(settings().database_url, min_size=1, max_size=1)
    try:
        return await issue_pairing_code(AsyncpgDeviceStore(pool), kind, user_id=user_id)
    finally:
        await pool.close()


async def _link_user(sub: UUID, *, dry_run: bool) -> LinkResult:
    pool = await create_pool(settings().database_url, min_size=1, max_size=1)
    try:  # a system path: plain yawmi_api, no tenant (the store switches roles itself)
        return await link_user_command(AsyncpgUsersStore(pool), sub, dry_run=dry_run)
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


async def _service_token(name: str, ttl_hours: int, user_id: UUID, *, dry_run: bool) -> str:
    config = settings()
    secret = config.jwt_secret.get_secret_value()
    if dry_run:
        return await issue_service_token(
            InMemoryDeviceStore(), name, secret=secret, ttl_hours=ttl_hours, user_id=user_id
        )
    pool = await create_pool(config.database_url, min_size=1, max_size=1)
    try:
        return await issue_service_token(
            AsyncpgDeviceStore(pool), name, secret=secret, ttl_hours=ttl_hours, user_id=user_id
        )
    finally:
        await pool.close()


async def _convert_mirror(user_id: UUID, *, dry_run: bool) -> ConversionReport:
    pool = await create_pool(settings().database_url, min_size=1, max_size=1)
    try:  # a system path: plain yawmi_api, no tenant (the conversion switches roles itself)
        return await convert_mirror(pool, user_id, dry_run=dry_run)
    finally:
        await pool.close()


NOT_THE_OWNER = "هذا الأمر للمالك وحده"
SERVICE_OWNER_ONLY = "أجهزة الخدمة مقيّدة بحساب المالك"
OWNER_ONLY_COMMANDS = ("service-token",)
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
    in `yawmi.users` is unknown. For one who exists, the command refuses."""
    if args.command not in OWNER_ONLY_COMMANDS or args.user == OWNER_ID:
        return None
    try:
        known = asyncio.run(_user_exists(args.user))
    except Exception as exc:  # noqa: BLE001  # class name only: messages may carry connection details
        print(f"تعذّر التحقق من المستخدم ({type(exc).__name__})", file=sys.stderr)
        return 1
    if not known:
        print(UNKNOWN_USER, file=sys.stderr)
        return 1
    print(f"{NOT_THE_OWNER}: {SERVICE_OWNER_ONLY}", file=sys.stderr)
    return 1


def _migrate(args: argparse.Namespace) -> int:
    dsn = os.environ.get("YAWMI_DATABASE_URL")
    if not dsn:
        print(
            "المتغير YAWMI_DATABASE_URL غير مضبوط (يبنيه مدخل الصورة من ملف كلمة المرور)",
            file=sys.stderr,
        )
        return 2
    try:
        lines = asyncio.run(
            run_migrate(
                dsn,
                backup_sha256=args.backup_sha256,
                backup_file=args.backup_file,
                to=args.to,
                dry_run=args.dry_run,
                baseline=args.baseline,
                params=parse_param_files(args.param_file),
            )
        )
    except (MigrateRefused, MigrationError) as exc:  # our own reasons: no connection detail in them
        print(f"لم يُنفَّذ الترحيل: {exc}", file=sys.stderr)
        return 1
    except Exception as exc:  # noqa: BLE001  # class name only: messages may carry connection details
        print(f"تعذّر الترحيل ({type(exc).__name__})", file=sys.stderr)
        return 1
    for line in lines:
        print(line)
    return 0


AUDIT_MARK = "yawmi-admin-audit"


def _outcome(exit_code: int | None) -> str:
    return "error" if exit_code is None else ("ok" if exit_code == 0 else "failed")


def audit_line(
    command: str,
    exit_code: int | None,
    *,
    at: datetime | None = None,
    stored: bool | None = None,
) -> str:
    """One JSON line per command run (C-50): its kind, the UTC time it ended and its outcome.

    Nothing else, by design: no argument (a user id, a device id, a name, a file), no output
    (a code, a token) and no error text, so the line carries no secret or personal data.
    `exit_code` is `None` when the command ended on an unexpected exception. `stored` says
    whether the same record reached `yawmi.admin_audit` (0022); `main` always sets it."""
    when = (at or datetime.now(UTC)).astimezone(UTC).isoformat(timespec="seconds")
    record: dict[str, object] = {
        "event": AUDIT_MARK,
        "command": command,
        "at": when,
        "outcome": _outcome(exit_code),
    }
    if exit_code is not None:
        record["exit_code"] = exit_code
    if stored is not None:
        record["stored"] = stored
    return json.dumps(record, ensure_ascii=False, separators=(",", ":"))


STORE_AUDIT = (
    "INSERT INTO yawmi.admin_audit (command, ended_at, outcome, exit_code) VALUES ($1, $2, $3, $4)"
)
AUDIT_STORE_TIMEOUT_S = 10


async def _insert_audit(dsn: str, command: str, exit_code: int | None, at: datetime) -> None:
    conn = await asyncpg.connect(
        dsn,
        timeout=AUDIT_STORE_TIMEOUT_S,
        command_timeout=AUDIT_STORE_TIMEOUT_S,
        server_settings={"timezone": "UTC"},
    )
    try:
        await conn.execute(STORE_AUDIT, command, at, _outcome(exit_code), exit_code)
    finally:
        await conn.close()


def store_audit(command: str, exit_code: int | None, at: datetime) -> bool:
    """Write the command's record to `yawmi.admin_audit` (C-50, 0022); `True` once it is there.

    Connects as `YAWMI_DATABASE_URL`, the login every command already uses (yawmi_api holds
    INSERT and nothing else on the table). Never raises and never prints: the command's own
    result is not changed by its record, and a record that could not be written (no URL, the
    database down, a database built `--to 0020` that has no such table yet) is told by
    `"stored":false` on the audit line instead. No error text is kept: it may carry the URL."""
    dsn = os.environ.get("YAWMI_DATABASE_URL")
    if not dsn:
        return False
    try:
        asyncio.run(_insert_audit(dsn, command, exit_code, at))
    except Exception:  # noqa: BLE001  # told by "stored":false; the message may carry the URL
        return False
    return True


def main(argv: Sequence[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    args = build_parser().parse_args(argv)
    exit_code: int | None = None
    try:
        exit_code = _run(args)
        return exit_code
    finally:
        at = datetime.now(UTC)
        try:
            stored = store_audit(args.command, exit_code, at)
        except KeyboardInterrupt:  # a second Ctrl-C while storing: the line below is still written
            stored = False
        # stderr, never stdout: stdout carries only a code or a token, so it can be piped
        print(audit_line(args.command, exit_code, at=at, stored=stored), file=sys.stderr)


def _run(args: argparse.Namespace) -> int:
    if args.command in USER_COMMANDS and args.user is None:
        print(MISSING_USER, file=sys.stderr)
        return 2
    refused = _refused_for_a_user(args)
    if refused is not None:
        return refused
    if args.command == "migrate":
        return _migrate(args)
    if args.command == "finish-deletions":
        try:
            report = asyncio.run(_finish_deletions(dry_run=args.dry_run))
        except Exception as exc:  # noqa: BLE001  # class name only: messages may carry connection details
            print(f"تعذّر إكمال عمليات الحذف ({type(exc).__name__})", file=sys.stderr)
            return 1
        for line in format_deletions(report):
            print(line)
        return 1 if report.pending_identity or report.pending_data else 0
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
    if args.command == "convert-mirror":
        try:
            report = asyncio.run(_convert_mirror(args.user, dry_run=args.dry_run))
        except ConversionRefused as refused:  # our own reasons and the owner's goal references
            for line in format_refusal(refused):
                print(line, file=sys.stderr)
            return 1
        except Exception as exc:  # noqa: BLE001  # class name only: messages may carry connection details
            print(f"تعذّر تحويل المرآة ({type(exc).__name__})", file=sys.stderr)
            return 1
        for line in format_conversion(report):
            print(line)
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
    if args.command == "link-user":
        try:
            result = asyncio.run(_link_user(args.user, dry_run=args.dry_run))
        except LinkRefused as exc:  # our own reason and table names: no connection detail in it
            print(f"لم يُربط حساب المالك: {LINK_REFUSALS[exc.reason]}", file=sys.stderr)
            if exc.tables:
                print("الجداول: " + " ".join(exc.tables), file=sys.stderr)
            return 1
        except StaleAccount:
            print("تغيّر الحساب أثناء التنفيذ، ولم يُغيَّر شيء؛ وتمكن إعادة المحاولة", file=sys.stderr)
            return 1
        except Exception as exc:  # noqa: BLE001  # class name only: messages may carry connection details
            print(f"تعذّر ربط حساب المالك ({type(exc).__name__})", file=sys.stderr)
            return 1
        for line in format_link(result):
            print(line)
        return 0
    if args.command == "service-token":
        try:
            token = asyncio.run(
                _service_token(args.name, args.ttl_hours, args.user, dry_run=args.dry_run)
            )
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
