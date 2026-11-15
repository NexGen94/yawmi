// Non-text contrast (WCAG 1.4.11) from the resolved tokens in each theme: the pairs the shared
// components actually draw (see ui.css). Prints ratio and pass/fail against 3:1.
import fs from 'node:fs'; import path from 'node:path'
import { chromium, EXE, OUT, open } from './lib.mjs'
const PAIRS = [
  // [what, foreground token, background token, need]
  ['مسار الحلقة/الشريط الفارغ (ring .trk, segbar, lvl .bar, streak, pbar.empty) على البطاقة', '--surface-3', '--surface', 3],
  ['مسار المنزلق (track) على البطاقة: الإطار --line', '--line', '--surface', 3],
  ['إطار مسار المفتاح (.sw-track) --line على البطاقة', '--line', '--surface', 3],
  ['مقبض المفتاح المتوقف (--ink-2) على مساره (--surface-3)', '--ink-2', '--surface-3', 3],
  ['إطار الحقل (.field 1.5px --line) على البطاقة', '--line', '--surface', 3],
  ['إطار الحقل (.field) على خلفيته --surface-2', '--line', '--surface-2', 3],
  ['الرقاقة (.chip) غير المختارة: --surface-2 على البطاقة (بلا إطار)', '--surface-2', '--surface', 3],
  ['المقطّع (.segc) حاوية --surface-2 على البطاقة', '--surface-2', '--surface', 3],
  ['المقطّع: القرص المختار --seg-on على الحاوية --surface-2', '--seg-on', '--surface-2', 3],
  ['الرقاقة المختارة: إطار --accent على --accent-soft', '--accent', '--accent-soft', 3],
  ['دائرة التأشير غير المؤشَّرة: حلقة --hab على البطاقة', '--hab', '--surface', 3],
  ['دائرة التأشير: حلقة --foc', '--foc', '--surface', 3],
  ['دائرة التأشير: حلقة --moo', '--moo', '--surface', 3],
  ['دائرة التأشير: حلقة --bre', '--bre', '--surface', 3],
  ['دائرة التأشير: حلقة --late', '--late', '--surface', 3],
  ['قوس الحلقة المملوء --hab على المسار --surface-3', '--hab', '--surface-3', 3],
  ['قوس --foc على المسار', '--foc', '--surface-3', 3],
  ['قوس --moo على المسار', '--moo', '--surface-3', 3],
  ['خط الوتيرة المطلوب (.pace .req --ink-2 متقطع) على البطاقة', '--ink-2', '--surface', 3],
  ['خلية خريطة الحرارة 0 على البطاقة', '--heat-0', '--surface', 3],
  ['خريطة الحرارة 1 على البطاقة', '--heat-1', '--surface', 3],
  ['خريطة الحرارة 1 مقابل 0', '--heat-1', '--heat-0', 3],
  ['خريطة الحرارة 2 مقابل 1', '--heat-2', '--heat-1', 3],
  ['خريطة الحرارة 4 على البطاقة', '--heat-4', '--surface', 3],
  ['حدّ البطاقة (--hair) على الخلفية', '--hair', '--bg', 3],
  ['البطاقة نفسها --surface على الخلفية --bg', '--surface', '--bg', 3],
  ['حلقة التركيز --ring على البطاقة', '--ring', '--surface', 3],
  ['حلقة التركيز --ring على الخلفية', '--ring', '--bg', 3],
  ['حلقة التركيز --ring على --accent (زر أساسي)', '--ring', '--accent', 3],
  ['زر أساسي --accent على البطاقة (حدّ الزر)', '--accent', '--surface', 3],
  ['زر tonal: --surface-2 على البطاقة', '--surface-2', '--surface', 3],
]
const browser = await chromium.launch({ executablePath: EXE })
const out = {}
for (const scheme of ['dark', 'light']) {
  const { ctx, page } = await open(browser, 'gallery', { width: 1440, scheme })
  out[scheme] = await page.evaluate((PAIRS) => {
    const probe = document.createElement('div'); document.querySelector('.app').appendChild(probe)
    const col = (v) => { probe.style.color = `var(${v})`; const c = getComputedStyle(probe).color; const m = c.match(/[\d.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1, raw: c } }
    const bgc = col('--surface')
    const over = (t, u) => ({ r: t.r * t.a + u.r * (1 - t.a), g: t.g * t.a + u.g * (1 - t.a), b: t.b * t.a + u.b * (1 - t.a), a: 1 })
    const lum = ({ r, g, b }) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0)
    const page = col('--bg')
    return PAIRS.map(([what, f, b, need]) => {
      let bc = col(b); if (bc.a < 1) bc = over(bc, page)
      let fc = col(f); if (fc.a < 1) fc = over(fc, bc)
      const L1 = lum(fc), L2 = lum(bc); const r = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05)
      return { what, f, b, fg: col(f).raw, bg: col(b).raw, ratio: +r.toFixed(2), pass: r >= need }
    })
  }, PAIRS)
  await ctx.close()
}
await browser.close()
fs.writeFileSync(path.join(OUT, 'noncontrast.json'), JSON.stringify(out, null, 1))
for (const s of ['dark', 'light']) { console.log('==', s); for (const p of out[s]) console.log(`${p.pass ? 'ok  ' : 'FAIL'} ${String(p.ratio).padStart(5)}  ${p.f} on ${p.b}  ${p.what}  (${p.fg} / ${p.bg})`) }
