"""W19 Stage P: the rehearsal compose files under `deploy/rehearsal/`.

Static rules for every file (the copies `copy-*.yml` that `deploy/tools/build_rehearsal.py`
writes, and the hand-written `yawmi-rehearsal-*.yml`): Docker Manager limits, rehearsal-only
names, external declarations, limits, the cluster guard; and the generator's own contract (a copy
is its source with the map applied and nothing else; an unmapped name is refused). The guard is
also run against the test cluster.
"""

import asyncio
import importlib.util
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit

import asyncpg
import pytest
from migrate_harness import DSN, needs_db
from rehearsal_harness import (
    COMPOSE,
    REHEARSAL,
    backups_folder,
    compose,
    config,
    localise,
    need_tools,
    run_compose,
    run_dir,
    run_script,
)

REPO = REHEARSAL.parents[1]
GENERATOR = REPO / "deploy" / "tools" / "build_rehearsal.py"
CHECK = REPO / "deploy" / "tools" / "check_compose.py"
_spec = importlib.util.spec_from_file_location("build_rehearsal", GENERATOR)
build_rehearsal = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(build_rehearsal)

COPIES = sorted(REHEARSAL.glob("copy-*.yml"))
FETCH = REHEARSAL / "yawmi-rehearsal-fetch.yml"
FILES = sorted(REHEARSAL.glob("*.yml"))
PRODUCTION_NAMES = (
    "raqib_internal",
    "raqib_secrets",
    "raqib_backup",
    "yawmi_secrets",
    "yawmi_backups",
    "n8n",
)
REHEARSAL_NAME = re.compile(r"^yawmi[_-]rehearsal[_-]")


def _text(path: Path) -> str:
    return path.read_bytes().decode("utf-8")


def test_every_source_is_copied() -> None:
    assert [p.name for p in COPIES] == sorted(f"copy-{n}" for n in build_rehearsal.SOURCES)


@pytest.mark.parametrize("path", FILES, ids=lambda p: p.name)
def test_rehearsal_files_pass_check_compose(path: Path) -> None:
    done = subprocess.run(
        [sys.executable, "-I", str(CHECK), str(path)], capture_output=True, check=False
    )
    assert done.returncode == 0, done.stdout.decode("utf-8", "replace")
    raw = path.read_bytes()
    assert b"\r" not in raw and len(raw.decode("utf-8")) <= 8192
    assert ":latest" not in raw.decode("utf-8")


def test_copies_differ_only_by_the_map() -> None:
    for copy in COPIES:
        name = copy.name.removeprefix("copy-")
        source = _text(COMPOSE / name)
        assert build_rehearsal.build(name, source) == _text(copy)
        assert build_rehearsal.unmap(name, _text(copy), source) == source
    assert build_rehearsal.main(["--check"]) == 0


@pytest.mark.parametrize(
    "addition",
    [
        "  extra_volume:\n    name: extra_volume\n    external: true\n",
    ],
)
def test_generator_refuses_unmapped_names(tmp_path: Path, addition: str) -> None:
    src, out = tmp_path / "src", tmp_path / "out"
    src.mkdir()
    for name in build_rehearsal.SOURCES:
        (src / name).write_bytes((COMPOSE / name).read_bytes())
    target = src / "yawmi-dump.yml"
    target.write_bytes(_text(target).replace("\nvolumes:\n", "\nvolumes:\n" + addition).encode())
    done = subprocess.run(
        [sys.executable, "-I", str(GENERATOR), "--source-dir", str(src), "--out-dir", str(out)],
        capture_output=True,
        check=False,
    )
    assert done.returncode == 1 and "extra_volume" in done.stderr.decode()
    assert not out.exists()


@pytest.mark.parametrize(
    ("old", "new", "named"),
    [
        ("      - raqib\n", "      - raqib\n      - other_net\n", "other_net"),
        ("      PGUSER: raqib_admin\n", "      PGUSER: raqib_admin\n      XHOST: db2\n", "db2"),
        ("    image: postgres:16-alpine\n", "    image: postgres:17-alpine\n", "postgres:17"),
    ],
)
def test_generator_refuses_unmapped_network_host_image(old: str, new: str, named: str) -> None:
    source = _text(COMPOSE / "yawmi-dump.yml")
    assert old in source
    with pytest.raises(build_rehearsal.Unmapped, match=re.escape(named)):
        build_rehearsal.build("yawmi-dump.yml", source.replace(old, new))


_AFTER_PW = "      export PGPASSWORD\n"
_BACKUPS = "      - yawmi_backup_daily:/backups\n"
_RESTART = '    restart: "no"\n'


@pytest.mark.parametrize(
    ("old", "new", "named"),
    [
        (_AFTER_PW, _AFTER_PW + "      PGHOST=db2.internal\n", "PGHOST=db2.internal"),
        (_AFTER_PW, _AFTER_PW + "      HOST=db2\n", "HOST=db2"),
        (_AFTER_PW, _AFTER_PW + "      psql -h db2 -c 'select 1'\n", "-h db2"),
        (_AFTER_PW, _AFTER_PW + "      pg_dump 'host=db2 dbname=x'\n", "host=db2"),
        (_AFTER_PW, _AFTER_PW + "      psql 'postgresql://u@db2/x'\n", "postgresql://u@db2/x"),
        (_BACKUPS, _BACKUPS + "      - /srv/data:/data\n", "/srv/data"),
        (_BACKUPS, _BACKUPS + "      - ./data:/data\n", "./data"),
        (
            _BACKUPS,
            _BACKUPS + "      - type: volume\n        source: other_vol\n        target: /d\n",
            "other_vol",
        ),
        (
            _BACKUPS,
            _BACKUPS + "      - type: bind\n        source: /srv\n        target: /d\n",
            "bind",
        ),
        (_AFTER_PW, _AFTER_PW + "      psql --host db2 -c 'select 1'\n", "--host db2"),
        (_AFTER_PW, _AFTER_PW + "      psql --host=db2 -c 'select 1'\n", "--host=db2"),
        (
            _AFTER_PW,
            _AFTER_PW + "      pg_dump 'hostaddr=10.0.0.9 dbname=x'\n",
            "hostaddr=10.0.0.9",
        ),
        (_AFTER_PW, _AFTER_PW + "      PGHOSTADDR=10.0.0.9\n", "PGHOSTADDR=10.0.0.9"),
        (_AFTER_PW, _AFTER_PW + "      export PGSERVICE=other\n", "PGSERVICE=other"),
        (_AFTER_PW, _AFTER_PW + "      PGSERVICEFILE=/x/pg_service.conf\n", "PGSERVICEFILE"),
        (
            "      PGUSER: raqib_admin\n",
            "      PGUSER: raqib_admin\n      PGHOSTADDR: 10.0.0.9\n",
            "PGHOSTADDR: 10.0.0.9",
        ),
        (
            "      PGUSER: raqib_admin\n",
            "      PGUSER: raqib_admin\n      PGSERVICE: other\n",
            "PGSERVICE",
        ),
        (
            _BACKUPS,
            _BACKUPS
            + "      - type: volume\n        source: yawmi_backup_daily\n        target: /d\n",
            "type: volume",
        ),
        (_RESTART, _RESTART + '    ports:\n      - "5432:5432"\n', "ports"),
        (_RESTART, _RESTART + '    extra_hosts:\n      - "db2:db3"\n', "extra_hosts"),
        (_RESTART, _RESTART + "    links:\n      - other\n", "links"),
        (_RESTART, _RESTART + "    external_links:\n      - other\n", "external_links"),
        (_RESTART, _RESTART + "    volumes_from:\n      - other\n", "volumes_from"),
        (_RESTART, _RESTART + "    network_mode: host\n", "network_mode"),
        (_RESTART, _RESTART + "    privileged: true\n", "privileged"),
    ],
)
def test_generator_refuses_unmapped_host_like_text(old: str, new: str, named: str) -> None:
    """Host-like text the map does not cover is refused with what it found: a HOST= or HOSTADDR=
    assignment, a -h or --host flag, a host=, hostaddr= or URL connection string, a service file,
    a PGHOST... key other than the mapped PGHOST, a bind, an unmapped or long-form volume mount
    (even of a mapped volume: the map rewrites the short form only), and the keys that reach
    other hosts, networks or the machine."""
    source = _text(COMPOSE / "yawmi-dump.yml")
    assert old in source
    with pytest.raises(build_rehearsal.Unmapped, match=re.escape(named)):
        build_rehearsal.build("yawmi-dump.yml", source.replace(old, new, 1))


def test_every_real_source_still_builds() -> None:
    for name in build_rehearsal.SOURCES:
        build_rehearsal.build(name, _text(COMPOSE / name))


def _shell(service: dict) -> str:
    """The shell text a service runs: a `sh -c` entrypoint's script, a `sh -c` command's script, or
    the one command string after `entrypoint: ["/bin/sh", "-c"]` (main's inline form)."""
    entry, command = service.get("entrypoint") or [], service.get("command") or []
    if len(entry) == 2 and entry[1].startswith("/yawmi/"):  # a mounted script: see its config
        return ""
    if len(entry) == 3 and entry[1] == "-c":
        return entry[2]
    if command[1:2] == ["-c"]:
        return command[2]
    assert entry == ["/bin/sh", "-c"] and len(command) == 1, service
    return command[0]


def _script_lines(path: Path) -> list[str]:
    """Every non-empty line the container runs: the service's shell text, then its configs."""
    data = compose(path)
    (service,) = data["services"].values()
    texts = [_shell(service)] + [c["content"] for c in (data.get("configs") or {}).values()]
    return [line.strip() for text in texts for line in text.splitlines() if line.strip()]


@pytest.mark.parametrize("name", build_rehearsal.SOURCES)
def test_every_copy_keeps_every_line_of_its_source_script_in_order(name: str) -> None:
    """Read as YAML, the copy still runs the whole source script: a map line inserted with the wrong
    indent would end a block scalar early and drop the lines after it (undoing the map on the text
    would not notice)."""
    copy = _script_lines(REHEARSAL / f"copy-{name}")
    position = 0
    for line in _script_lines(COMPOSE / name):
        # migrate's `exec` goes so the exit line runs after it; the call itself is kept
        line = line.removeprefix("exec ")
        found = [i for i, kept in enumerate(copy) if i >= position and line in kept]
        assert found, f"copy-{name} lost: {line[:60]}"
        position = found[0] + 1


def _executed_script(path: Path) -> str:
    """The shell code a compose file runs (inline script plus any mounted `load.sh`), comments and
    heredocs stripped so a static order check sees only real shell commands."""
    data = compose(path)
    (service,) = data["services"].values()
    parts = [_shell(service)]
    if "load" in (data.get("configs") or {}):
        parts.append(data["configs"]["load"]["content"])
    text = "\n".join(parts)
    text = re.sub(r"<<'(\w+)'\n.*?\n\1\n", "\n", text, flags=re.DOTALL)
    return "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("#"))


@pytest.mark.parametrize("path", COPIES, ids=lambda p: p.name)
def test_every_copy_runs_its_guard_and_prints_its_exit_line(path: Path) -> None:
    """Parsed, each copy's script holds the cluster guard before any database or admin tool call
    and the `exit=<n> class=<word>` line, and a read-only copy mounts no config at all."""
    data = compose(path)
    (service,) = data["services"].values()
    lines = _script_lines(path)
    assert any("SHOW cluster_name" in line and "guard=refused" in line for line in lines)
    assert any(
        'exit=$$rc class=$$(c "$$ERR")' in line or 'echo "exit=0 class=' in line for line in lines
    )
    assert any(line.startswith("c() {") or line == "c() {" for line in lines), path.name
    if service.get("read_only") is True:
        assert "configs" not in service and "configs" not in data, path.name
    script = _executed_script(path)
    guard = re.search(r"[^\n]*SHOW cluster_name[^\n]*guard=refused[^\n]*", script)
    assert guard, path.name
    tool = re.compile(r"(?<![\w./=$-])(psql|pg_dump|pg_restore|yawmi-admin)(?=\s)")
    assert not tool.search(script[: guard.start()]), f"{path.name}: DB call before cluster guard"
    after = tool.search(script, guard.end())
    assert after and guard.start() < after.start(), f"{path.name}: no DB call after cluster guard"


def test_generator_refuses_an_output_over_8192_characters_or_bytes() -> None:
    source = _text(COMPOSE / "yawmi-dump.yml")
    pad = "name: yawmi-loader\n"
    long_ascii = source.replace(pad, "# " + "x" * 8200 + "\n" + pad, 1)
    with pytest.raises(build_rehearsal.Unmapped, match="8192 characters"):
        build_rehearsal.build("yawmi-dump.yml", long_ascii)
    # under 8192 characters but over 8192 bytes: two bytes each
    wide = source.replace(pad, "# " + "ي" * 2400 + "\n" + pad, 1)
    with pytest.raises(build_rehearsal.Unmapped, match="8192 bytes"):
        build_rehearsal.build("yawmi-dump.yml", wide)


def _wrapped(name: str) -> bool:
    """A source the generator wraps: it prints no exit line of its own."""
    text = _text(COMPOSE / name)
    return "exit=$$rc class=" not in text and 'echo "exit=0 class=' not in text


def test_the_error_file_is_cleared_before_a_copy_appends_to_it() -> None:
    """Every copy the generator wraps starts its `$ERR` empty, on the persistent work volume or on
    /tmp (a scratch folder that outlives a step in the dress): a failed earlier run must not
    colour this run's class."""
    checked = 0
    for name in [n for n in build_rehearsal.SOURCES if _wrapped(n)]:
        text = _text(REHEARSAL / f"copy-{name}")
        found = re.search(r"ERR=/(?:backups|tmp)/\S+?;", text)
        assert found, name
        checked += 1
        first_append = text.index('2>>"$$ERR"', found.end())
        cleared = re.search(r'(?:: |true )>"\$\$ERR"', text[found.end() :])
        assert cleared and found.end() + cleared.start() < first_append, name
    assert checked >= 7  # migrate, the two move files, four loaders


def test_no_service_outside_fetch_has_a_route_or_extra_host() -> None:
    for path in FILES:
        if path == FETCH:
            continue
        for name, service in compose(path)["services"].items():
            assert service.get("network_mode", "none") == "none", f"{path.name}: {name}"
            for key in ("ports", "extra_hosts", "links", "external_links", "privileged"):
                assert key not in service, f"{path.name}: {name} has {key}"


def _mounts_admin(service: dict) -> bool:
    return any(
        isinstance(v, str) and v.split(":")[1:2] == ["/run/raqib"]
        for v in service.get("volumes") or []
    )


def _can_read_0400_owned_by_70(service: dict) -> bool:
    """`admin_pw` is 70:70 0400: readable by uid 70, or by root with DAC_READ_SEARCH / DAC_OVERRIDE
    (a root container that does not drop its capabilities has it, the Docker default)."""
    user = str(service.get("user", ""))
    caps = set(service.get("cap_add") or [])
    if user == "70:70" or caps & {"DAC_READ_SEARCH", "DAC_OVERRIDE"}:
        return True
    return user in {"", "0", "0:0", "root"} and "ALL" not in (service.get("cap_drop") or [])


def test_rehearsal_read_only_admin_pw_steps_use_dac_read_search_not_override() -> None:
    """counts, fetch and lastresort only read `admin_pw` (and S6d's 0600 dump); they need
    DAC_READ_SEARCH, never the write override DAC_OVERRIDE. restore needs write override to clear
    the 70:70 0700 daily volume on reset and documents why."""
    for stem in ("counts", "fetch", "lastresort"):
        (service,) = compose(_hand(stem))["services"].values()
        assert service["cap_add"] == ["DAC_READ_SEARCH"], stem
    restore_text = _text(_hand("restore"))
    (restore_svc,) = compose(_hand("restore"))["services"].values()
    assert "DAC_OVERRIDE" in restore_svc["cap_add"]
    assert (
        "DAC_OVERRIDE" in restore_text
        and "daily"
        in restore_text.split("DAC_OVERRIDE")[0].splitlines()[-1]
        + restore_text.split("DAC_OVERRIDE")[1].splitlines()[0]
        or "write override" in restore_text.lower()
    )


ADMIN_PW_FILES = sorted(
    p
    for p in (REPO / "deploy").rglob("*.yml")
    if "admin_pw" in _text(p) and "services" in (compose(p) or {})
)


def test_admin_pw_files_were_found() -> None:
    assert len(ADMIN_PW_FILES) >= 25


@pytest.mark.parametrize("path", ADMIN_PW_FILES, ids=lambda p: f"{p.parent.name}/{p.name}")
def test_every_step_that_reads_admin_pw_can_read_it(path: Path) -> None:
    """Production's `admin_pw` is 70:70 0400. A step that mounts it with `cap_drop: ALL` and no
    `cap_add: DAC_OVERRIDE` runs as root without the right to read it; give it `user: "70:70"`
    when it needs no root-only action, else `DAC_OVERRIDE`."""
    for name, service in compose(path)["services"].items():
        if _mounts_admin(service):
            assert _can_read_0400_owned_by_70(service), f"{path.name}: {name} cannot read admin_pw"


def test_wipe_keeps_only_the_one_capability_it_needs() -> None:
    (service,) = compose(_hand("wipe"))["services"].values()
    assert service["cap_drop"] == ["ALL"] and service["cap_add"] == ["DAC_OVERRIDE"]
    assert service["security_opt"] == ["no-new-privileges:true"]


def test_generator_refuses_two_services() -> None:
    source = _text(COMPOSE / "yawmi-dump.yml")
    twice = source.replace(
        "\nservices:\n", "\nservices:\n  second:\n    image: postgres:16-alpine\n"
    )
    with pytest.raises(build_rehearsal.Unmapped, match="2 services"):
        build_rehearsal.build("yawmi-dump.yml", twice)


@pytest.mark.parametrize("path", [p for p in FILES if p != FETCH], ids=lambda p: p.name)
def test_only_fetch_touches_production_names(path: Path) -> None:
    body = "\n".join(line for line in _text(path).split("\n") if not line.startswith("#"))
    for name in PRODUCTION_NAMES:
        assert name not in body, f"{path.name} names {name}"
    for label in re.findall(r"traefik\.[A-Za-z0-9_.-]+=?[^\s\"']*", body):
        assert label == "traefik.enable=false", label


@pytest.mark.parametrize("path", [p for p in FILES if p != FETCH], ids=lambda p: p.name)
def test_every_name_is_rehearsal(path: Path) -> None:
    data = compose(path)
    names = [data["name"]]
    for section in ("volumes", "networks"):
        for key, spec in (data.get(section) or {}).items():
            names += [key, (spec or {}).get("name", key)]
    for service in data["services"].values():
        names += [service["container_name"]] if "container_name" in service else []
        names += list(service.get("networks") or [])
        names += [m.split(":", 1)[0] for m in service.get("volumes") or [] if ":" in m]
    for name in names:
        assert REHEARSAL_NAME.match(name), f"{path.name}: {name}"


OWNED = {"yawmi-rehearsal-db.yml", "yawmi-rehearsal-idle-db.yml"}


@pytest.mark.parametrize("path", [p for p in FILES if p.name not in OWNED], ids=lambda p: p.name)
def test_external_declarations(path: Path) -> None:
    data = compose(path)
    for section in ("volumes", "networks"):
        for key, spec in (data.get(section) or {}).items():
            assert (spec or {}).get("external") is True, f"{path.name}: {section} {key}"


@pytest.mark.parametrize("path", FILES, ids=lambda p: p.name)
def test_every_service_has_limits(path: Path) -> None:
    for name, service in compose(path)["services"].items():
        assert service.get("mem_limit") and service.get("cpus"), f"{path.name}: {name}"


@pytest.mark.parametrize("path", FILES, ids=lambda p: p.name)
def test_container_names_and_single_step_service(path: Path) -> None:
    data = compose(path)
    for service in data["services"].values():
        if "container_name" in service:
            assert service["container_name"].startswith("yawmi-rehearsal-")
    if data["name"] in {"yawmi-rehearsal-step", "yawmi-rehearsal-envtest"}:
        assert list(data["services"]) == ["step"]


def test_classify_is_one_text() -> None:
    """The classify function is the same text in every file that carries it."""
    for path in [*FILES, *(COMPOSE / n for n in build_rehearsal.SOURCES)]:
        text = _text(path)
        for indent in re.findall(r"^( *)c\(\) \{\n", text, re.MULTILINE):
            by = len(indent) - 6  # a script inside a block item sits deeper
            assert build_rehearsal._indented(build_rehearsal.CLASSIFY, by) in text, path.name


_WORD = re.compile(r"'(\w+):([^']+)'")


def short_classifier_problems(text: str) -> list[str]:
    """The counts file keeps the 8192-character limit with a one-line `c()`: a cut of CLASSIFY.
    Every word of it is a CLASSIFY word, in CLASSIFY's order, and every pattern it greps for is
    part of one of that word's patterns (a shorter spelling is allowed, a new one is not)."""
    full = [(name, pattern.split("|")) for name, pattern in _WORD.findall(build_rehearsal.CLASSIFY)]
    order = [name for name, _ in full]
    problems = []
    for line in text.split("\n"):
        if not line.lstrip().startswith("c() { [ -s"):
            continue
        words = _WORD.findall(line)
        names = [name for name, _ in words]
        if [n for n in order if n in names] != names:
            problems.append(f"words {names} are not a cut of CLASSIFY in its order")
        for name, pattern in words:
            parts = dict(full).get(name, [])
            problems += [
                f"{name}: {alt!r} is not in CLASSIFY"
                for alt in pattern.split("|")
                if not any(alt in part for part in parts)
            ]
    return problems


def test_the_one_line_classifier_is_a_cut_of_the_classifier() -> None:
    """`test_classify_is_one_text` covers the multi-line form; this covers the counts file's."""
    checked = 0
    for path in FILES:
        text = _text(path)
        if "      c() { [ -s" in text:
            checked += 1
            assert short_classifier_problems(text) == [], path.name
    assert checked == 1
    line = "      c() { [ -s x ]; for w in 'timeout:timed out|canceling' 'cluster:cluster_name'; do"
    assert any("order" in p for p in short_classifier_problems(line))
    assert any(
        "'bogus'" in p for p in short_classifier_problems(line.replace("canceling", "bogus"))
    )
    assert any("nope" in p for p in short_classifier_problems("      c() { [ -s 'nope:x'"))


def _rc_texts() -> dict[str, str]:
    return {p.name: _text(p) for p in FILES}


def test_rc_tags_are_image_tags_in_one_place() -> None:
    """The RC tag is one constant per image in the generator, and every file agrees with it. The
    form is the IMAGE tag the workflows push (`yawmi-api:<v>` and `yawmi-api:web-<v>`), never the git
    tag names `api-v<v>` / `web-v<v>`."""
    api = build_rehearsal.RC_API_TAG
    assert build_rehearsal.rc_problems(_rc_texts()) == []
    assert build_rehearsal.RC_API_IMAGE == f"ghcr.io/nexgen94/yawmi-api:{api}"
    forms = build_rehearsal.RC_FORMS
    assert forms["api"].fullmatch("0.3.3-rc.1") and forms["web"].fullmatch("web-0.3.3-rc.1")
    for git_tag in ("api-v0.3.3-rc.1", "web-v0.3.3-rc.1", "0.3.3", "v0.3.3-rc.1"):
        assert not forms["api"].fullmatch(git_tag) and not forms["web"].fullmatch(git_tag)


def test_rc_forms_are_what_the_image_workflows_push() -> None:
    api = _text(REPO / ".github" / "workflows" / "api-image.yml")
    web = _text(REPO / ".github" / "workflows" / "web-image.yml")
    assert 'version="${GITHUB_REF_NAME#api-v}"' in api and '--tag "$IMAGE:$VERSION"' in api
    assert 'version="${GITHUB_REF_NAME#web-v}"' in web
    assert 'docker tag "$IMAGE:$VERSION" "ghcr.io/nexgen94/yawmi-api:web-$VERSION"' in web


@pytest.mark.parametrize(
    ("api", "web", "texts", "named"),
    [
        ("api-v0.3.3-rc.1", "web-0.3.3-rc.1", {}, "api-v0.3.3-rc.1"),  # a git tag name
        ("0.3.3-rc.1", "web-v0.3.3-rc.1", {}, "web-v0.3.3-rc.1"),
        ("0.3.3", "web-0.3.3", {}, "0.3.3"),  # not an RC
        ("0.3.3-rc.1", "<rc-web-tag>", {}, "one placeholder"),  # a mix of the two forms
        ("<rc-api-tag>", "web-0.3.3-rc.1", {}, "one placeholder"),
        (
            "0.3.3-rc.1",
            "web-0.3.3-rc.1",
            {"a.yml": "image: ghcr.io/nexgen94/yawmi-api:api-v0.3.3-rc.1\n"},
            "a.yml",
        ),
        (
            "0.3.3-rc.1",
            "web-0.3.3-rc.1",
            {"a.yml": "image: ghcr.io/nexgen94/yawmi-api:<rc-api-tag>\n"},  # file left behind
            "a.yml",
        ),
        (
            "0.3.3-rc.1",
            "web-0.3.3-rc.1",
            {"a.yml": "image: ghcr.io/nexgen94/yawmi-api:0.3.4-rc.1\n"},  # another RC number
            "a.yml",
        ),
    ],
)
def test_rc_problems_catch_git_tag_shapes_and_mixed_forms(
    api: str, web: str, texts: dict[str, str], named: str
) -> None:
    problems = build_rehearsal.rc_problems(texts, api=api, web=web)
    assert any(named in problem for problem in problems), problems


def test_rc_problems_accept_the_production_tags_and_a_filled_set() -> None:
    texts = {
        "a.yml": "image: ghcr.io/nexgen94/yawmi-api:0.3.1\nimage: ghcr.io/nexgen94/yawmi-api:web-0.3.2\n"
        "image: ghcr.io/nexgen94/yawmi-api:0.3.3-rc.1\nimage: ghcr.io/nexgen94/yawmi-api:web-0.3.3-rc.1\n"
    }
    assert build_rehearsal.rc_problems(texts, api="0.3.3-rc.1", web="web-0.3.3-rc.1") == []
    assert build_rehearsal.rc_problems(texts, "0.3.3-rc.1", "web-0.3.3-rc.1", final=True) == []


def test_final_rc_check_fails_while_a_placeholder_remains() -> None:
    # the pre-RC state is passed explicitly: since --fill-rc the constants hold the real tags
    unfilled = {"api": "<rc-api-tag>", "web": "<rc-web-tag>"}
    placeholder = {"a.yml": "image: ghcr.io/nexgen94/yawmi-api:<rc-api-tag>\n"}
    # allowed until the leader cuts the RC
    assert build_rehearsal.rc_problems(placeholder, **unfilled) == []
    left = build_rehearsal.rc_problems(placeholder, **unfilled, final=True)
    assert left and any("placeholder" in problem for problem in left)
    assert build_rehearsal.rc_problems({}, **unfilled, final=True)  # placeholder constants fail
    # and the filled constants pass the final check on their own
    assert build_rehearsal.rc_problems({}, final=True) == []


def _tool_copy(tmp_path: Path) -> Path:
    """A copy of the generator with its sources and rehearsal files, so `--fill-rc` can write."""
    root = tmp_path / "repo"
    for sub in ("deploy/compose", "deploy/rehearsal", "deploy/tools"):
        (root / sub).mkdir(parents=True)
    for sub in ("compose", "rehearsal"):
        for path in (REPO / "deploy" / sub).glob("*.yml"):
            (root / "deploy" / sub / path.name).write_bytes(path.read_bytes())
    for name in ("build_rehearsal.py", "check_compose.py"):
        source = REPO / "deploy" / "tools" / name
        (root / "deploy" / "tools" / name).write_bytes(source.read_bytes())
    return root / "deploy" / "tools" / "build_rehearsal.py"


def _run_tool(tool: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-I", str(tool), *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )


def test_fill_rc_writes_the_image_tags_everywhere_and_the_check_goes_green(tmp_path: Path) -> None:
    tool = _tool_copy(tmp_path)
    rehearsal = tool.parents[1] / "rehearsal"
    for bad in (("api-v0.3.3-rc.1", "web-0.3.3-rc.1"), ("0.3.3-rc.1", "web-v0.3.3-rc.1")):
        refused = _run_tool(tool, "--fill-rc", *bad)
        assert refused.returncode == 1 and bad[0] in refused.stderr + refused.stdout
    before = {p.name: p.read_bytes() for p in rehearsal.glob("*.yml")}
    assert _run_tool(tool, "--fill-rc", "0.3.3-rc.1", "web-0.3.3-rc.1").returncode == 0
    assert _run_tool(tool, "--check").returncode == 0  # the copies are what the generator writes
    assert _run_tool(tool, "--check-rc").returncode == 0
    for path in rehearsal.glob("*.yml"):
        text = path.read_bytes().decode("utf-8")
        assert "<rc-" not in text and b"\r" not in path.read_bytes()
        assert len(text) <= 8192 and len(text.encode()) <= 8192, path.name
        # a file changes exactly when it carried a placeholder before
        assert (path.read_bytes() != before[path.name]) == (b"<rc-" in before[path.name]), path.name
    api = (rehearsal / "yawmi-rehearsal-api.yml").read_text(encoding="utf-8")
    assert "ghcr.io/nexgen94/yawmi-api:0.3.3-rc.1\n" in api
    assert "ghcr.io/nexgen94/yawmi-api:web-0.3.3-rc.1\n" in api
    # a later candidate replaces the first one everywhere
    assert _run_tool(tool, "--fill-rc", "0.3.3-rc.2", "web-0.3.3-rc.2").returncode == 0
    assert _run_tool(tool, "--check").returncode == 0
    assert "rc.1" not in "".join(p.read_text(encoding="utf-8") for p in rehearsal.glob("*.yml"))
    # a placeholder put back is found by the final check
    envtest = rehearsal / "yawmi-rehearsal-envtest.yml"
    envtest.write_bytes(envtest.read_bytes().replace(b"0.3.3-rc.2", b"<rc-api-tag>"))
    left = _run_tool(tool, "--check-rc")
    assert left.returncode == 1 and "placeholder" in left.stderr


def test_check_rc_fails_on_the_untouched_tree_until_the_leader_fills_it(tmp_path: Path) -> None:
    """Run before S0: it fails while a placeholder remains and passes once the tags are filled."""
    tool = _tool_copy(tmp_path)
    placeholders = build_rehearsal.RC_API_TAG.startswith("<")
    done = _run_tool(tool, "--check-rc")
    assert (done.returncode == 1) == placeholders, done.stderr


# ---- the cluster guard, run against the test cluster ----------------------------------------


def _guard_script(expected: str) -> str:
    """The guard line as the copies carry it, expecting `expected` as the cluster name."""
    guard = build_rehearsal.PG_GUARD.replace("$$", "$").replace("yawmi_rehearsal", expected)
    return "set -e\nERR=guard-err.log\n" + guard.strip() + "\necho guard=passed\n"


async def _cluster_name() -> str:
    conn = await asyncpg.connect(DSN)
    try:
        return await conn.fetchval("SHOW cluster_name")
    finally:
        await conn.close()


@needs_db
def test_every_db_step_has_the_cluster_guard(tmp_path: Path) -> None:
    for copy in COPIES:
        text = _text(copy)
        image = compose(copy)["services"]["step"]["image"]
        if image.startswith("postgres:"):
            assert build_rehearsal.PG_GUARD in text or build_rehearsal.PG_CLASSED_GUARD in text, (
                copy.name
            )
        else:
            assert build_rehearsal.API_GUARD in text, copy.name
        script = _executed_script(copy)
        guard = re.search(r"[^\n]*SHOW cluster_name[^\n]*guard=refused[^\n]*", script)
        assert guard, copy.name
        tool = re.compile(r"(?<![\w./=$-])(psql|pg_dump|pg_restore|yawmi-admin)(?=\s)")
        assert not tool.search(script[: guard.start()]), copy.name
        after = tool.search(script, guard.end())
        assert after and guard.start() < after.start(), copy.name
    need_tools()
    actual = asyncio.run(_cluster_name())
    ok = run_script(_guard_script(actual or '""'), tmp_path / "a", DSN)
    assert ok.returncode == 0 and ok.stdout.strip() == "guard=passed"
    refused = run_script(_guard_script(actual + "_other"), tmp_path / "b", DSN)
    assert refused.returncode == 1 and refused.stdout.strip() == "guard=refused"


def _api_guard_script(expected: str) -> str:
    """The API guard line as the copies carry it, expecting `expected` as the cluster name."""
    guard = build_rehearsal.API_GUARD.replace("$$", "$").replace("yawmi_rehearsal", expected)
    return "ERR=guard-err.log\nc() { echo cluster; }\n" + guard + "\necho guard=passed\n"


@needs_db
def test_the_api_guard_refuses_another_cluster_name(tmp_path: Path) -> None:
    actual = asyncio.run(_cluster_name())
    env = {"YAWMI_DB_NAME": DSN.rsplit("/", 1)[1], "YAWMI_DB_USER": "postgres"}
    ok = run_script(_api_guard_script(actual), tmp_path / "a", DSN, api=True, **env)
    assert ok.returncode == 0 and ok.stdout.strip() == "guard=passed", ok.stdout + ok.stderr
    refused = run_script(_api_guard_script(actual + "_other"), tmp_path / "b", DSN, api=True, **env)
    assert refused.returncode == 1 and refused.stdout.strip() == "guard=refused class=cluster"


@needs_db
def test_generated_copies_print_class_cluster_when_guard_refuses(tmp_path: Path) -> None:
    """A refused cluster guard writes `guard=refused` to `$ERR` before `exit 1`, so wrapped copies,
    P11 PG copies and API copies all print `class=cluster` (and keep `class=connection` when down)."""
    cases = [
        ("copy-yawmi-db-5-backup.yml", False, {"YAWMI_DB_NAME": "raqib"}),
        ("copy-yawmi-dump.yml", False, {"YAWMI_DB_NAME": "raqib"}),
        (
            "copy-yawmi-convert-mirror.yml",
            True,
            {
                "YAWMI_DB_NAME": urlsplit(DSN).path.lstrip("/") or "postgres",
                "YAWMI_DB_USER": urlsplit(DSN).username or "postgres",
                "YAWMI_CONVERT_MODE": "dry",
            },
        ),
    ]
    for name, api, env in cases:
        sub = tmp_path / name.removesuffix(".yml")
        done = run_compose(
            REHEARSAL / name,
            sub,
            DSN,
            api=api,
            rewrite={"yawmi_rehearsal": "wrong_cluster"},
            **env,
        )
        assert done.returncode == 1, (name, done.stdout, done.stderr)
        assert "guard=refused" in done.stdout and "class=cluster" in done.stdout, (
            name,
            done.stdout,
        )


@needs_db
def test_a_loader_copy_passes_its_guard_and_keeps_the_guards_stderr_off_the_screen(
    tmp_path: Path,
) -> None:
    """The wrapper exports `$ERR`, so the guard inside the loader appends to it (an unset `$ERR`
    would fail the redirect and refuse every run); and a guard that cannot connect says so in the
    exit line's class, not on the screen."""
    copy = REHEARSAL / "copy-yawmi-db-5-backup.yml"
    passed = run_compose(copy, tmp_path / "a", DSN, rehearse=True, YAWMI_DB_NAME="raqib")
    assert "guard=refused" not in passed.stdout, passed.stdout + passed.stderr
    # (the test cluster has no name, so an empty answer would pass the guard: read the error file)
    err = (run_dir(tmp_path / "a") / "work" / "err-db-5-backup.log").read_text("utf-8")
    assert "No such file" not in err and "ambiguous redirect" not in err, err
    down = "postgresql://postgres@127.0.0.1:1/raqib"  # nothing listens there
    refused = run_compose(copy, tmp_path / "b", down, YAWMI_DB_NAME="raqib")
    assert refused.returncode == 1 and "guard=refused" in refused.stdout
    assert "class=connection" in refused.stdout and "psql:" not in refused.stderr


# ---- hand-written files ----------------------------------------------------------------------

HAND = (
    "db",
    "fetch",
    "restore",
    "counts",
    "account",
    "lastresort",
    "api",
    "api-prod",
    "e2e",
    "envtest",
    "wipe",
    "idle-api",
    "idle-step",
    "idle-db",
    "backup",
    "backup-key",
)
# the rehearsal's own volumes; the daily one stands for production's yawmi_backup_daily (70:70
# 0700, D-132), the volume migrate and the move files read and write
FIVE = [
    "yawmi_rehearsal_pgdata",
    "yawmi_rehearsal_admin",
    "yawmi_rehearsal_app",
    "yawmi_rehearsal_work",
    "yawmi_rehearsal_daily",
]


def _hand(stem: str) -> Path:
    return REHEARSAL / f"yawmi-rehearsal-{stem}.yml"


def test_hand_written_files_exist() -> None:
    assert [stem for stem in HAND if not _hand(stem).is_file()] == []


def test_wipe_mounts_exactly_the_five_rehearsal_volumes() -> None:
    data = compose(_hand("wipe"))
    (service,) = data["services"].values()
    assert service["network_mode"] == "none"
    assert sorted(m.split(":")[0] for m in service["volumes"]) == sorted(FIVE)
    assert all(m.count(":") == 1 for m in service["volumes"])  # rw, no :ro
    for volume in FIVE:  # each one is emptied and counted
        assert f"/v/{volume}" in service["entrypoint"][2] or volume in service["entrypoint"][2]
    assert sorted(data["volumes"]) == sorted(FIVE)
    assert all(spec == {"name": key, "external": True} for key, spec in data["volumes"].items())
    assert "networks" not in data


def test_idle_files_replace_their_services() -> None:
    pairs = {"idle-api": "api", "idle-step": "account", "idle-db": "db"}
    for idle, live in pairs.items():
        data, real = compose(_hand(idle)), compose(_hand(live))
        assert data["name"] == real["name"] and list(data["services"]) == list(real["services"])
        for service in data["services"].values():
            assert service["command"] == ["true"] and service["network_mode"] == "none"
            assert "volumes" not in service and service["restart"] == "no"
    db, idle_db = compose(_hand("db")), compose(_hand("idle-db"))
    assert db["volumes"] == idle_db["volumes"] and db["networks"] == idle_db["networks"]


def test_db_file_creates_every_volume_the_steps_use_as_external() -> None:
    """`compose up` creates only volumes a service mounts: each of the five must be mounted by a
    service of the db file, or a later step that names it `external: true` fails (S2, 2026-12-12)."""
    data = compose(_hand("db"))
    mounted = {
        mount.split(":")[0]
        for service in data["services"].values()
        for mount in service.get("volumes") or []
        if isinstance(mount, str)
    }
    assert sorted(mounted) == sorted(FIVE)
    # the work volume (dump, age key) is mounted read-only by the one-shot secrets service only
    assert "yawmi_rehearsal_work:/work:ro" in data["services"]["secrets"]["volumes"]
    assert not any(m.startswith("yawmi_rehearsal_work:") for m in data["services"]["pg"]["volumes"])
    created = {data["volumes"][key].get("name", key) for key in mounted}
    for path in FILES:
        if path.name in ("yawmi-rehearsal-db.yml", "yawmi-rehearsal-idle-db.yml"):
            continue
        for key, spec in (compose(path).get("volumes") or {}).items():
            name = (spec or {}).get("name", key)
            if (spec or {}).get("external") and name.startswith("yawmi_rehearsal_"):
                assert name in created, (
                    f"{path.name}: {name} is external but the db file never creates it"
                )


def test_db_file_owns_the_names_and_publishes_nothing() -> None:
    data = compose(_hand("db"))
    assert sorted(data["volumes"]) == sorted(FIVE)
    assert all(
        "external" not in spec and spec["name"] == key for key, spec in data["volumes"].items()
    )
    assert data["networks"] == {
        "yawmi_rehearsal_net": {"name": "yawmi_rehearsal_net", "internal": True}
    }
    pg = data["services"]["pg"]
    assert pg["container_name"] == "yawmi-rehearsal-pg" and "ports" not in pg
    assert "cluster_name=yawmi_rehearsal" in " ".join(pg["command"])
    assert pg["depends_on"] == {"secrets": {"condition": "service_completed_successfully"}}
    assert pg["environment"]["POSTGRES_USER"] == "raqib_admin"


def test_the_db_file_creates_the_daily_volume_70_70_0700() -> None:
    """Production's yawmi_backup_daily belongs to 70:70 with mode 0700 (D-132): the rehearsal's
    stand-in is set up the same way when the cluster is created, before any step writes to it."""
    secrets = compose(_hand("db"))["services"]["secrets"]
    assert "yawmi_rehearsal_daily:/backups" in secrets["volumes"]
    script = secrets["entrypoint"][2]
    assert "chown 70:70 /backups;" in script and "chmod 0700 /backups;" in script


DAILY_COPIES = {
    "copy-yawmi-migrate.yml": "yawmi_rehearsal_daily:/backups:ro",
    "copy-yawmi-db-move-1-dump.yml": "yawmi_rehearsal_daily:/backups",
    "copy-yawmi-db-move-2-restore.yml": "yawmi_rehearsal_daily:/backups:ro",
    "copy-yawmi-dump.yml": "yawmi_rehearsal_daily:/backups",
    "copy-yawmi-restore-dump.yml": "yawmi_rehearsal_daily:/backups:ro",
}


@pytest.mark.parametrize("name", DAILY_COPIES)
def test_migrate_and_the_move_copies_use_the_daily_volume_as_70_70(name: str) -> None:
    """The copies W20 runs read (and move 1 / dump write) the daily volume as 70:70 with no
    capability: never the work volume, where S6d's loader writes as root."""
    (service,) = compose(REHEARSAL / name)["services"].values()
    assert service["user"] == "70:70" and service["cap_drop"] == ["ALL"]
    assert "cap_add" not in service
    backups = [v for v in service["volumes"] if ":/backups" in v]
    assert backups == [DAILY_COPIES[name]]
    assert not any(v.startswith("yawmi_rehearsal_work:") for v in service["volumes"])


def test_stage_file_is_removed() -> None:
    """D-136: S6s is removed; the rehearsal runs steps 12 and 13 instead."""
    assert not _hand("stage").exists()


def test_backup_key_and_backup_rehearse_steps_12_and_13() -> None:
    """D-136: `yawmi-rehearsal-backup-key.yml` generates an age keypair inside the rehearsal work
    volume (never printing the private key), and `yawmi-rehearsal-backup.yml` runs `backup.sh` once
    against `yawmi-rehearsal-pg` (db `raqib`) as `70:70` into `yawmi_rehearsal_daily`."""
    prod = compose(COMPOSE / "yawmi-backup.yml")["services"]["yawmi-backup"]
    key_data = compose(_hand("backup-key"))
    (key_svc,) = key_data["services"].values()
    assert key_svc["image"] == prod["image"] and key_svc["pull_policy"] == "never"
    assert key_svc["network_mode"] == "none" and key_svc["read_only"] is True
    assert key_svc["cap_drop"] == ["ALL"] and "cap_add" not in key_svc
    assert key_svc["volumes"] == ["yawmi_rehearsal_work:/work"]
    key_script = config(_hand("backup-key"), "run")
    assert "age-keygen" in key_script and "rehearsal-age.key" in key_script
    assert "backup_key recipient=" in key_script

    data = compose(_hand("backup"))
    (svc,) = data["services"].values()
    for attr in (
        "image",
        "pull_policy",
        "user",
        "read_only",
        "tmpfs",
        "cap_drop",
        "security_opt",
        "mem_limit",
        "cpus",
    ):
        assert svc[attr] == prod[attr], attr
    assert svc["restart"] == "no" and svc["networks"] == ["yawmi_rehearsal_net"]
    assert sorted(svc["volumes"]) == sorted(
        ["yawmi_rehearsal_admin:/run/raqib:ro", "yawmi_rehearsal_daily:/backups"]
    )
    env = svc["environment"]
    assert env["PGHOST"] == "yawmi-rehearsal-pg" and env["PGUSER"] == "raqib_admin"
    assert env["YAWMI_DB_NAME"] == "${YAWMI_DB_NAME:-raqib}"
    assert env["YAWMI_BACKUP_AGE_RECIPIENT"] == prod["environment"]["YAWMI_BACKUP_AGE_RECIPIENT"]
    assert env["YAWMI_BACKUP_REMOTE"] == ""
    script = config(_hand("backup"), "run")
    assert "/opt/yawmi-backup/backup.sh" in script
    assert "SHOW cluster_name" in script and "guard=refused" in script
    assert "missing yawmi-backup image tools" in script


def test_wipe_shreds_rehearsal_age_key_before_deleting(tmp_path: Path) -> None:
    need_tools("sh")
    (service,) = compose(_hand("wipe"))["services"].values()
    script = service["entrypoint"][2].replace("$$", "$")
    vols = tmp_path / "vols"
    for name in FIVE:
        (vols / name).mkdir(parents=True)
    key = vols / "yawmi_rehearsal_work" / "rehearsal-age.key"
    secret_body = "AGE-SECRET-KEY-1TESTSECRETKEY\n"
    key.write_text(secret_body, encoding="utf-8")
    key.chmod(0o400)
    local = script.replace("/v/", f"{vols.as_posix()}/")
    done = subprocess.run(["sh", "-c", local], capture_output=True, text=True, check=False)
    assert done.returncode == 0, done.stdout + done.stderr
    assert not key.exists()
    assert "rehearsal-age.key" in script and "dd if=/dev/urandom" in script
    # a failed overwrite stops before any delete (the key is never removed unshredded)
    assert re.search(
        r'conv=notrunc 2>/dev/null \|\| \{ echo "wipe shred=failed"; exit 1; \}', script
    )
    assert script.index("wipe shred=failed") < script.index("-delete")


def test_the_harness_gives_the_daily_volume_its_own_folder() -> None:
    """In the dress `/backups` is the folder of the volume the file mounts there, so a step that
    reads the wrong volume finds nothing (ownership and modes are the static tests above)."""
    migrate = next(iter(compose(REHEARSAL / "copy-yawmi-migrate.yml")["services"].values()))
    loader = next(iter(compose(REHEARSAL / "copy-yawmi-db-5-backup.yml")["services"].values()))
    assert backups_folder(migrate) == "daily" and backups_folder(loader) is None
    assert localise("/backups/f /work/g", one_work=True, root="r/", backups="daily") == (
        "r/daily/f r/work/g"
    )
    assert localise("/backups/f /work/g", one_work=True, root="r/") == "r/work/f r/work/g"


def test_api_files_have_no_route_and_no_outside_access() -> None:
    for stem in ("api", "api-prod"):
        data = compose(_hand(stem))
        assert list(data["networks"]) == ["yawmi_rehearsal_net"]
        for service in data["services"].values():
            assert "ports" not in service and service.get("labels") == ["traefik.enable=false"]
            env = service.get("environment") or {}
            for key in env:
                assert "ANTHROPIC" not in key and "SUPABASE" not in key and "ALERT" not in key
        api = data["services"]["api"]["environment"]
        assert api["YAWMI_DB_HOST"] == "yawmi-rehearsal-pg" and api["YAWMI_PUSH_ENABLED"] == "false"
        assert api["YAWMI_SIGNUP_OPEN"] == "false" and "YAWMI_DB_NAME" in api
        assert "YAWMI_RATE_IP_PER_MIN" in api and "YAWMI_RATE_USER_PER_MIN" in api
    prod = compose(_hand("api-prod"))["services"]
    assert prod["api"]["image"].endswith(":0.3.1") and prod["web"]["image"].endswith(":web-0.3.2")
    rc = compose(_hand("api"))["services"]
    assert rc["api"]["image"] == build_rehearsal.RC_API_IMAGE
    assert rc["web"]["image"] == f"ghcr.io/nexgen94/yawmi-api:{build_rehearsal.RC_WEB_TAG}"


def test_envtest_prints_lengths_only(tmp_path: Path) -> None:
    data = compose(_hand("envtest"))
    (service,) = data["services"].values()
    assert service["network_mode"] == "none" and "volumes" not in service
    done = run_script(
        " ".join(service["command"][2:]).replace("$$", "$"),
        tmp_path,
        DSN,
        REHEARSAL_ENV_A="abc",
        REHEARSAL_ENV_C="",
    )
    assert done.stdout.strip() == "envtest a=3 b=0 c=0"
