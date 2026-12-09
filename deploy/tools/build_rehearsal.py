"""Rehearsal copies of production one-off compose files (W19 Stage P).

    python -I deploy/tools/build_rehearsal.py            # writes deploy/rehearsal/copy-<source>
    python -I deploy/tools/build_rehearsal.py --check    # exit 1 if a copy is stale or missing

Standard library only. Each copy is its source with a fixed substitution map applied and nothing
else, so the rehearsal runs the bytes W20 will run on production, moved onto the rehearsal
cluster:

* volumes `raqib_secrets` -> `yawmi_rehearsal_admin`, `yawmi_secrets` -> `yawmi_rehearsal_app`,
  `yawmi_backups` -> `yawmi_rehearsal_work` (each still `external: true`);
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
  does not print them itself (the loaders, W16's files); the classifier is `CLASSIFY`.

A source with more than one service, or a volume, network, project, service, container, host or
image the map does not cover, is refused with its name and nothing is written. Every copy is
checked to give its source back byte for byte when the map is undone (`unmap`).
"""

import argparse
import re
import sys
from collections.abc import Sequence
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
COMPOSE = ROOT / "deploy" / "compose"
OUT = ROOT / "deploy" / "rehearsal"

# The release-candidate tag is fixed when W18 closes (W19 precondition 3): one literal here and in
# the hand-written rehearsal files; the leader replaces `<rc-api-tag>` everywhere, then re-runs this.
API_IMAGE = "ghcr.io/nexgen94/yawmi-api:0.3.1"
RC_API_IMAGE = "ghcr.io/nexgen94/yawmi-api:<rc-api-tag>"
PG_IMAGE = "postgres:16-alpine"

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
}
IMAGES = {API_IMAGE: RC_API_IMAGE, PG_IMAGE: PG_IMAGE}
HOST = "${YAWMI_DB_HOST:?YAWMI_DB_HOST is required}"
NETWORK = "${RAQIB_NETWORK:-raqib_internal}"
LIMITS = {PG_IMAGE: ("256m", "0.5"), API_IMAGE: ("384m", "0.5")}

PG_GUARD = (
    "      [ \"$$(psql -d postgres -Atc 'SHOW cluster_name')\" = yawmi_rehearsal ]"
    " || { echo guard=refused; exit 1; }\n"
)
API_GUARD = (
    'yawmi-entrypoint python -I -c "import asyncio,os,sys,asyncpg;l=asyncio.new_event_loop();'
    "c=l.run_until_complete(asyncpg.connect(os.environ['YAWMI_DATABASE_URL']));"
    "n=l.run_until_complete(c.fetchval('SHOW cluster_name'));l.run_until_complete(c.close());"
    'sys.exit(n!=\'yawmi_rehearsal\')" 2>>"$$ERR" || { echo guard=refused; exit 1; }'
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
CLASSIFY_CONFIG = "  classify:\n    content: |\n" + CLASSIFY  # sourced by the wrapper: defines c()
CLASSIFY_MOUNT = "      - source: classify\n        target: /yawmi/c.sh\n"


class Unmapped(Exception):
    """A name in a source that the map does not cover; nothing is written."""


def _header(name: str) -> str:
    return f"# Rehearsal copy of deploy/compose/{name} (build_rehearsal.py; do not edit)\n"


def _yaml_names(text: str) -> dict[str, list[str]]:
    """The structural names of a compose file, read line by line (no YAML library needed)."""
    names: dict[str, list[str]] = {k: [] for k in ("project", "service", "image", "volume")}
    names.update({"network": [], "container": [], "host": [], "network_mode": []})
    section = sub = None
    for line in text.split("\n"):
        if line.startswith("#") or not line.strip():
            continue
        if not line.startswith(" "):
            section = line.split(":", 1)[0]
            if section == "name":
                names["project"].append(line.split(":", 1)[1].strip())
            continue
        if re.fullmatch(r"    [a-z_]+:.*", line):
            sub = line.strip().split(":", 1)[0]
        if section == "services" and re.fullmatch(r"  [^ #][^:]*:", line):
            names["service"].append(line.strip()[:-1])
        if section in {"volumes", "networks"} and re.fullmatch(r"  [^ #][^:]*:.*", line):
            names[section[:-1]].append(line.strip().split(":", 1)[0])
        if section in {"volumes", "networks"} and re.fullmatch(r"    name: .*", line):
            names[section[:-1]].append(line.split(":", 1)[1].strip())
        if section != "services":
            continue
        for key in ("image", "container_name", "network_mode"):
            found = re.fullmatch(rf"    {key}: *(.+)", line)
            if found:
                names[{"container_name": "container"}.get(key, key)].append(found[1].strip())
        mount = re.fullmatch(r"      - ([A-Za-z0-9_.-]+):/.*", line)
        if mount and sub == "volumes":
            names["volume"].append(mount[1])
        net = re.fullmatch(r"      - ([A-Za-z0-9_.-]+)", line)
        if net and sub == "networks":
            names["network"].append(net[1])
        host = re.fullmatch(r"      ([A-Z_]*HOST): *(.+)", line)
        if host:
            names["host"].append(host[2].strip())
    return names


def check_names(name: str, text: str) -> None:
    """Refuse a source that is not one service or names anything the map does not cover."""
    names = _yaml_names(text)
    if len(names["service"]) != 1:
        raise Unmapped(f"{name}: {len(names['service'])} services (the single-service rule)")
    known = {
        "project": PROJECTS,
        "service": PROJECTS,
        "image": set(IMAGES),
        "volume": set(VOLUMES),
        "network": {"raqib", NETWORK},
        "container": set(),
        "host": {HOST},
        "network_mode": set(),
    }
    for kind, values in names.items():
        for value in values:
            if value not in known[kind]:
                raise Unmapped(f"{name}: {kind} {value} is not in the rehearsal map")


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
            "\n  yawmi_rehearsal_net:\n    name: yawmi_rehearsal_net\n",
        ),
    ]
    if HOST in text:
        pairs.append((HOST, "yawmi-rehearsal-pg"))
    for volume in dict.fromkeys(names["volume"]):
        rehearsal = VOLUMES[volume]
        pairs.append((f"      - {volume}:/", f"      - {rehearsal}:/"))
        pairs.append(
            (f"\n  {volume}:\n    name: {volume}\n", f"\n  {rehearsal}:\n    name: {rehearsal}\n")
        )
    if "    pull_policy: never\n" in text:
        pairs.append(("    pull_policy: never\n", "    pull_policy: missing\n"))
    if "\n    mem_limit:" not in text:
        mem, cpus = LIMITS[image]
        pairs.append(
            ('    restart: "no"\n', f'    restart: "no"\n    mem_limit: {mem}\n    cpus: {cpus}\n')
        )
    # the cluster guard
    if image == PG_IMAGE:
        pairs.append(("      export PGPASSWORD\n", "      export PGPASSWORD\n" + PG_GUARD))
    elif JWT_EXPORT in text:
        pairs.append((JWT_EXPORT, JWT_EXPORT + "      " + API_GUARD + "\n"))
    if "exit=$$rc class=" in text or 'echo "exit=0 class=' in text:
        return pairs  # the source prints its own exit line and sends stderr to $ERR
    work = "/backups" if "      - yawmi_backups:/backups\n" in text else "/tmp"
    err = f"{work}/err-{Path(name).stem}.log"
    exit_line = 'rc=$$?; echo "exit=$$rc class=$$(. /yawmi/c.sh; c "$$ERR")"; exit $$rc'
    if image == PG_IMAGE:
        wrapper = f'ERR={err}; /bin/sh /yawmi/load.sh 2>>"$$ERR"; {exit_line}'
        pairs.append(
            (
                '    entrypoint: ["/bin/sh", "/yawmi/load.sh"]\n',
                "    entrypoint:\n      - /bin/sh\n      - -c\n      - '" + wrapper + "'\n",
            )
        )
        pairs.append(
            (
                "        target: /yawmi/load.sh\n",
                "        target: /yawmi/load.sh\n" + CLASSIFY_MOUNT,
            )
        )
        pairs.append(("\nconfigs:\n  load:\n", "\nconfigs:\n" + CLASSIFY_CONFIG + "  load:\n"))
    else:  # W16's migrate: one inline command
        pairs.append(
            (
                "      - exec yawmi-admin migrate ",
                f"      - ERR={err}; {API_GUARD}; yawmi-admin migrate ",
            )
        )
        pairs.append(("$$YAWMI_MIGRATE_ARGS\n", f'$$YAWMI_MIGRATE_ARGS 2>>"$$ERR"; {exit_line}\n'))
        pairs.append(("    cpus: 0.5\n", "    cpus: 0.5\n    configs:\n" + CLASSIFY_MOUNT))
        pairs.append(("\nvolumes:\n", "\nconfigs:\n" + CLASSIFY_CONFIG + "volumes:\n"))
    return pairs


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
    if unmap(name, copy, text) != text:
        raise Unmapped(f"{name}: undoing the map does not give the source back")
    return copy


def unmap(name: str, copy: str, source: str) -> str:
    """The source text again: the header line dropped and every replacement undone in reverse."""
    text = copy.removeprefix(_header(name))
    for old, new in reversed(_pairs(name, source)):
        text = text.replace(new, old)
    return text


def main(argv: Sequence[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(prog="build_rehearsal")
    parser.add_argument("--check", action="store_true", help="fail if a copy is stale or missing")
    parser.add_argument("--source-dir", type=Path, default=COMPOSE)
    parser.add_argument("--out-dir", type=Path, default=OUT)
    args = parser.parse_args(argv)
    copies: dict[Path, str] = {}
    try:
        for name in SOURCES:
            source = (args.source_dir / name).read_bytes().decode("utf-8")
            copies[args.out_dir / f"copy-{name}"] = build(name, source)
    except Unmapped as refused:
        print(f"build_rehearsal: {refused}", file=sys.stderr)
        return 1
    stale = [
        p.name for p, text in copies.items() if not p.exists() or p.read_bytes() != text.encode()
    ]
    if args.check:
        for name in stale:
            print(f"build_rehearsal: {name} is stale or missing", file=sys.stderr)
        return 1 if stale else 0
    args.out_dir.mkdir(parents=True, exist_ok=True)
    for path, text in copies.items():
        path.write_bytes(text.encode("utf-8"))
    print(f"build_rehearsal: {len(copies)} copies written ({len(stale)} changed)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
