"""Palette D «أزرق الفجر» for the published «يومي» (D-156): the production token names, from the same
OKLCH parameters genpal.py uses for candidate D. Solid only (D-106), hex only, roles unchanged.

  python -X utf8 design/palette/genprod.py web            rewrite tokens.css (the --c-* values and the v3 roles between its markers), the pinned test values, the theme-color metas and the PWA colours
  python -X utf8 design/palette/genprod.py web --check    exit 1 if any of those files differs from what this script writes

The surfaces, ink and accent come from genpal's dark()/light() for D; the tokens the sample had no use for
(tints, amber, scale steps, sidebar) are hexc() calls with a lightness and chroma on D's hues, written here.
Typed by hand: pure white, the transparent dark shadow, and the alpha of the scrim and shadows.
validate() holds the rules of the palette (token sets, error red apart, scale order, contrast on tracks)."""
import re, sys
from pathlib import Path

import math

from genpal import CANDS, dark, hexc, light, wcag

ROOT = Path(__file__).resolve().parents[2]
TOKENS_REL = "src/styles/tokens.css"
INDEX_REL = "index.html"

P = CANDS["D"]
Hn_d, cn_d = P["dn"]
Hn_l, cn_l = P["ln"]
Ha, ca_d, ca_l = P["acc"]
Hw, cw_d, cw_l = P["warm"]
# Error red: hue 22, a step redder than the sample's 28, so the peach of D (hue 50) and amber (72) never
# read as an error (review of PR 174). Amber, the colour of lateness and of being offline, sits past the
# peach on the yellow side, far enough from the peach that late is never "the thing to do now".
ERR_H = 22
AMBER_H = 85


def light_tokens():
    m = light(P)
    acc = m["--accent"]
    ink = m["--ink"]
    warm_ink = hexc(.50, .12, Hw)
    calm = hexc(.56, .09, Ha)  # done and progress: a lighter step than the action, 3 to 1 on its track
    t = {
        "--c-bg": m["--bg"], "--c-surface": "#FFFFFF", "--c-ink": ink, "--c-ink-2": m["--ink-2"],
        "--c-blue": acc, "--c-blue-light": hexc(.86, .05, Ha), "--c-blue-pale": m["--accent-soft"],
        "--c-signal": hexc(.53, .16, ERR_H), "--c-signal-ink": hexc(.48, .15, ERR_H), "--c-signal-bg": hexc(.955, .03, ERR_H),
        "--c-tray": m["--tray"], "--c-surface-2": m["--surface-2-solid"], "--c-surface-3": m["--surface-3"],
        "--c-seg-on": acc, "--c-border": m["--hair"], "--c-line": m["--line"],
        "--c-hero-bg": hexc(.955, .03, Ha), "--c-hero-border": m["--hero-border"],
        "--c-on-accent": "#FFFFFF", "--c-blue-hover": hexc(.42, ca_l, Ha),
        "--c-sand": warm_ink, "--c-sand-soft": m["--moo-soft-solid"],
        "--c-amber": hexc(.47, .11, AMBER_H), "--c-amber-soft": hexc(.93, .07, AMBER_H),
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
        "--c-signal": hexc(.74, .15, ERR_H), "--c-signal-ink": hexc(.87, .08, ERR_H), "--c-signal-bg": hexc(.30, .06, ERR_H),
        "--c-tray": m["--tray"], "--c-surface-2": m["--surface-2-solid"], "--c-surface-3": m["--surface-3"],
        "--c-seg-on": acc, "--c-border": hexc(.36, cn_d, Hn_d), "--c-line": m["--line"],
        "--c-hero-bg": hexc(.30, ca_d * .45, Ha), "--c-hero-border": m["--hero-border"],
        "--c-on-accent": m["--on-accent"], "--c-blue-hover": hexc(.88, ca_d * .8, Ha),
        "--c-sand": warm, "--c-sand-soft": hexc(.33, .04, Hw),
        "--c-amber": hexc(.85, .13, AMBER_H), "--c-amber-soft": hexc(.34, .055, AMBER_H),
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


# ---- v3 roles (V3-01): the names of the approved prototype (design/prototype-v3, D-172) on palette D ----
# Palette D stays (D-156, D-170): every role below is D's own value under the prototype's name, found by
# value (the light --warm is D's warm ink, not its peach fill), plus the few values D had no use for
# until v3, typed by hand from the prototype: a third ink step, the immersive (focus session) grounds,
# the dark primary hover and the dark error ink. Literal hex only, so every colour token stays a hex on
# its own line; the alpha of glass and of the floating shadow is 8-digit hex like the scrim.
# Names that the live app already uses for something else are not repeated here: the prototype's
# --sp-8 (32px; live --sp-8 is 40px, live --sp-7 is 32px), --ease, --font and --fs-title.
INK3_LIGHT = "#46535E"  # one step under ink-2: 7.9 to 1 on white, 7.2 to 1 on the page
INK3_DARK = "#C3CEE0"  # one step under ink-2: 9.7 to 1 on the card, 11.3 to 1 on the page
IMMERSIVE_LIGHT = ("#16293A", "#B9C8D8")  # lifted ground, quiet ink (the ground itself is D's ink)
IMMERSIVE_DARK = ("#070D18", "#111B2C", "#A9B8CC")  # ground, lifted ground, quiet ink
# Alpha bytes of the glass: 0.74 is BD, 0.09 is 17, 0.72 is B8, 0.08 is 14; the dark float shadow, 0.7, is B3


def v3_colours(lt, dt):
    """The colour roles of v3, in the order they are written: ({scheme: {name: value}}, groups)."""
    ink_l, ink_d = lt["--c-ink"], dt["--c-ink"]
    groups = [
        ("Surfaces and ink: --ink-3 is the quietest text, still 4.5 to 1 on the card and the page", [
            "--bg", "--tray", "--surface", "--surface-2", "--surface-3", "--hair", "--border-control", "--ink", "--ink-2", "--ink-3"]),
        ("Dawn blue: the action, and the pale tints of it", [
            "--primary", "--primary-hover", "--on-primary", "--accent", "--accent-soft", "--accent-line"]),
        ("Done and progress (calm blue), the one thing to do now (warm), lateness (neutral, never red), errors (red)", [
            "--ok", "--ok-soft", "--on-ok", "--warm", "--warm-soft", "--warm-ink", "--warm-fill", "--on-warm",
            "--late", "--late-soft", "--err", "--err-ink", "--err-soft", "--amber", "--amber-soft"]),
        ("Focus ring, the five-step scale, floating glass (with its solid fallback), the navigation, the scrim", [
            "--ring", "--s1", "--s2", "--s3", "--s4", "--s5", "--glass", "--glass-solid", "--glass-edge",
            "--side", "--nav-cur-bg", "--nav-cur-ink", "--scrim"]),
        ("The shadow of a floating layer, and the immersive grounds of a session", [
            "--shadow-float", "--immersive", "--immersive-2", "--on-immersive", "--on-immersive-2"]),
    ]
    light = {
        "--bg": lt["--c-bg"], "--tray": lt["--c-tray"], "--surface": lt["--c-surface"], "--surface-2": lt["--c-surface-2"],
        "--surface-3": lt["--c-surface-3"], "--hair": lt["--c-border"], "--border-control": lt["--c-line"],
        "--ink": ink_l, "--ink-2": lt["--c-ink-2"], "--ink-3": INK3_LIGHT,
        "--primary": lt["--c-blue"], "--primary-hover": lt["--c-blue-hover"], "--on-primary": lt["--c-on-accent"],
        "--accent": lt["--c-blue"], "--accent-soft": lt["--c-blue-pale"], "--accent-line": lt["--c-blue-light"],
        "--ok": lt["--c-calm"], "--ok-soft": lt["--c-scale-1"], "--on-ok": lt["--c-surface"],
        "--warm": lt["--c-warm-ink"], "--warm-soft": lt["--c-sand-soft"], "--warm-ink": lt["--c-warm-ink"],
        "--warm-fill": lt["--c-warm"], "--on-warm": lt["--c-on-warm"],
        "--late": lt["--c-ink-2"], "--late-soft": lt["--c-tray"],
        "--err": lt["--c-signal"], "--err-ink": lt["--c-signal-ink"], "--err-soft": lt["--c-signal-bg"],
        "--amber": lt["--c-amber"], "--amber-soft": lt["--c-amber-soft"],
        "--ring": lt["--c-focus"],
        "--s1": lt["--c-scale-1"], "--s2": lt["--c-scale-2"], "--s3": lt["--c-scale-3"], "--s4": lt["--c-scale-4"], "--s5": lt["--c-scale-5"],
        "--glass": lt["--c-surface"] + "BD", "--glass-solid": lt["--c-surface"], "--glass-edge": ink_l + "17",
        "--side": lt["--c-sidebar-bg"], "--nav-cur-bg": lt["--c-side-pill"], "--nav-cur-ink": lt["--c-side-pill-ink"],
        "--scrim": lt["--c-scrim"],
        "--shadow-float": f"0 1px 2px {lt['--c-shadow']}, 0 18px 40px -18px {ink_l}60",
        "--immersive": ink_l, "--immersive-2": IMMERSIVE_LIGHT[0], "--on-immersive": dt["--c-ink"], "--on-immersive-2": IMMERSIVE_LIGHT[1],
    }
    dark = {
        "--bg": dt["--c-bg"], "--tray": dt["--c-tray"], "--surface": dt["--c-surface"], "--surface-2": dt["--c-surface-2"],
        "--surface-3": dt["--c-surface-3"], "--hair": dt["--c-border"], "--border-control": dt["--c-line"],
        "--ink": ink_d, "--ink-2": dt["--c-ink-2"], "--ink-3": INK3_DARK,
        "--primary": dt["--c-blue"], "--primary-hover": "#B6DCFB", "--on-primary": dt["--c-on-accent"],
        "--accent": dt["--c-blue"], "--accent-soft": dt["--c-blue-pale"], "--accent-line": dt["--c-blue-light"],
        "--ok": dt["--c-calm"], "--ok-soft": dt["--c-scale-1"], "--on-ok": dt["--c-bg"],
        "--warm": dt["--c-warm-ink"], "--warm-soft": dt["--c-sand-soft"], "--warm-ink": dt["--c-warm-ink"],
        "--warm-fill": dt["--c-warm"], "--on-warm": dt["--c-on-warm"],
        "--late": dt["--c-ink-2"], "--late-soft": dt["--c-surface-2"],
        "--err": dt["--c-signal"], "--err-ink": dt["--c-signal"], "--err-soft": dt["--c-signal-bg"],
        "--amber": dt["--c-amber"], "--amber-soft": dt["--c-amber-soft"],
        "--ring": dt["--c-focus"],
        "--s1": dt["--c-scale-1"], "--s2": dt["--c-scale-2"], "--s3": dt["--c-scale-3"], "--s4": dt["--c-scale-4"], "--s5": dt["--c-scale-5"],
        "--glass": dt["--c-surface"] + "B8", "--glass-solid": dt["--c-surface"], "--glass-edge": "#FFFFFF14",
        "--side": dt["--c-sidebar-bg"], "--nav-cur-bg": dt["--c-side-pill"], "--nav-cur-ink": dt["--c-side-pill-ink"],
        "--scrim": dt["--c-scrim"],
        "--shadow-float": "0 20px 48px -16px #000000B3",
        "--immersive": IMMERSIVE_DARK[0], "--immersive-2": IMMERSIVE_DARK[1], "--on-immersive": ink_d, "--on-immersive-2": IMMERSIVE_DARK[2],
    }
    return {"light": light, "dark": dark}, groups


# Not colours, and the same in both schemes (written once, in :root).
V3_SHARED = [
    ("Spacing: the live scale holds 1 to 8 (the prototype's 32px step is --sp-7 here); this adds the step past it", {
        "--sp-10": "40px"}),
    ("Corners of v3: panels and sheets, cards, rows and fields, chips and small items, pills", {
        "--r-panel": "24px", "--r-card": "20px", "--r-row": "14px", "--r-chip": "10px", "--r-pill": "9999px"}),
    ("Motion of v3: three durations, and its own curve (the live --ease is another one)", {
        "--dur-fast": "120ms", "--dur-mid": "200ms", "--dur-slow": "320ms", "--ease-v3": "cubic-bezier(0.2, 0.8, 0.2, 1)"}),
    ("The shadow of a card: the live one, so there is one source", {
        "--shadow": "var(--card-shadow)"}),
    ("Type of v3: the opt-in Plex family (400, 500, 600 and 700) declared in index.css; --font stays 400 and 600", {
        "--font-v3": '"IBM Plex Sans Arabic v3", system-ui, sans-serif'}),
]

V3_BEGIN = "/* v3 roles: begin (written by design/palette/genprod.py, do not edit by hand) */"
V3_END = "/* v3 roles: end */"


def render_v3(values, groups, shared, indent):
    """The text between the markers of one block: the roles by group, then (light only) the shared tokens."""
    lines = []
    for comment, names in groups:
        lines += ["", f"/* {comment} */"] + [f"{n}: {values[n]};" for n in names]
    for comment, items in shared or []:
        lines += ["", f"/* {comment} */"] + [f"{n}: {v};" for n, v in items.items()]
    return "".join("\n" + (indent + ln if ln else "") for ln in lines)


def fill_v3(text, values, groups, shared=None):
    """Rewrite every marked region of text (the blocks that carry the markers: the light :root,
    or the two dark blocks) with the roles of one scheme. Everything outside the markers is kept."""
    def sub(mo):
        indent = mo.group("ind")
        return f"{indent}{V3_BEGIN}{render_v3(values, groups, shared, indent)}\n{indent}{V3_END}"
    out, n = re.subn(r"^(?P<ind>[ ]*)" + re.escape(V3_BEGIN) + r".*?^(?P=ind)" + re.escape(V3_END), sub, text, flags=re.M | re.S)
    if n == 0:
        raise SystemExit("tokens.css has no v3 roles markers where the generator expects them")
    return out


def oklab(hx):
    f = lambda c: c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4
    r, g, b = (f(int(hx[i:i + 2], 16) / 255) for i in (1, 3, 5))
    l = (.4122214708 * r + .5363325363 * g + .0514459929 * b) ** (1 / 3)
    m = (.2119034982 * r + .6806995451 * g + .1073969566 * b) ** (1 / 3)
    s = (.0883024619 * r + .2817188376 * g + .6299787005 * b) ** (1 / 3)
    return (.2104542553 * l + .7936177850 * m - .0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + .4505937099 * s,
            .0259040371 * l + .7827717662 * m - .8086757660 * s)


def delta_e(a, b):
    return 100 * math.dist(oklab(a[:7]), oklab(b[:7]))


def validate(lt, dt, names):
    """The rules the palette must keep; a failure stops the script before it writes anything."""
    errors = []
    for scheme, t in (("light", lt), ("dark", dt)):
        if set(t) != names:
            errors.append(f"{scheme}: tokens differ from tokens.css: {sorted(set(t) ^ names)}")
            continue
        # nothing that is not an error may look like one
        for name in ("--c-amber", "--c-warm", "--c-warm-ink", "--c-sand", "--c-focus"):
            for err in ("--c-signal", "--c-signal-ink"):
                if delta_e(t[name], t[err]) < 7:
                    errors.append(f"{scheme}: {name} {t[name]} is {delta_e(t[name], t[err]):.1f} ΔE from {err} {t[err]} (needs 7)")
        for warm in ("--c-warm", "--c-warm-ink"):
            if delta_e(t["--c-amber"], t[warm]) < 7:
                errors.append(f"{scheme}: --c-amber is {delta_e(t['--c-amber'], t[warm]):.1f} ΔE from {warm} (needs 7)")
        if delta_e(t["--c-amber-soft"], t["--c-signal-bg"]) < 4:  # pale tints; the ink on each carries the difference
            errors.append(f"{scheme}: --c-amber-soft is too close to --c-signal-bg")
        lum = [oklab(t[f"--c-scale-{i}"])[0] for i in range(1, 6)]
        if not (all(a > b for a, b in zip(lum, lum[1:])) or all(a < b for a, b in zip(lum, lum[1:]))):
            errors.append(f"{scheme}: --c-scale-1..5 is not monotonic in lightness")
        for mark, ground in (("--c-calm", "--c-surface-3"), ("--c-calm", "--c-surface"), ("--c-blue", "--c-surface-3"),
                             ("--c-focus", "--c-surface"), ("--c-focus", "--c-bg"), ("--c-focus", "--c-hero-bg"),
                             ("--c-side-focus", "--c-sidebar-bg"), ("--c-side-pill", "--c-sidebar-bg")):
            if wcag(t[mark][:7], t[ground][:7]) < 3:
                errors.append(f"{scheme}: {mark} on {ground} is {wcag(t[mark][:7], t[ground][:7]):.2f} (needs 3)")
        if delta_e(t["--c-calm"], t["--c-blue"]) < 6:
            errors.append(f"{scheme}: --c-calm and --c-blue are too alike")
    if errors:
        raise SystemExit("palette rules broken:\n  " + "\n  ".join(errors))


V3_TEXT_PAIRS = [  # (mark, ground, needed ratio): the pairs of v3 that carry text or a control
    ("--ink-3", "--surface", 4.5), ("--ink-3", "--bg", 4.5), ("--on-primary", "--primary", 4.5),
    ("--border-control", "--surface", 3), ("--ring", "--bg", 3),
]


def validate_v3(v3):
    """The contrast rules of the v3 roles; a failure stops the script before it writes anything."""
    errors = []
    for scheme, t in v3.items():
        for mark, ground, need in V3_TEXT_PAIRS:
            ratio = wcag(t[mark][:7], t[ground][:7])
            if ratio < need:
                errors.append(f"{scheme}: {mark} on {ground} is {ratio:.2f} (needs {need})")
    if errors:
        raise SystemExit("v3 palette rules broken (darken the light --ink-3, lighten the dark one):\n  " + "\n  ".join(errors))


HEX = re.compile(r"#[0-9A-F]{6}(?:[0-9A-F]{2})?")


def rewrite_block(text, values):
    """Replace the value of every `--c-x: #...;` line (and --c-focus) found in text."""
    def sub(mo):
        name = mo.group(2)
        return f"{mo.group(1)}{name}: {values[name]};" if name in values else mo.group(0)
    return re.sub(r"^(\s*)(--c-[\w-]+): #[0-9A-Fa-f]{6,8};", sub, text, flags=re.M)


def build(web):
    lt, dt = light_tokens(), dark_tokens()
    v3, v3_groups = v3_colours(lt, dt)
    files = {}
    tok = (web / TOKENS_REL).read_text(encoding="utf-8")
    at = tok.index("@media (prefers-color-scheme: dark)")
    validate(lt, dt, set(re.findall(r"^\s*(--c-[\w-]+): #", tok[:at], flags=re.M)))
    validate_v3(v3)
    files[TOKENS_REL] = (fill_v3(rewrite_block(tok[:at], lt), v3["light"], v3_groups, V3_SHARED)
                                      + fill_v3(rewrite_block(tok[at:], dt), v3["dark"], v3_groups))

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
    new_tok = files[TOKENS_REL]
    palette = list(dict.fromkeys(h.upper() for h in HEX.findall(new_tok.upper())))
    st = re.sub(r"const PALETTE = \[\n(?: {2}'#[0-9A-Fa-f]+',\n)+\];",
                "const PALETTE = [\n" + "".join(f"  '{h}',\n" for h in palette) + "];", st)
    i = st.index("const expected: Record<string, string> = {")
    j = st.index("const expectedDark: Record<string, string> = {")
    ie, je = st.index("\n  };", i), st.index("\n  };", j)
    # the pinned values of v3 are written (and the keys the test does not list yet are added) by the same rule
    v3_shared = {n: v for _, items in V3_SHARED for n, v in items.items()}
    light_v3, dark_v3 = {**v3["light"], **v3_shared}, dict(v3["dark"])

    def keyed(seg, vals, extra):
        seg = re.sub(r"'(--[\w-]+)': '[^']*'", lambda mo: f"'{mo.group(1)}': '{vals[mo.group(1)]}'" if mo.group(1) in vals else mo.group(0), seg)
        return seg + "".join(f"\n    '{n}': '{v}'," for n, v in extra.items() if f"'{n}'" not in seg)
    st = (st[:i] + keyed(st[i:ie], {**lt, **light_v3}, light_v3) + st[ie:j]
          + keyed(st[j:je], {**dt, **dark_v3}, dark_v3) + st[je:])
    files["tests/styles.test.ts"] = st

    def remap(rel, mp):
        text = (web / rel).read_text(encoding="utf-8")
        return re.sub(r"#[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?\b", lambda mo: mp.get(mo.group(0).upper(), mo.group(0)), text)

    ct = (web / "tests/contrast.test.ts").read_text(encoding="utf-8")
    files["tests/contrast.test.ts"] = re.sub(r"(token\('--c-surface', 'dark'\)\)\.toBe\(')#[0-9A-Fa-f]{6}", lambda mo: mo.group(1) + dt["--c-surface"], ct)
    for rel in ("tests/ui/components.test.tsx", "e2e/helpers.spec.ts", "tests/shell.test.ts", "pwa.config.ts"):
        files[rel] = remap(rel, lmap)
    html = (web / INDEX_REL).read_text(encoding="utf-8")
    html = re.sub(r'(content=")#[0-9A-Fa-f]{6}(" media="\(prefers-color-scheme: light\)")', lambda mo: mo.group(1) + lt["--c-bg"] + mo.group(2), html)
    html = re.sub(r'(content=")#[0-9A-Fa-f]{6}(" media="\(prefers-color-scheme: dark\)")', lambda mo: mo.group(1) + dt["--c-bg"] + mo.group(2), html)
    files[INDEX_REL] = html
    return files, lt, dt, v3


def report(lt, dt, v3):
    pairs = [("--c-ink", "--c-surface"), ("--c-ink-2", "--c-surface"), ("--c-blue", "--c-surface"), ("--c-on-accent", "--c-blue"),
             ("--c-on-warm", "--c-warm"), ("--c-warm-ink", "--c-bg"), ("--c-calm", "--c-surface"), ("--c-signal-ink", "--c-surface"),
             ("--c-side-pill-ink", "--c-side-pill"), ("--c-line", "--c-surface")]
    for name, t in (("light", lt), ("dark", dt)):
        print(name, " ".join(f"{a[4:]}/{b[4:]}={wcag(t[a][:7], t[b][:7]):.2f}" for a, b in pairs))
        r = v3[name]
        print(name, "v3", " ".join(f"{a[2:]}/{b[2:]}={wcag(r[a][:7], r[b][:7]):.2f}" for a, b, _ in V3_TEXT_PAIRS))


if __name__ == "__main__":
    # The one folder this script writes into is <repo>/web. The argument only names it: a path built from
    # the command line is never used, so there is nothing to traverse out of the repository with.
    if len(sys.argv) < 2 or sys.argv[1] != "web":
        sys.exit("usage: python -X utf8 design/palette/genprod.py web [--check]")
    web = ROOT / "web"
    files, lt, dt, v3 = build(web)
    stale = [rel for rel, text in files.items() if (web / rel).read_text(encoding="utf-8") != text]
    if "--check" in sys.argv:
        allowed = {h.upper() for h in HEX.findall(files[TOKENS_REL].upper())} | {"#000000", "#FFFFFF"}
        for rel in ("tests/ui/components.test.tsx", "tests/shell.test.ts", "pwa.config.ts", INDEX_REL):  # helpers.spec.ts also holds off-palette test colours
            foreign = sorted({h.upper() for h in re.findall(r"#[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?\b", files[rel])} - allowed)
            if foreign:
                stale.append(f"{rel} (not in the palette: {' '.join(foreign)})")
        print("stale:", stale or "none")
        sys.exit(1 if stale else 0)
    for rel in stale:
        (web / rel).write_text(files[rel], encoding="utf-8", newline="\n")
    print("written:", stale)
    report(lt, dt, v3)
