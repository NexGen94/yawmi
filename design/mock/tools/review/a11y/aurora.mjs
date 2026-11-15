// (aurora variant) Header text over the aurora gradient, per time of day. Derived from glass.mjs.
// Text on glass over the WORST content passing underneath. For each text element on a glass layer
// (tab bar, round button, connection pill, save docks, session bar, side panel, header capsule), scroll
// .app-scroll through the whole page; at each position screenshot the element with its text (A) and with
// the text made transparent (B). Changed pixels are glyph pixels; per pixel ratio = A vs B (glyph against
// the real composited backdrop). The element's contrast at that position = 90th percentile of the
// glyph pixel ratios (anti-aliased edges excluded). Reports the minimum over positions.
// Usage: node glass.mjs [--w=390] [--s=dark,light] [--r=home,habits]
import fs from 'node:fs'; import path from 'node:path'
import { chromium, EXE, OUT, open, pool } from './lib.mjs'
const args = process.argv.slice(2)
const arg = (k, d) => (args.find((a) => a.startsWith(`--${k}=`)) || `--${k}=${d}`).slice(k.length + 3)
const W = arg('w', '390,1440').split(',').map(Number)
const S = arg('s', 'dark,light').split(',')
const R = arg('r', 'home,breath,breath/session?demo=run,focus/session?demo=run,day/evening,goals/O4').split(',')
const T = arg('t', 'morning,day,evening').split(',')
const STEP = 100000
fs.mkdirSync(path.join(OUT, 'aurora'), { recursive: true })
const browser = await chromium.launch({ executablePath: EXE })
const dec = await (await browser.newContext()).newPage()
await dec.setContent('<canvas id=c></canvas>')
async function glyph(a, b) {
  return dec.evaluate(async ([a, b]) => {
    const load = (s) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = 'data:image/png;base64,' + s })
    const [ia, ib] = await Promise.all([load(a), load(b)])
    const c = document.getElementById('c'); c.width = ia.width; c.height = ia.height
    const x = c.getContext('2d', { willReadFrequently: true })
    x.drawImage(ia, 0, 0); const A = x.getImageData(0, 0, ia.width, ia.height).data
    x.clearRect(0, 0, c.width, c.height); x.drawImage(ib, 0, 0); const B = x.getImageData(0, 0, ib.width, ib.height).data
    const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
    const L = (d, i) => 0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2])
    const rs = []
    for (let i = 0; i < A.length; i += 4) {
      if (Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]) < 30) continue
      const la = L(A, i), lb = L(B, i); rs.push((Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05))
    }
    rs.sort((p, q) => p - q)
    return { n: rs.length, p90: rs.length ? +rs[Math.floor(rs.length * 0.9)].toFixed(2) : null }
  }, [a.toString('base64'), b.toString('base64')])
}
const TARGETS = () => {
  // text-bearing leaf elements inside glass layers (not inside a solid button that carries its own fill)
  const out = []
  const layers = [...document.querySelectorAll('.app .ytop, .app .y-head, .app main > header, .app .crumbs, .app .ss-top, .app .ss-head')]
  const seen = new Set()
  for (const L of layers) {
    const w = document.createTreeWalker(L, NodeFilter.SHOW_TEXT)
    while (w.nextNode()) {
      const t = w.currentNode; if (!t.textContent.trim()) continue
      const el = t.parentElement
      if (seen.has(el) || el.closest('.sr, [aria-hidden="true"], kbd')) continue
      const r = el.getBoundingClientRect(); if (r.width < 4 || r.height < 4) continue
      const solid = el.closest('.btn, .card, .badge, .glass')
      if (solid && L.contains(solid)) continue
      seen.add(el)
      el.dataset.rvGlass = String(out.length)
      const cs = getComputedStyle(el)
      out.push({ i: out.length, text: el.textContent.replace(/\s+/g, ' ').trim().slice(0, 30), layer: (L.className.toString().split(' ').slice(0, 2).join('.') || L.tagName), size: parseFloat(cs.fontSize), weight: +cs.fontWeight })
    }
  }
  return out
}
const jobs = []
for (const route of R) for (const width of W) for (const scheme of S) for (const time of T) jobs.push({ route, width, scheme, time })
const res = await pool(jobs, 3, async (j) => {
  const { ctx, page } = await open(browser, j.route, { width: j.width, scheme: j.scheme, mock: { time: j.time } })
  try {
    await page.addStyleTag({ content: '.rv-clear, .rv-clear * { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important }' })
    const targets = await page.evaluate(TARGETS)
    const H = await page.evaluate(() => { const s = document.querySelector('.app-scroll'); return s ? s.scrollHeight - s.clientHeight : 0 })
    const worst = targets.map((t) => ({ ...t, min: Infinity, at: null }))
    for (let y = 0; y <= H + STEP - 1; y += STEP) {
      await page.evaluate((y) => { const s = document.querySelector('.app-scroll'); if (s) s.scrollTop = y }, Math.min(y, H))
      await page.waitForTimeout(60)
      for (const t of worst) {
        const box = await page.evaluate((i) => { const el = document.querySelector(`[data-rv-glass="${i}"]`); if (!el) return null; const r = el.getBoundingClientRect(); return r.width ? { x: r.left, y: r.top, width: r.width, height: r.height } : null }, t.i)
        if (!box || box.y < 0 || box.y + box.height > (j.width === 390 ? 844 : 900) || box.x < 0) continue
        const clip = { x: Math.max(0, box.x - 2), y: Math.max(0, box.y - 2), width: box.width + 4, height: box.height + 4 }
        const a = await page.screenshot({ clip })
        await page.evaluate((i) => document.querySelector(`[data-rv-glass="${i}"]`).classList.add('rv-clear'), t.i)
        const b = await page.screenshot({ clip })
        await page.evaluate((i) => document.querySelector(`[data-rv-glass="${i}"]`).classList.remove('rv-clear'), t.i)
        const g = await glyph(a, b)
        if (g.p90 !== null && g.n > 8 && g.p90 < t.min) {
          t.min = g.p90; t.at = Math.min(y, H)
          if (g.p90 < 4.5) fs.writeFileSync(path.join(OUT, 'aurora', `aurora-${j.route.replace(/[/?=&]/g, '_')}-${j.width}-${j.scheme}-${t.i}.png`), a)
        }
      }
      if (H === 0) break
    }
    // a screenshot of the worst position for the first failing element, whole viewport
    const fail = worst.filter((t) => t.min < (t.size >= 24 || (t.size >= 18.66 && t.weight >= 700) ? 3 : 4.5))
    if (fail.length) {
      await page.evaluate((y) => { const s = document.querySelector('.app-scroll'); if (s) s.scrollTop = y }, fail[0].at)
      await page.waitForTimeout(80)
      await page.screenshot({ path: path.join(OUT, 'aurora', `view-${j.route.replace(/[/?=&]/g, '_')}-${j.width}-${j.scheme}.png`) })
    }
    return { ...j, positions: Math.floor(H / STEP) + 1, worst: worst.map((t) => ({ text: t.text, layer: t.layer, size: t.size, min: t.min === Infinity ? null : t.min, at: t.at })) }
  } catch (e) { return { ...j, error: String(e).slice(0, 200) } } finally { await ctx.close() }
})
await browser.close()
fs.writeFileSync(path.join(OUT, 'aurora.json'), JSON.stringify(res, null, 1))
for (const r of res) {
  if (r.error) { console.log(r.route, r.width, r.scheme, r.error); continue }
  const bad = r.worst.filter((t) => t.min !== null && t.min < 4.5)
  const all = r.worst.filter((t) => t.min !== null)
  console.log(`${r.route} ${r.time} ${r.width}${r.scheme[0]} pos=${r.positions} measured=${all.length} min=${Math.min(...all.map((t) => t.min))} below4.5=${bad.map((t) => `«${t.text}» ${t.size}px ${t.min}@${t.at} [${t.layer}]`).join('; ')}`)
}
