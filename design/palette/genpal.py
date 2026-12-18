"""Generate the A2 / C / D candidate palettes for «يومي» from OKLCH, one rule set, three hue choices.
Writes a CSS fragment (stdout file) and a JSON of every token (for the report). Run with python -X utf8."""
import json, math, sys

def oklch_to_srgb(L, C, H):
    a, b = C * math.cos(math.radians(H)), C * math.sin(math.radians(H))
    l_ = L + 0.3963377774 * a + 0.2158037573 * b
    m_ = L - 0.1055613458 * a - 0.0638541728 * b
    s_ = L - 0.0894841775 * a - 1.2914855480 * b
    l, m, s = l_ ** 3, m_ ** 3, s_ ** 3
    r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s
    g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s
    bb = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
    return r, g, bb

def in_gamut(rgb):
    return all(-1e-4 <= c <= 1 + 1e-4 for c in rgb)

def enc(c):
    c = min(1, max(0, c))
    return 12.92 * c if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055

def hexc(L, C, H, alpha=None):
    while C > 0 and not in_gamut(oklch_to_srgb(L, C, H)):
        C -= 0.002  # gamut map by chroma reduction, lightness and hue kept
    r, g, b = (round(enc(c) * 255) for c in oklch_to_srgb(L, max(C, 0), H))
    h = f"#{r:02X}{g:02X}{b:02X}"
    return h + (f"{round(alpha * 255):02X}" if alpha is not None else "")

def lin(hx):
    return [((int(hx[i:i + 2], 16) / 255) / 12.92 if int(hx[i:i + 2], 16) / 255 <= 0.04045 else (((int(hx[i:i + 2], 16) / 255) + 0.055) / 1.055) ** 2.4) for i in (1, 3, 5)]

def wcag(a, b):
    la = 0.2126 * lin(a)[0] + 0.7152 * lin(a)[1] + 0.0722 * lin(a)[2]
    lb = 0.2126 * lin(b)[0] + 0.7152 * lin(b)[1] + 0.0722 * lin(b)[2]
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)

def apca(txt, bg):  # APCA-W3 0.0.98G-4g
    def y(hx):
        r, g, b = (int(hx[i:i + 2], 16) / 255 for i in (1, 3, 5))
        v = 0.2126729 * r ** 2.4 + 0.7151522 * g ** 2.4 + 0.0721750 * b ** 2.4
        return v + (0.022 - v) ** 1.414 if v < 0.022 else v
    yt, yb = y(txt), y(bg)
    if yb > yt:
        s = (yb ** 0.56 - yt ** 0.57) * 1.14
        return 0 if s < 0.1 else (s - 0.027) * 100
    s = (yb ** 0.65 - yt ** 0.62) * 1.14
    return 0 if s > -0.1 else (s + 0.027) * 100

# hue choices; everything else is the same rule set
CANDS = {
    "A2": dict(name="فيروزي هادئ", dn=(210, .028), ln=(95, .009), acc=(182, .11, .095), warm=(70, .13, .14)),
    "C": dict(name="مريمية ورمل", dn=(95, .005), accL=.44, ln=(95, .014), acc=(158, .085, .075), warm=(78, .10, .12)),
    "D": dict(name="أزرق الفجر", dn=(262, .035), ln=(255, .006), acc=(245, .085, .10), warm=(50, .10, .13), auwarm=(250, .035)),
}
ERR_H = 28

def dark(p):
    Hn, cn = p["dn"]; Ha, ca, _ = p["acc"]; Hw, cw, _ = p["warm"]
    t = {}
    t["--bg"] = hexc(.205, cn, Hn); t["--tray"] = hexc(.235, cn, Hn); t["--surface"] = hexc(.265, cn, Hn)
    s2 = hexc(.30, cn, Hn); t["--surface-2"] = s2 + "B3"; t["--surface-2-solid"] = s2
    t["--surface-3"] = hexc(.38, cn, Hn); t["--seg-on"] = hexc(.44, cn, Hn); t["--hair"] = hexc(.33, cn, Hn)
    t["--line"] = hexc(.70, cn * 1.2, Hn)
    t["--ink"] = hexc(.98, .005, Hn); t["--ink-2"] = hexc(.915, cn * .7, Hn); t["--ink-3"] = hexc(.845, cn * .8, Hn)
    acc = hexc(.82, ca, Ha)
    t["--accent"] = acc; t["--on-accent"] = hexc(.22, .04, Ha); t["--accent-soft"] = hexc(.38, ca * .5, Ha)
    t["--ring"] = hexc(.91, ca * .6, Ha); t["--on-hue"] = t["--on-accent"]
    for d in ("hab", "foc", "bre"):
        t[f"--{d}"] = acc; t[f"--{d}-soft"] = s2 + "B3"; t[f"--{d}-soft-solid"] = s2
    ms = hexc(.36, cw * .4, Hw)
    t["--moo"] = hexc(.80, cw, Hw); t["--moo-soft"] = ms + "CC"; t["--moo-soft-solid"] = ms
    ls = hexc(.335, cn * .7, Hn)
    t["--late"] = hexc(.875, cn * .6, Hn); t["--late-soft"] = ls + "CC"; t["--late-soft-solid"] = ls
    t["--err"] = hexc(.80, .12, ERR_H); t["--err-soft"] = hexc(.32, .05, ERR_H)
    tray = t["--tray"]
    t["--glass"] = tray + "C2"; t["--glass-strong"] = tray + "EB"; t["--glass-solid"] = tray
    t["--glass-edge"] = "#FFFFFF1A"; t["--glass-hi"] = "#FFFFFF24"; t["--glass-shade"] = hexc(.10, cn, Hn, .5)
    t["--glass-sheen"] = "#FFFFFF14"; t["--glass-pill"] = t["--accent-soft"]
    t["--card-glass"] = t["--surface"] + "A6"; t["--card-glass-hover"] = s2 + "99"
    t["--hero-bg"] = hexc(.32, ca * .45, Ha, .72); t["--hero-border"] = hexc(.64, ca, Ha); t["--heat-0"] = s2
    mid, wm = (.64, ca, Ha), ((.80, p["auwarm"][1], p["auwarm"][0]) if "auwarm" in p else (.82, cw, Hw))
    t["--au-1"] = hexc(*mid, .30); t["--au-2"] = hexc(*wm, .16); t["--au-3"] = hexc(*wm, .18)
    t["--au-4"] = hexc(*mid, .22); t["--au-5"] = hexc(*mid, .30); t["--au-base"] = hexc(.42, cn * 1.3, Hn, .35)
    return t

def light(p):
    Hn, cn = p["ln"]; Ha, _, ca = p["acc"]; Hw, _, cw = p["warm"]
    t = {}
    t["--bg"] = hexc(.968, cn, Hn); t["--tray"] = hexc(.94, cn, Hn); t["--surface"] = "#FFFFFF"
    s2 = hexc(.958, cn, Hn); t["--surface-2"] = s2 + "B8"; t["--surface-2-solid"] = s2
    t["--surface-3"] = hexc(.905, cn, Hn); t["--seg-on"] = "#FFFFFF"; t["--hair"] = hexc(.885, cn, Hn)
    t["--line"] = hexc(.57, .02, Ha)
    t["--ink"] = hexc(.22, .03, Ha); t["--ink-2"] = hexc(.345, .025, Ha); t["--ink-3"] = hexc(.445, .02, Ha)
    acc = hexc(p.get("accL", .49), ca, Ha)
    t["--accent"] = acc; t["--on-accent"] = "#FFFFFF"; t["--accent-soft"] = hexc(.945, .035, Ha)
    t["--ring"] = acc; t["--on-hue"] = "#FFFFFF"
    for d in ("hab", "foc", "bre"):
        t[f"--{d}"] = acc; t[f"--{d}-soft"] = s2 + "B8"; t[f"--{d}-soft-solid"] = s2
    ms = hexc(.95, .035, Hw)
    t["--moo"] = hexc(.63, cw, Hw); t["--moo-soft"] = ms; t["--moo-soft-solid"] = ms
    ls = hexc(.925, .012, Ha)
    t["--late"] = hexc(.43, .02, Ha); t["--late-soft"] = ls; t["--late-soft-solid"] = ls
    t["--err"] = hexc(.53, .16, ERR_H); t["--err-soft"] = hexc(.955, .03, ERR_H)
    t["--glass"] = "#FFFFFFC7"; t["--glass-strong"] = "#FFFFFFF0"; t["--glass-solid"] = t["--tray"]
    t["--glass-edge"] = "#FFFFFFCC"; t["--glass-hi"] = "#FFFFFF"; t["--glass-shade"] = t["--ink"] + "1A"
    t["--glass-sheen"] = "#FFFFFF8C"; t["--glass-pill"] = t["--accent-soft"]
    t["--card-glass"] = "#FFFFFFB3"; t["--card-glass-hover"] = "#FFFFFFD1"
    t["--hero-bg"] = hexc(.955, .03, Ha, .78); t["--hero-border"] = hexc(.64, ca, Ha); t["--heat-0"] = s2
    mid, wm = (.64, ca, Ha), ((.80, p["auwarm"][1], p["auwarm"][0]) if "auwarm" in p else (.82, cw, Hw))
    t["--au-1"] = hexc(*mid, .18); t["--au-2"] = hexc(*wm, .22); t["--au-3"] = hexc(*wm, .20)
    t["--au-4"] = hexc(*mid, .14); t["--au-5"] = hexc(*mid, .20); t["--au-base"] = t["--ink"] + "0F"
    return t

def block(sel, toks, indent=""):
    body = "\n".join(f"{indent}  {k}: {v};" for k, v in toks.items())
    return f"{indent}{sel} {{\n{body}\n{indent}}}\n"

def main():
    css, data, checks = [], {}, []
    for cid, p in CANDS.items():
        d, l = dark(p), light(p)
        data[cid] = {"name": p["name"], "dark": d, "light": l}
        css.append(f"/* ===== المرشح {cid} «{p['name']}»: الداكن (مولَّد من OKLCH، docs/research/2026-12-13-color) ===== */\n")
        css.append(block(f':root[data-palette="{cid}"]:not(.solid-glass),\n:root[data-palette="{cid}"][data-theme="dark"]:not(.solid-glass),\n:root:not(.solid-glass) [data-pal-preview="{cid}"],\n:root[data-theme="dark"]:not(.solid-glass) [data-pal-preview="{cid}"]', d))
        css.append(f"/* ===== المرشح {cid}: الفاتح بتفضيل الجهاز ===== */\n@media (prefers-color-scheme: light) {{\n")
        css.append(block(f':root[data-palette="{cid}"]:not([data-theme="dark"]):not(.solid-glass),\n  :root:not([data-theme="dark"]):not(.solid-glass) [data-pal-preview="{cid}"]', l, "  "))
        css.append("}\n")
        css.append(f"/* ===== المرشح {cid}: الفاتح المفروض ===== */\n")
        css.append(block(f':root[data-palette="{cid}"][data-theme="light"]:not(.solid-glass),\n:root[data-theme="light"]:not(.solid-glass) [data-pal-preview="{cid}"]', l))
        # solid pre-checks (the browser pixel scan over the aurora is the real gate)
        for th, t in (("dark", d), ("light", l)):
            bg = t["--surface"] if th == "light" else t["--surface"]
            for k in ("--ink", "--ink-2", "--ink-3", "--accent", "--late", "--err"):
                checks.append((cid, th, k, round(wcag(t[k], bg), 2), round(apca(t[k], bg), 1)))
            checks.append((cid, th, "--line/bg", round(wcag(t["--line"], t["--bg"]), 2), None))
            checks.append((cid, th, "--moo/surface (رسم)", round(wcag(t["--moo"], bg), 2), None))
            checks.append((cid, th, "on-accent/accent", round(wcag(t["--on-accent"], t["--accent"]), 2), round(apca(t["--on-accent"], t["--accent"]), 1)))

    out_css, out_json = sys.argv[1], sys.argv[2]
    open(out_css, "w", encoding="utf-8", newline="\n").write("".join(css))
    json.dump({"tokens": data, "checks": checks}, open(out_json, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    for c in checks:
        print(*c)


if __name__ == "__main__":
    main()
