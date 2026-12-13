"""Palette D «أزرق الفجر» for the published «يومي» (D-156): the production token names, from the same
OKLCH parameters genpal.py uses for candidate D. Solid only (D-106), hex only, roles unchanged.

  python -X utf8 design/palette/genprod.py web            rewrite tokens.css, the pinned test values, the theme-color metas and the PWA colours
  python -X utf8 design/palette/genprod.py web --check    exit 1 if any of those files differs from what this script writes

Every value below comes from hexc() with a lightness and chroma on D's hues: nothing is typed by hand
except pure white and the transparent shadow of the dark scheme."""
import re, sys
from pathlib import Path

from genpal import CANDS, ERR_H, dark, hexc, light, wcag

P = CANDS["D"]
Hn_d, cn_d = P["dn"]
Hn_l, cn_l = P["ln"]
Ha, ca_d, ca_l = P["acc"]
Hw, cw_d, cw_l = P["warm"]


def light_tokens():
    m = light(P)
    acc = m["--accent"]
    ink = m["--ink"]
    warm_ink = hexc(.50, .12, Hw)
    calm = hexc(.60, .09, Ha)  # done and progress: a lighter step than the action (critic, REPORT §6)
    t = {
        "--c-bg": m["--bg"], "--c-surface": "#FFFFFF", "--c-ink": ink, "--c-ink-2": m["--ink-2"],
        "--c-blue": acc, "--c-blue-light": hexc(.86, .05, Ha), "--c-blue-pale": m["--accent-soft"],
        "--c-signal": m["--err"], "--c-signal-ink": hexc(.48, .15, ERR_H), "--c-signal-bg": m["--err-soft"],
        "--c-tray": m["--tray"], "--c-surface-2": m["--surface-2-solid"], "--c-surface-3": m["--surface-3"],
        "--c-seg-on": acc, "--c-border": m["--hair"], "--c-line": m["--line"],
        "--c-hero-bg": hexc(.955, .03, Ha), "--c-hero-border": m["--hero-border"],
        "--c-on-accent": "#FFFFFF", "--c-blue-hover": hexc(.42, ca_l, Ha),
        "--c-sand": warm_ink, "--c-sand-soft": m["--moo-soft-solid"],
        "--c-amber": hexc(.47, .12, Hw - 12), "--c-amber-soft": hexc(.94, .04, Hw - 12),
        "--c-scrim": ink + "6B", "--c-shadow": ink + "14", "--c-shadow-deep": ink + "40",
        "--c-warm": hexc(.82, .095, Hw), "--c-on-warm": hexc(.25, .05, Hw), "--c-warm-ink": warm_ink,
        "--c-calm": calm,
        "--c-sidebar-bg": "#FFFFFF", "--c-sidebar-hover": m["--surface-2-solid"], "--c-side-ink": ink,
        "--c-side-muted": m["--ink-2"], "--c-side-pill": acc, "--c-side-pill-ink": "#FFFFFF",
        "--c-side-sub": m["--bg"], "--c-side-line": m["--hair"], "--c-side-focus": acc,
        "--c-scale-1": m["--accent-soft"], "--c-scale-2": hexc(.78, .07, Ha), "--c-scale-3": calm,
        "--c-scale-4": acc, "--c-scale-5": ink,
        "--c-focus": acc,
    }
    return t


def dark_tokens():
    m = dark(P)
    acc = m["--accent"]
    ink = m["--ink"]
    warm = m["--moo"]
    pill = hexc(.52, .065, Ha)  # 3 to 1 on the sidebar, white 4.5 to 1 on it
    calm = hexc(.70, .075, Ha)  # done and progress: a quieter step than the action
    t = {
        "--c-bg": m["--bg"], "--c-surface": m["--surface"], "--c-ink": ink, "--c-ink-2": m["--ink-2"],
        "--c-blue": acc, "--c-blue-light": pill, "--c-blue-pale": hexc(.33, .045, Ha),
        "--c-signal": m["--err"], "--c-signal-ink": hexc(.87, .08, ERR_H), "--c-signal-bg": m["--err-soft"],
        "--c-tray": m["--tray"], "--c-surface-2": m["--surface-2-solid"], "--c-surface-3": m["--surface-3"],
        "--c-seg-on": acc, "--c-border": hexc(.36, cn_d, Hn_d), "--c-line": m["--line"],
        "--c-hero-bg": hexc(.30, ca_d * .45, Ha), "--c-hero-border": m["--hero-border"],
        "--c-on-accent": m["--on-accent"], "--c-blue-hover": hexc(.88, ca_d * .8, Ha),
        "--c-sand": warm, "--c-sand-soft": hexc(.33, .04, Hw),
        "--c-amber": hexc(.78, .12, Hw - 12), "--c-amber-soft": hexc(.32, .045, Hw - 12),
        "--c-scrim": hexc(.10, cn_d, Hn_d, .72), "--c-shadow": "#00000000", "--c-shadow-deep": "#00000000",
        "--c-warm": warm, "--c-on-warm": hexc(.25, .05, Hw), "--c-warm-ink": warm,
        "--c-calm": calm,
        "--c-sidebar-bg": hexc(.18, cn_d, Hn_d), "--c-sidebar-hover": m["--surface-2-solid"], "--c-side-ink": ink,
        "--c-side-muted": m["--ink-2"], "--c-side-pill": pill, "--c-side-pill-ink": "#FFFFFF",
        "--c-side-sub": m["--surface"], "--c-side-line": hexc(.36, cn_d, Hn_d), "--c-side-focus": warm,
        "--c-scale-1": hexc(.30, .04, Ha), "--c-scale-2": pill, "--c-scale-3": calm, "--c-scale-4": acc, "--c-scale-5": ink,
        "--c-focus": warm,
    }
    return t


HEX = re.compile(r"#[0-9A-F]{6}(?:[0-9A-F]{2})?")


def rewrite_block(text, values):
    """Replace the value of every `--c-x: #...;` line (and --c-focus) found in text."""
    def sub(mo):
        name = mo.group(2)
        return f"{mo.group(1)}{name}: {values[name]};" if name in values else mo.group(0)
    return re.sub(r"^(\s*)(--c-[\w-]+): #[0-9A-Fa-f]{6,8};", sub, text, flags=re.M)


def build(web):
    lt, dt = light_tokens(), dark_tokens()
    files = {}
    tok = (web / "src/styles/tokens.css").read_text(encoding="utf-8")
    at = tok.index("@media (prefers-color-scheme: dark)")
    files["src/styles/tokens.css"] = rewrite_block(tok[:at], lt) + rewrite_block(tok[at:], dt)

    # old value -> new value, per scheme, from the current tokens.css (one mapping each, checked)
    def mapping(old_text, new):
        out = {}
        for name, old in re.findall(r"^\s*(--c-[\w-]+): (#[0-9A-Fa-f]{6,8});", old_text, flags=re.M):
            if name in new:
                prev = out.setdefault(old.upper(), new[name])
                if prev != new[name]:
                    raise SystemExit(f"{old} maps to {prev} and {new[name]} ({name}): roles that shared a value must still share it")
        return out
    lmap = mapping(tok[:at], lt)
    mapping(tok[at:], dt)  # the dark roles must also keep sharing values

    st = (web / "tests/styles.test.ts").read_text(encoding="utf-8")
    new_tok = files["src/styles/tokens.css"]
    palette = list(dict.fromkeys(h.upper() for h in HEX.findall(new_tok.upper())))
    st = re.sub(r"const PALETTE = \[\n(?:  '#[0-9A-Fa-f]+',\n)+\];",
                "const PALETTE = [\n" + "".join(f"  '{h}',\n" for h in palette) + "];", st)
    i = st.index("const expected: Record<string, string> = {")
    j = st.index("const expectedDark: Record<string, string> = {")
    k = st.index("};", j)
    def keyed(seg, vals):
        return re.sub(r"'(--c-[\w-]+)': '#[0-9A-Fa-f]{6,8}'", lambda mo: f"'{mo.group(1)}': '{vals[mo.group(1)]}'" if mo.group(1) in vals else mo.group(0), seg)
    st = st[:i] + keyed(st[i:j], lt) + keyed(st[j:k], dt) + st[k:]
    files["tests/styles.test.ts"] = st

    def remap(rel, mp):
        text = (web / rel).read_text(encoding="utf-8")
        return re.sub(r"#[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?\b", lambda mo: mp.get(mo.group(0).upper(), mo.group(0)), text)

    ct = (web / "tests/contrast.test.ts").read_text(encoding="utf-8")
    files["tests/contrast.test.ts"] = re.sub(r"(token\('--c-surface', 'dark'\)\)\.toBe\(')#[0-9A-Fa-f]{6}", lambda mo: mo.group(1) + dt["--c-surface"], ct)
    for rel in ("tests/ui/components.test.tsx", "e2e/helpers.spec.ts", "tests/shell.test.ts", "pwa.config.ts"):
        files[rel] = remap(rel, lmap)
    html = (web / "index.html").read_text(encoding="utf-8")
    html = re.sub(r'(content=")#[0-9A-Fa-f]{6}(" media="\(prefers-color-scheme: light\)")', lambda mo: mo.group(1) + lt["--c-bg"] + mo.group(2), html)
    html = re.sub(r'(content=")#[0-9A-Fa-f]{6}(" media="\(prefers-color-scheme: dark\)")', lambda mo: mo.group(1) + dt["--c-bg"] + mo.group(2), html)
    files["index.html"] = html
    return files, lt, dt


def report(lt, dt):
    pairs = [("--c-ink", "--c-surface"), ("--c-ink-2", "--c-surface"), ("--c-blue", "--c-surface"), ("--c-on-accent", "--c-blue"),
             ("--c-on-warm", "--c-warm"), ("--c-warm-ink", "--c-bg"), ("--c-calm", "--c-surface"), ("--c-signal-ink", "--c-surface"),
             ("--c-side-pill-ink", "--c-side-pill"), ("--c-line", "--c-surface")]
    for name, t in (("light", lt), ("dark", dt)):
        print(name, " ".join(f"{a[4:]}/{b[4:]}={wcag(t[a][:7], t[b][:7]):.2f}" for a, b in pairs))


if __name__ == "__main__":
    web = Path(sys.argv[1])
    files, lt, dt = build(web)
    stale = [rel for rel, text in files.items() if (web / rel).read_text(encoding="utf-8") != text]
    if "--check" in sys.argv:
        print("stale:", stale or "none")
        sys.exit(1 if stale else 0)
    for rel in stale:
        (web / rel).write_text(files[rel], encoding="utf-8", newline="\n")
    print("written:", stale)
    report(lt, dt)
