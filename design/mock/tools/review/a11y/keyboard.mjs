// Tab walk on every route: order (RTL inversions), reach (focusables never reached), traps, focus obscured
// by sticky layers, and (390 only) the focus ring measured from screenshots: pixels that change when the
// element takes focus, and the contrast of each changed pixel against the same pixel unfocused.
// Usage: node keyboard.mjs [--w=390,1440] [--s=dark,light] [--r=home,habits] [--no-ring]
import fs from 'node:fs'; import path from 'node:path'
import { chromium, EXE, OUT, open, routes, pool } from './lib.mjs'
const args = process.argv.slice(2)
const arg = (k, d) => (args.find((a) => a.startsWith(`--${k}=`)) || `--${k}=${d}`).slice(k.length + 3)
const WIDTHS = arg('w', '390,1440').split(',').map(Number)
const SCHEMES = arg('s', 'dark,light').split(',')
const ONLY = arg('r', '').split(',').filter(Boolean)
const RING = !args.includes('--no-ring')
fs.mkdirSync(path.join(OUT, 'rings'), { recursive: true })
const browser = await chromium.launch({ executablePath: EXE })
let list = await routes(browser)
if (!list.find((e) => e.route === 'mission')) list.push({ route: 'mission', chrome: 'full' })
if (ONLY.length) list = list.filter((e) => ONLY.includes(e.route))
const CHUNK = arg('chunk', '')
if (CHUNK) { const [i, n] = CHUNK.split('/').map(Number); list = list.filter((_, k) => k % n === i) }
const dec = await (await browser.newContext()).newPage()
await dec.setContent('<canvas id=c></canvas>')
async function ringStats(a, b) {
  return dec.evaluate(async ([a, b]) => {
    const load = (s) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = 'data:image/png;base64,' + s })
    const [ia, ib] = await Promise.all([load(a), load(b)])
    const c = document.getElementById('c'); c.width = ia.width; c.height = ia.height
    const x = c.getContext('2d', { willReadFrequently: true })
    x.drawImage(ia, 0, 0); const A = x.getImageData(0, 0, ia.width, ia.height).data
    x.clearRect(0, 0, c.width, c.height); x.drawImage(ib, 0, 0); const B = x.getImageData(0, 0, ib.width, ib.height).data
    const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
    const L = (d, i) => 0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2])
    let changed = 0, ok3 = 0; const ratios = []
    for (let i = 0; i < A.length; i += 4) {
      const dd = Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2])
      if (dd < 24) continue
      changed++
      const la = L(A, i), lb = L(B, i); const r = (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
      ratios.push(r); if (r >= 3) ok3++
    }
    ratios.sort((p, q) => p - q)
    const q = (f) => ratios.length ? +ratios[Math.min(ratios.length - 1, Math.floor(ratios.length * f))].toFixed(2) : 0
    return { changed, ok3, p50: q(0.5), p90: q(0.9), max: q(1) }
  }, [a.toString('base64'), b.toString('base64')])
}
const INFO = () => {
  const a = document.activeElement
  if (!a || a === document.body) return null
  if (!a.dataset.rvId) a.dataset.rvId = String((window.__rvN = (window.__rvN || 0) + 1))
  const r = a.getBoundingClientRect()
  const name = (a.getAttribute('aria-label') || (a.getAttribute('aria-labelledby') || '').split(' ').map((id) => document.getElementById(id)?.textContent || '').join(' ') || a.textContent || a.getAttribute('title') || a.getAttribute('placeholder') || '').replace(/\s+/g, ' ').trim().slice(0, 50)
  const cs = getComputedStyle(a)
  const pts = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 3, r.top + 3], [r.right - 3, r.bottom - 3]]
  let covered = 0, by = ''
  for (const [x, y] of pts) {
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) { covered++; by = 'offscreen'; continue }
    const t = document.elementFromPoint(x, y)
    if (t && !a.contains(t) && !t.contains(a)) { covered++; const c = t.closest('[data-dock],.y-tabs,.roundbtn,.toast,.ov-sheet,.ov-drawer,.ytop,.y-session,.sbar') || t; by = (c.tagName.toLowerCase() + '.' + String(c.className)).slice(0, 50) }
  }
  const scroller = document.querySelector('.app-scroll')
  return { id: a.dataset.rvId, tag: a.tagName.toLowerCase(), role: a.getAttribute('role') || '', name, x: r.left, y: r.top, w: r.width, h: r.height,
    outline: `${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineColor}`, shadow: cs.boxShadow.slice(0, 60), covered, by, scrollY: scroller ? scroller.scrollTop : scrollY,
    inDialog: !!a.closest('[role="dialog"]'), fixed: !!a.closest('.y-tabs,.roundbtn,.y-rail,.y-side,[data-dock],.conn,.ytop,.y-head') }
}
const FOCUSABLES = () => {
  const sel = 'a[href], button, input, select, textarea, [tabindex], [role="button"], [role="switch"], [role="slider"], [role="radio"], [role="tab"], [role="checkbox"], [role="link"], [role="option"], [role="menuitem"]'
  const out = []
  const dlg = [...document.querySelectorAll('[role="dialog"]')].pop()
  for (const el of (dlg || document).querySelectorAll(sel)) {
    if (el.closest('.tool, .tool-handle')) continue
    if (el.disabled || el.closest('[inert], [aria-hidden="true"], [hidden]')) continue
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el)
    if (!r.width || !r.height || cs.visibility === 'hidden' || cs.display === 'none') continue
    if (el.dataset.rvId && window.__rvReached.has(el.dataset.rvId)) continue
    if (el.matches('.app-scroll, main, [role="main"], [role="dialog"]')) continue
    if (el.closest('details:not([open])') && !el.matches('summary')) continue
    const ti = el.getAttribute('tabindex')
    const role = el.getAttribute('role') || el.tagName.toLowerCase()
    let reason = ti === '-1' ? 'tabindex=-1' : 'reachable but not reached'
    if (ti === '-1') {
      const grp = el.closest('[role="radiogroup"],[role="tablist"],[role="grid"],[role="listbox"],[role="toolbar"],[role="group"],[role="menu"]')
      if (grp && [...grp.querySelectorAll('[data-rv-id]')].some((x) => window.__rvReached.has(x.dataset.rvId))) continue
      if (!grp) continue // programmatic focus targets (headings, panels) are not meant to be tabbed
      reason += ' (its group was not reached)'
    }
    out.push({ tag: el.tagName.toLowerCase(), role, reason, name: (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40), cls: String(el.className).slice(0, 40) })
  }
  return out
}
const jobs = []
for (const e of list) for (const width of WIDTHS) for (const scheme of (width === 390 ? SCHEMES : ['dark'])) jobs.push({ ...e, width, scheme })
console.error(jobs.length, 'walks')
let done = 0
const res = await pool(jobs, 3, async (j) => {
  let ctx, page
  try { ({ ctx, page } = await open(browser, j.route, { width: j.width, scheme: j.scheme })) } catch (e) { return { route: j.route, width: j.width, scheme: j.scheme, error: 'open: ' + String(e).slice(0, 120) } }
  const stops = []; let stuck = 0, last = null, cycled = false
  try {
    await page.evaluate(() => { window.__rvReached = new Set(); document.activeElement?.blur?.() })
    for (let i = 0; i < 260; i++) {
      await page.keyboard.press('Tab')
      await page.waitForTimeout(25)
      const s = await page.evaluate(INFO)
      if (!s) { stops.push({ body: true }); continue }
      await page.evaluate((id) => window.__rvReached.add(id), s.id)
      if (s.id === last) { if (++stuck > 3) break; continue } else stuck = 0
      const first = stops.find((x) => !x.body)
      if (first && s.id === first.id) { cycled = true; break }
      last = s.id
      if (RING && j.width === 390 && s.w > 0) {
        const m = 6, H = 844
        const x0 = Math.max(0, s.x - m), y0 = Math.max(0, s.y - m)
        const clip = { x: x0, y: y0, width: Math.min(s.w + 2 * m, 390 - x0), height: Math.min(s.h + 2 * m, H - y0) }
        if (clip.width > 2 && clip.height > 2 && s.y + s.h > 0 && s.y < H) {
          const fa = await page.screenshot({ clip })
          await page.keyboard.press('Shift+Tab'); await page.waitForTimeout(40)
          const sy = await page.evaluate(() => { const sc = document.querySelector('.app-scroll'); return sc ? sc.scrollTop : scrollY })
          const fb = await page.screenshot({ clip })
          await page.keyboard.press('Tab'); await page.waitForTimeout(40)
          s.ring = sy === s.scrollY ? await ringStats(fa, fb) : { moved: true }
          s.ring.perim = Math.round(2 * (s.w + s.h))
          if (!s.ring.moved && s.ring.ok3 < s.ring.perim) {
            const n = `ring-${j.route.replace(/[/?=&]/g, '_')}-${j.scheme}-${s.id}.png`
            fs.writeFileSync(path.join(OUT, 'rings', n), fa); fs.writeFileSync(path.join(OUT, 'rings', n.replace('.png', '-off.png')), fb); s.ring.shot = n
          }
        }
      }
      stops.push(s)
    }
    const missed = await page.evaluate(FOCUSABLES)
    const real = stops.filter((s) => !s.body)
    const inv = []
    for (let i = 1; i < real.length; i++) {
      const a = real[i - 1], b = real[i]
      if (a.fixed !== b.fixed || a.inDialog !== b.inDialog || a.scrollY !== b.scrollY) continue
      const ov = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
      if (ov > 0.5 * Math.min(a.h, b.h) && b.x >= a.x + a.w - 2) inv.push(`«${a.name.slice(0, 28)}» → «${b.name.slice(0, 28)}»`)
    }
    return { route: j.route, width: j.width, scheme: j.scheme, count: real.length, cycled, trap: stuck > 3 ? last : null, stops: real, missed, inversions: inv,
      obscured: real.filter((s) => s.covered >= 2 && s.by !== 'offscreen').map((s) => `«${s.name.slice(0, 30)}» by ${s.by}`) }
  } catch (e) { return { route: j.route, width: j.width, scheme: j.scheme, error: String(e).slice(0, 200) } }
  finally { await ctx.close(); if (++done % 20 === 0) console.error(done) }
})
await browser.close()
fs.writeFileSync(path.join(OUT, `keyboard${ONLY.length ? '-sample' : ''}${CHUNK ? '-' + CHUNK.replace('/', 'of') : ''}.json`), JSON.stringify(res, null, 1))
for (const r of res) {
  const measured = (r.stops || []).filter((s) => s.ring && !s.ring.moved)
  const ringFail = measured.filter((s) => s.ring.ok3 < s.ring.perim)
  console.log(`${r.route} ${r.width}${r.scheme?.[0]} stops=${r.count} cycled=${r.cycled} trap=${r.trap} missed=${r.missed?.length} inv=${r.inversions?.length} obsc=${r.obscured?.length} ringFail=${ringFail.length}/${measured.length} ${r.error || ''}`)
}
