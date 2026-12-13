"""The deploy wrappers and the `yawmi-admin` audit line (C-50).

A wrapper that sends `yawmi-admin` stderr to `$ERR` and classifies it with `c()` prints the
tagged audit lines to its own output, then strips them, so they are kept and never taken for an
error. Only lines that begin with the tag are stripped: anything else still classifies as before.
"""

import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "deploy" / "tools"))

import build_rehearsal

from yawmi import admin

AUDIT = admin.audit_line("convert-mirror", 0)
CRASH = admin.audit_line("convert-mirror", None)  # carries "error", a CLASSIFY word under -i


def test_the_tag_the_wrappers_strip_is_the_one_admin_writes() -> None:
    assert re.match(build_rehearsal.AUDIT_TAG, AUDIT)
    assert re.match(build_rehearsal.AUDIT_TAG, CRASH)


# Every source that runs `yawmi-admin` with its stderr into $ERR, and the copies built from them.
# Not here: yawmi-migrate.yml (`exec`, stderr is the container log) and yawmi-rehearsal-e2e.yml
# (rehearsal only; its pair-code and service-token lines match no CLASSIFY word, and it empties
# $ERR after a success).
WRAPPERS = [
    REPO / "deploy" / "compose" / "yawmi-convert-mirror.yml",
    REPO / "deploy" / "compose" / "yawmi-link-user.yml",
    REPO / "deploy" / "rehearsal" / "copy-yawmi-convert-mirror.yml",
    REPO / "deploy" / "rehearsal" / "copy-yawmi-link-user.yml",
    REPO / "deploy" / "rehearsal" / "copy-yawmi-migrate.yml",
]


@pytest.mark.parametrize("path", WRAPPERS, ids=lambda p: p.name)
def test_every_wrapper_prints_and_strips_the_audit_line_before_it_classifies(path: Path) -> None:
    text = path.read_text(encoding="utf-8")
    call = re.search(r"yawmi-admin [^\n]*2>>\"\$\$ERR\"[^\n]*\n(.*)\n", text)
    assert call is not None
    after = call[0]
    assert build_rehearsal.AUDIT_OUT in after  # on the call's line or the next one
    assert after.index(build_rehearsal.AUDIT_OUT) < after.index("rc=$$?") + 200
    assert text.index(build_rehearsal.AUDIT_OUT) < text.rindex('echo "exit=$$rc class=')


def _classify_script() -> str:
    """CLASSIFY and AUDIT_OUT as the shell sees them (compose's `$$` is a literal `$`)."""
    body = build_rehearsal.CLASSIFY + "      " + build_rehearsal.AUDIT_OUT + "\n"
    return 'ERR="$1"\n' + body.replace("$$", "$") + 'echo "class=$(c "$ERR")"\n'


SH = shutil.which("sh")


def run(tmp_path: Path, *lines: str) -> list[str]:
    if SH is None:
        pytest.skip("no POSIX sh here; CI runs it")
    err = tmp_path / "err.log"
    err.write_text("".join(f"{line}\n" for line in lines), encoding="utf-8")
    script = tmp_path / "c.sh"
    script.write_text(_classify_script(), encoding="utf-8", newline="\n")
    done = subprocess.run(
        [SH, str(script), str(err)], capture_output=True, text=True, encoding="utf-8", check=True
    )
    return done.stdout.splitlines()


def test_audit_lines_alone_classify_as_none_and_are_printed(tmp_path: Path) -> None:
    assert run(tmp_path, AUDIT) == [AUDIT, "class=none"]
    assert run(tmp_path, CRASH) == [CRASH, "class=none"]


def test_a_real_error_next_to_the_audit_line_keeps_its_own_class(tmp_path: Path) -> None:
    out = run(tmp_path, "OSError: could not connect to server", AUDIT)
    assert out == [AUDIT, "class=connection"]  # not `not_converted` from "convert-mirror"


def test_untagged_stderr_still_classifies_as_an_error(tmp_path: Path) -> None:
    assert run(tmp_path, "permission denied for table devices") == ["class=permission"]
    assert run(tmp_path, "something unexpected") == ["class=other"]


def test_a_tag_that_does_not_start_the_line_is_not_stripped(tmp_path: Path) -> None:
    out = run(tmp_path, "note " + AUDIT)
    assert out == ["class=not_converted"]  # kept in $ERR, so it still classifies
