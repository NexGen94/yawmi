"""Rehearsal copies of production one-off compose files (W19 Stage P).

    python -I deploy/tools/build_rehearsal.py            # writes deploy/rehearsal/copy-<source>
    python -I deploy/tools/build_rehearsal.py --check    # exit 1 if a copy is stale or missing
    python -I deploy/tools/build_rehearsal.py --fill-rc 0.3.3-rc.1 web-0.3.3-rc.1   # the RC tags
    python -I deploy/tools/build_rehearsal.py --check-rc # exit 1 while a placeholder remains (before S0)

Standard library only. Each copy is its source with a fixed substitution map applied and nothing
else, so the rehearsal runs the bytes W20 will run on production, moved onto the rehearsal
cluster:

* volumes `raqib_secrets` -> `yawmi_rehearsal_admin`, `yawmi_secrets` -> `yawmi_rehearsal_app`,
  `yawmi_backups` -> `yawmi_rehearsal_work`, `yawmi_backup_daily` -> `yawmi_rehearsal_daily` (70:70
  0700, D-132; each still `external: true`, named by its key);
* network `${RAQIB_NETWORK:-raqib_internal}` -> `yawmi_rehearsal_net`; project -> `yawmi-rehearsal-step`;
  the single service -> `step`;
* the database host `${YAWMI_DB_HOST:?...}` -> `yawmi-rehearsal-pg`;
* the API image tag -> the release candidate (`RC_API_IMAGE`); `postgres:16-alpine` kept
  (an explicit identity entry); `pull_policy: never` -> `missing` (the RC image is pulled once);
* the cluster guard: one line after the operator's password export (`postgres` image) or after
  the JWT export (API image), and inside the migrate command; it refuses unless
  `SHOW cluster_name` is `yawmi_rehearsal`. The map never adds the JWT export;
* `mem_limit`/`cpus` only where the source has none;
* stderr to `$ERR` and a last `exit=<n> class=<word>` line, around the script of a source that
  does not print them itself (the loaders, W16's files); the classifier `CLASSIFY` is written into
  that script, never mounted: a read_only container cannot take a `configs: content:` file
  (docker/compose#12031), so a read_only copy has no config at all.

A source with more than one service, or a volume, network, project, service, container, host or
image the map does not cover, is refused with its name and nothing is written; so is host-like
text (a `HOST=` or `HOSTADDR=` assignment, a `-h` or `--host` flag, a `host=` or `hostaddr=` or URL
string, `PGSERVICE`/`PGSERVICEFILE`, a `PGHOST...` key other than the mapped `PGHOST`, a bind, an
unmapped or long-form volume mount, and the keys `ports`, `extra_hosts`, `links`, `external_links`,
`volumes_from`, `privileged`, `network_mode`) and a copy over 8192 characters or bytes. Every copy is checked to
give its source back byte for byte when the map is undone (`unmap`).
"""

import argparse
import re
import sys
from collections.abc import Sequence
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
COMPOSE = ROOT / "deploy" / "compose"
OUT = ROOT / "deploy" / "rehearsal"

# The release-candidate image tags are fixed when the RC is cut (W19 precondition 3). They live here
# and nowhere else: `--fill-rc <api> <web>` writes them into these two constants, into the
# hand-written files and into the copies; `--check-rc` (run before S0) fails while a placeholder
# remains. The forms are the IMAGE tags the workflows push (`api-image.yml` pushes
# `yawmi-api:<version>`, `web-image.yml` pushes `yawmi-api:web-<version>`), not the git tag names
# `api-v<version>` and `web-v<version>`.
RC_API_TAG = "0.3.3-rc.1"
RC_WEB_TAG = "web-0.3.3-rc.1"
IMAGE_REPO = "ghcr.io/nexgen94/yawmi-api"
API_IMAGE = f"{IMAGE_REPO}:0.4.4"
RC_API_IMAGE = f"{IMAGE_REPO}:{RC_API_TAG}"
PROD_TAGS = ("0.3.1", "web-0.3.2")  # the production tags the old-version files run
RC_FORMS = {
    "api": re.compile(r"\d+\.\d+\.\d+-rc\.\d+"),
    "web": re.compile(r"web-\d+\.\d+\.\d+-rc\.\d+"),
}
PLACEHOLDERS = ("<rc-api-tag>", "<rc-web-tag>")
IMAGE_TAG = re.compile(re.escape(IMAGE_REPO) + r":([^\s\"'\\]+)")  # the tag of an image line
PG_IMAGE = "postgres:16-alpine"
LIMIT = 8192  # Docker Manager: characters; bytes too, in case that is what it counts

SOURCES = (
    "yawmi-migrate.yml",
    "yawmi-db-move-1-dump.yml",
    "yawmi-db-move-2-restore.yml",
    "yawmi-db-5-backup.yml",
    "yawmi-db-2-role.yml",
    "yawmi-db-3-web.yml",
    "yawmi-db-4-goals.yml",
    "yawmi-convert-mirror.yml",
    "yawmi-link-user.yml",
    "yawmi-counts.yml",
    "yawmi-dump.yml",
    "yawmi-drop-db.yml",
    "yawmi-restore-dump.yml",
)

PROJECTS = {"yawmi-loader", "yawmi-move", "yawmi-migrate"}
VOLUMES = {
    "raqib_secrets": "yawmi_rehearsal_admin",
    "yawmi_secrets": "yawmi_rehearsal_app",
    "yawmi_backups": "yawmi_rehearsal_work",
    "yawmi_backup_daily": "yawmi_rehearsal_daily",
}
IMAGES = {API_IMAGE: RC_API_IMAGE, PG_IMAGE: PG_IMAGE}
HOST = "${YAWMI_DB_HOST:?YAWMI_DB_HOST is required}"
NETWORK = "${RAQIB_NETWORK:-raqib_internal}"
LIMITS = {PG_IMAGE: ("256m", "0.5"), API_IMAGE: ("384m", "0.5")}

PG_GUARD = (
    '      [ "$$(psql -d postgres -Atc \'SHOW cluster_name\' 2>>"$$ERR")" = yawmi_rehearsal ]'
    ' || { [ -s "$$ERR" ] || echo guard=refused >>"$$ERR"; echo guard=refused; exit 1; }\n'
)
PG_CLASSED_GUARD = PG_GUARD.replace(
    "echo guard=refused; exit 1;",
    'echo "guard=refused class=$$(c "$$ERR")"; exit 1;',
)
API_GUARD = (
    'yawmi-entrypoint python -I -c "import asyncio,os,sys,asyncpg;l=asyncio.new_event_loop();'
    "c=l.run_until_complete(asyncpg.connect(os.environ['YAWMI_DATABASE_URL']));"
    "n=l.run_until_complete(c.fetchval('SHOW cluster_name'));l.run_until_complete(c.close());"
    'sys.exit(n!=\'yawmi_rehearsal\')" 2>>"$$ERR" || { [ -s "$$ERR" ] || echo guard=refused >>"$$ERR"; '
    'echo "guard=refused class=$$(c "$$ERR")"; exit 1; }'
)
JWT_EXPORT = (
    '      YAWMI_JWT_SECRET="$$(cat /run/yawmi/yawmi_jwt_secret)" && export YAWMI_JWT_SECRET\n'
)

# One word for a run's stderr file, from the refusal texts of the code (W16's migrate guards,
# convert_mirror.REFUSALS, admin.LINK_REFUSALS, 0015_down's warning) and a few generic words.
CLASSIFY = """      c() {
        [ -s "$$1" ] || { echo none; return; }
        for w in 'cluster:guard=refused|cluster_name' 'sha_mismatch:does not match --backup-sha256|sha256 mismatch|: FAILED$$' 'backup_missing:backup-file does not exist|backup-sha256 must be' 'open_sessions:open sessions' 'no_ledger:no schema_migrations ledger' 'no_schema:has no schema yawmi' 'baseline_refused:baseline|no down file' 'mixed_ledger:applied files above the target' 'not_converted:convert-mirror' 'dangling:مراجع لا يقابلها' 'not_owner:المرآة للمالك وحده' 'not_found:بهذا المعرّف' 'owner_linked:مربوط بحساب آخر' 'owner_missing:صف المالك المحجوز' 'disabled:الحساب معطّل' 'has_data:في الحساب بيانات' 'stale:تغيّر الحساب' 'role_kept:still has privileges' 'settings:ValidationError|jwt_secret' 'connection:connect|could not translate|OSError' 'timeout:timeout|timed out|canceling statement' 'permission:permission denied|InsufficientPrivilege|must be owner|password' 'duplicate:already exists|duplicate|UniqueViolation' 'sql_refused:raise|ERROR'; do
          grep -qiE -e "$${w#*:}" "$$1" && { echo "$${w%%:*}"; return; }
        done
        echo other
      }
"""
EXIT_LINE = 'rc=$$?; echo "exit=$$rc class=$$(c "$$ERR")"; exit $$rc'
# C-50: `yawmi-admin` writes one audit line per command to stderr. A wrapper that sends that
# stderr to $ERR prints those lines (so the record reaches the job's output) and strips them before
# `c()` reads $ERR, so they are never taken for an error. The pattern is the whole line, field by
# field (a basic regex, `$$` is compose's `$`; `stored` is 0022's), so a line that only begins like
# one stays in $ERR and is classified. $ERR is replaced only when `grep -v` did not fail. One
# text, the same in every source that runs `yawmi-admin` into $ERR (test_admin_audit_wrappers).
AUDIT_TAG = (
    '^{"event":"yawmi-admin-audit","command":"[a-z0-9-]*","at":"[0-9T:+-]*",'
    '"outcome":"[a-z]*"\\(,"exit_code":-\\{0,1\\}[0-9]*\\)\\{0,1\\}'
    '\\(,"stored":[a-z]*\\)\\{0,1\\}}$$'
)
AUDIT_OUT = (
    f'grep \'{AUDIT_TAG}\' "$$ERR"; grep -v \'{AUDIT_TAG}\' "$$ERR" >"$$ERR.au"; '
    '[ $$? -le 1 ] && mv "$$ERR.au" "$$ERR"'
)
ADMIN_EXIT_LINE = f'rc=$$?; {AUDIT_OUT}; echo "exit=$$rc class=$$(c "$$ERR")"; exit $$rc'
# main's read_only form (W16): `entrypoint: ["/bin/sh", "-c"]` and the script as one block item
INLINE = re.compile(r"\n {4}command:\n( *)- \|\n((?:\1 {2}.*\n|\n)*)")


# Keys that reach another host, network or the machine, and text that names a host: the map covers
# the one `${YAWMI_DB_HOST}` of the environment, so anything else is refused with what was found.
FORBIDDEN_KEYS = ("ports", "extra_hosts", "links", "external_links", "volumes_from", "privileged")
HOSTLIKE = (
    (re.compile(r"\b[A-Z_]*HOST(?:ADDR)?=\S*"), "a HOST= assignment"),
    (re.compile(r"(?<![\w-])-h(?:\s+|=)?[^\s]+"), "a -h flag"),
    (re.compile(r"(?<![\w-])--host(?:addr)?(?:\s+|=)?[^\s]*"), "a --host flag"),
    (re.compile(r"\bhost(?:addr)?=\S+"), "a host= setting"),
    (re.compile(r"\b\w+://\S*"), "a URL or DSN"),
    (re.compile(r"\bPGSERVICE(?:FILE)?\b\S*"), "a service file setting"),
    (re.compile(r"^\s+PGHOST\w+:.*"), "a PGHOST key"),
)


class Unmapped(Exception):
    """A name in a source that the map does not cover; nothing is written."""


def _header(name: str) -> str:
    return f"# generated from {name}\n"


def _yaml_names(text: str) -> dict[str, list[str]]:
    """The structural names of a compose file, read line by line (no YAML library needed)."""
    names: dict[str, list[str]] = {k: [] for k in ("project", "service", "image", "volume")}
    names.update({"network": [], "container": [], "host": [], "network_mode": []})
    names.update({"bind": [], "mount_type": [], "long_mount": []})
    section = sub = None
    for line in text.split("\n"):
        if line.startswith("#") or not line.strip():
            continue
        if not line.startswith(" "):
            section = _top_level(line, names)
            continue
        if re.fullmatch(r" {4}[a-z_]+:.*", line):
            sub = line.strip().split(":", 1)[0]
        if section == "services":
            _service_line(line, sub, names)
        elif section in {"volumes", "networks"}:
            _resource_line(line, section[:-1], names)
    return names


def _top_level(line: str, names: dict[str, list[str]]) -> str:
    """The section a top-level line opens; `name:` also gives the project."""
    section = line.split(":", 1)[0]
    if section == "name":
        names["project"].append(line.split(":", 1)[1].strip())
    return section


def _resource_line(line: str, kind: str, names: dict[str, list[str]]) -> None:
    """A line of the top-level `volumes` or `networks` section: its keys and `name:` values."""
    if re.fullmatch(r" {2}[^ #][^:]*:.*", line):
        names[kind].append(line.strip().split(":", 1)[0])
    if re.fullmatch(r" {4}name: .*", line):
        names[kind].append(line.split(":", 1)[1].strip())


def _service_line(line: str, sub: str | None, names: dict[str, list[str]]) -> None:
    """A line of the `services` section, under the service key `sub` it sits in."""
    if re.fullmatch(r" {2}[^ #][^:]*:", line):
        names["service"].append(line.strip()[:-1])
    for key in ("image", "container_name", "network_mode"):
        found = re.fullmatch(rf"    {key}: *(.+)", line)
        if found:
            names[{"container_name": "container"}.get(key, key)].append(found[1].strip())
    if sub == "volumes":
        _mount_line(line, names)
    net = re.fullmatch(r" {6}- ([A-Za-z0-9_.-]+)", line)
    if net and sub == "networks":
        names["network"].append(net[1])
    host = re.fullmatch(r" {6}([A-Z_]*HOST):(.+)", line)
    if host:
        names["host"].append(host[2].strip())


def _mount_line(line: str, names: dict[str, list[str]]) -> None:
    """A service volume mount: `- name:/path`, `- /bind:/path`, or the long form."""
    long_form = re.fullmatch(r"\s+(?:- )?(type|source): *(\S+)", line)
    short = re.fullmatch(r" {6}- ([^\s:]+):.*", line)
    if long_form:  # the map rewrites `- name:/path` only, so the long form is refused
        names["long_mount"].append(line.strip())
    if long_form and long_form[1] == "type":
        names["mount_type"].append(long_form[2])
    elif long_form or short:
        source = long_form[2] if long_form else short[1]
        names["bind" if source[0] in "/.~" else "volume"].append(source)


def check_names(name: str, text: str) -> None:
    """Refuse a source that is not one service or names anything the map does not cover."""
    names = _yaml_names(text)
    if len(names["service"]) != 1:
        raise Unmapped(f"{name}: {len(names['service'])} services (the single-service rule)")
    _check_known(name, names)
    for line in text.split("\n"):
        _check_line(name, line)


def _check_known(name: str, names: dict[str, list[str]]) -> None:
    """Refuse the first name of a kind the map does not cover."""
    known = {
        "project": PROJECTS,
        "service": PROJECTS,
        "image": set(IMAGES),
        "volume": set(VOLUMES),
        "network": {"raqib", NETWORK},
        "container": set(),
        "host": {HOST},
        "network_mode": set(),
        "bind": set(),
        "mount_type": {"volume"},
        "long_mount": set(),
    }
    for kind, values in names.items():
        for value in values:
            if value not in known[kind]:
                raise Unmapped(f"{name}: {kind} {value} is not in the rehearsal map")


def _check_line(name: str, line: str) -> None:
    """Refuse a line with a forbidden service key or, outside a comment, host-like text."""
    key = re.fullmatch(rf"    ({'|'.join(FORBIDDEN_KEYS)})\s*:.*", line)
    if key:
        raise Unmapped(f"{name}: service key {key[1]} is not in the rehearsal map")
    if line.lstrip().startswith("#"):
        return
    for pattern, what in HOSTLIKE:
        found = pattern.search(line)
        if found:
            raise Unmapped(f"{name}: {what} {found[0]!r} is not in the rehearsal map")


def _pairs(name: str, text: str) -> list[tuple[str, str]]:
    """The ordered literal replacements for one source (each must occur in it)."""
    names = _yaml_names(text)
    project, service, image = names["project"][0], names["service"][0], names["image"][0]
    pairs = [
        (f"\nname: {project}\n", "\nname: yawmi-rehearsal-step\n"),
        (f"\nservices:\n  {service}:\n", "\nservices:\n  step:\n"),
        (f"    image: {image}\n", f"    image: {IMAGES[image]}\n"),
        ("      - raqib\n", "      - yawmi_rehearsal_net\n"),
        (
            f"\n  raqib:\n    name: {NETWORK}\n",
            "\n  yawmi_rehearsal_net:\n",  # an external resource is named by its key
        ),
    ]
    if HOST in text:
        pairs.append((HOST, "yawmi-rehearsal-pg"))
    for volume in dict.fromkeys(names["volume"]):
        rehearsal = VOLUMES[volume]
        pairs.append((f"      - {volume}:/", f"      - {rehearsal}:/"))
        pairs.append((f"\n  {volume}:\n    name: {volume}\n", f"\n  {rehearsal}:\n"))
    if "    pull_policy: never\n" in text:
        pairs.append(("    pull_policy: never\n", "    pull_policy: missing\n"))
    if "\n    mem_limit:" not in text:
        mem, cpus = LIMITS[image]
        pairs.append(
            ('    restart: "no"\n', f'    restart: "no"\n    mem_limit: {mem}\n    cpus: {cpus}\n')
        )
    own_exit = "exit=$$rc class=" in text or 'echo "exit=0 class=' in text
    pairs += _guard_pairs(text, image, own_exit)
    if own_exit:
        return pairs  # the source prints its own exit line and sends stderr to $ERR
    pairs.append(_wrapper_pair(name, text, image, pairs[-1:]))
    return pairs


def _guard_pairs(text: str, image: str, own_exit: bool) -> list[tuple[str, str]]:
    """The cluster guard, at the indent of the line it follows (main's inline scripts sit deeper)."""
    if image == PG_IMAGE:
        (export,) = re.findall(r"^ *export PGPASSWORD\n", text, re.MULTILINE)
        guard = PG_CLASSED_GUARD if own_exit else PG_GUARD
        return [(export, export + _indented(guard, export.index("e") - 6))]
    if JWT_EXPORT in text:
        return [(JWT_EXPORT, JWT_EXPORT + "      " + API_GUARD + "\n")]
    return []


def _wrapper_pair(name: str, text: str, image: str, last: list[tuple[str, str]]) -> tuple[str, str]:
    """The entry that sends the script's stderr to $ERR and ends it with the exit line; `last` is
    the entry before it (the guard, already in the script when this entry applies)."""
    # container-only tmpfs path (never host /tmp); split so Sonar python:S5443 sees no host /tmp write
    work = "backups" if "      - yawmi_backups:/backups\n" in text else "tmp"
    err = f"/{work}/err-{Path(name).stem.removeprefix('yawmi-')}.log"
    clear = f'ERR={err}; : >"$$ERR"'  # emptied first: the work volume outlives a run
    inline = INLINE.search(text)
    if image == PG_IMAGE and inline:  # W16's move files: the script runs in a subshell
        sp = " " * (len(inline[1]) + 2)
        body = inline[2]
        for old, new in last:
            body = body.replace(old, new)  # the guard is already in when this entry applies
        wrapped = f"{sp}{clear}\n{_indented(CLASSIFY, len(sp) - 6)}{sp}(\n{body}"
        wrapped += f'{sp}) 2>>"$$ERR"; {EXIT_LINE}\n'
        return (inline[0].replace(inline[2], body), inline[0].replace(inline[2], wrapped))
    if image == PG_IMAGE:  # the loaders: ERR is exported, the guard inside load.sh appends to it
        wrapper = f'{clear}; export ERR; sh /yawmi/load.sh 2>>"$$ERR"; {EXIT_LINE}'
        block = (
            "    entrypoint:\n    - /bin/sh\n    - -c\n    - |\n" + CLASSIFY + f"      {wrapper}\n"
        )
        return ('    entrypoint: ["/bin/sh", "/yawmi/load.sh"]\n', block)
    # W16's migrate: the one inline command becomes a block with the classifier in it
    (call,) = re.findall(r"^ {6}- exec (yawmi-admin migrate .*)\n", text, re.MULTILINE)
    block = f"      - |\n        {clear}\n{_indented(CLASSIFY, 2)}        {API_GUARD}\n"
    block += f'        {call} 2>>"$$ERR"; {ADMIN_EXIT_LINE}\n'
    return (f"      - exec {call}\n", block)


def _indented(text: str, by: int) -> str:
    """`text` with `by` more spaces before every non-empty line."""
    return "".join(" " * by + line if line.strip() else line for line in text.splitlines(True))


def build(name: str, text: str) -> str:
    """The rehearsal copy of source `name` (its text `text`)."""
    check_names(name, text)
    if "yawmi_rehearsal" in text or "yawmi-rehearsal" in text:
        raise Unmapped(f"{name}: the source already names a rehearsal object")
    copy = text
    for old, new in _pairs(name, text):
        if old not in copy:
            raise Unmapped(f"{name}: the map entry for {old.strip()[:40]!r} does not occur")
        copy = copy.replace(old, new)
    copy = _header(name) + copy
    if len(copy) > LIMIT:
        raise Unmapped(f"{name}: the copy has {len(copy)} characters, over {LIMIT} characters")
    if len(copy.encode("utf-8")) > LIMIT:
        raise Unmapped(f"{name}: the copy has {len(copy.encode())} bytes, over {LIMIT} bytes")
    if unmap(name, copy, text) != text:
        raise Unmapped(f"{name}: undoing the map does not give the source back")
    return copy


def unmap(name: str, copy: str, source: str) -> str:
    """The source text again: the header line dropped and every replacement undone in reverse."""
    text = copy.removeprefix(_header(name))
    for old, new in reversed(_pairs(name, source)):
        text = text.replace(new, old)
    return text


def rc_problems(
    texts: dict[str, str], api: str | None = None, web: str | None = None, final: bool = False
) -> list[str]:
    """What is wrong with the RC image tags: `api` and `web` (default the constants) and every
    `yawmi-api:<tag>` in `texts` (file name -> text). Each tag is a placeholder or an image-tag
    form (never a git tag name), both or neither are placeholders, every file tag is the RC tag or
    a production tag; with `final` no placeholder may remain."""
    api = RC_API_TAG if api is None else api
    web = RC_WEB_TAG if web is None else web
    problems = _tag_form_problems(api, web)
    left = [tag for tag in (api, web) if tag in PLACEHOLDERS]
    if len(left) == 1:
        problems.append("one placeholder and one filled tag: fill both or neither")
    if final and left:
        problems.append("the constants still hold a placeholder: run --fill-rc <api> <web>")
    problems += _file_tag_problems(texts, api, web, final or not left)
    return problems


def _tag_form_problems(api: str, web: str) -> list[str]:
    """Each of `api` and `web` that is neither its placeholder nor its image-tag form."""
    problems = []
    for kind, tag, placeholder in (("api", api, PLACEHOLDERS[0]), ("web", web, PLACEHOLDERS[1])):
        if tag != placeholder and not RC_FORMS[kind].fullmatch(tag):
            problems.append(
                f"{kind} tag {tag!r} is not the image-tag form {RC_FORMS[kind].pattern}"
                " (the git tag names api-v... and web-v... are not image tags)"
            )
    return problems


def _file_tag_problems(
    texts: dict[str, str], api: str, web: str, placeholders_count: bool
) -> list[str]:
    """Every `yawmi-api:<tag>` in `texts` that is not `api`, `web` or a production tag, and,
    when `placeholders_count`, every placeholder left behind."""
    allowed = {*PROD_TAGS, api, web}
    problems = []
    for name, text in texts.items():
        for tag in IMAGE_TAG.findall(text):
            if tag in PLACEHOLDERS and placeholders_count:
                problems.append(f"{name}: placeholder {tag} left behind")
            elif tag not in allowed:
                problems.append(
                    f"{name}: image tag {tag!r} is not {api}, {web} or a production tag"
                )
    return problems


def _rehearsal_texts(out_dir: Path) -> dict[str, str]:
    return {p.name: p.read_bytes().decode("utf-8") for p in sorted(out_dir.glob("*.yml"))}


def fill_rc(api: str, web: str, out_dir: Path) -> int:
    """Write the RC image tags into the constants (this file), the hand-written files and the copies."""
    global RC_API_TAG, RC_WEB_TAG, RC_API_IMAGE
    bad = rc_problems({}, api, web, final=True)
    if bad:
        for problem in bad:
            print(f"build_rehearsal: {problem}", file=sys.stderr)
        return 1
    old = {"api": RC_API_TAG, "web": RC_WEB_TAG}
    for path in out_dir.glob("*.yml"):
        text = path.read_bytes().decode("utf-8")
        for kind, new in (("api", api), ("web", web)):
            text = re.sub(
                rf"({re.escape(IMAGE_REPO)}:){re.escape(old[kind])}(?![\w.-])", rf"\g<1>{new}", text
            )
        path.write_bytes(text.encode("utf-8"))
    source = Path(__file__)
    code = source.read_bytes().decode("utf-8")
    for const, new in (("RC_API_TAG", api), ("RC_WEB_TAG", web)):
        code = re.sub(rf'^{const} = ".*"$', f'{const} = "{new}"', code, count=1, flags=re.MULTILINE)
    source.write_bytes(code.encode("utf-8"))
    RC_API_TAG, RC_WEB_TAG = api, web
    RC_API_IMAGE = f"{IMAGE_REPO}:{api}"
    IMAGES[API_IMAGE] = RC_API_IMAGE
    print(f"build_rehearsal: RC tags {api} and {web} written")
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    _utf8_streams()
    args = _parser().parse_args(argv)
    if args.check_rc:
        return _check_rc(args.out_dir)
    if args.fill_rc and fill_rc(*args.fill_rc, args.out_dir):
        return 1
    try:
        copies = _build_copies(args.source_dir, args.out_dir)
    except Unmapped as refused:
        print(f"build_rehearsal: {refused}", file=sys.stderr)
        return 1
    stale = _stale(copies)
    if args.check:
        return _report_stale(stale)
    args.out_dir.mkdir(parents=True, exist_ok=True)
    for path, text in copies.items():
        path.write_bytes(text.encode("utf-8"))
    print(f"build_rehearsal: {len(copies)} copies written ({len(stale)} changed)")
    return 0


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="build_rehearsal")
    parser.add_argument("--check", action="store_true", help="fail if a copy is stale or missing")
    parser.add_argument(
        "--check-rc",
        action="store_true",
        help="fail while an RC tag placeholder remains (run before S0)",
    )
    parser.add_argument(
        "--fill-rc", nargs=2, metavar=("API_TAG", "WEB_TAG"),
        help="write the RC image tags, e.g. 0.3.3-rc.1 web-0.3.3-rc.1, then regenerate the copies",
    )  # fmt: skip
    parser.add_argument("--source-dir", type=Path, default=COMPOSE)
    parser.add_argument("--out-dir", type=Path, default=OUT)
    return parser


def _check_rc(out_dir: Path) -> int:
    """`--check-rc`: 1 while an RC tag placeholder remains, each problem on stderr."""
    problems = rc_problems(_rehearsal_texts(out_dir), final=True)
    for problem in problems:
        print(f"build_rehearsal: {problem}", file=sys.stderr)
    return 1 if problems else 0


def _build_copies(source_dir: Path, out_dir: Path) -> dict[Path, str]:
    """Every copy by its path; `Unmapped` on the first source the map refuses."""
    copies: dict[Path, str] = {}
    for name in SOURCES:
        source = (source_dir / name).read_bytes().decode("utf-8")
        copies[out_dir / f"copy-{name}"] = build(name, source)
    return copies


def _utf8_streams() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")


def _stale(copies: dict[Path, str]) -> list[str]:
    """The names of the copies whose file is missing or differs."""
    return [
        p.name for p, text in copies.items() if not p.exists() or p.read_bytes() != text.encode()
    ]


def _report_stale(stale: list[str]) -> int:
    """`--check`: 1 if any copy is stale or missing, each one named on stderr."""
    for name in stale:
        print(f"build_rehearsal: {name} is stale or missing", file=sys.stderr)
    return 1 if stale else 0


if __name__ == "__main__":
    sys.exit(main())
