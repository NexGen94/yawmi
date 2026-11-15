// Design review (phase 6): per route × size, find overlapping text, clipped text, and count the
// prominent buttons (.btn.primary) on the page and inside the first viewport.
// Usage: node design/mock/tools/review/layoutscan.mjs [--sizes 390,768,1440] [--scheme dark] [--time day]
//        [--routes a,b] [--out design/mock/shots/review-design/layoutscan.json]
import { createRequire } from 'node:module'
import { pathToFileURL, fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium } = require('playwright-core')
const here = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d }
const file = path.resolve(opt('file', path.join(here, '../../dist/mock.html')))
const SIZES = opt('sizes', '390,768,1440').split(',').map(Number)
const SCHEME = opt('scheme', 'dark')
const TIME = opt('time', 'day')
const OUT = path.resolve(opt('out', path.join(here, '../../shots/review-design/layoutscan.json')))
const FILTER = opt('routes', null)
const H = { 390: 844, 768: 1024, 1440: 900 }
const exe = process.env.PW_CHROME || 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe'
const browser = await chromium.launch({ executablePath: exe })

const SCAN = () => {
  const vis = (el) => { const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity !== 0 }
  const layer = (el) => { for (let e = el; e && e !== document.body; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === 'fixed' || p === 'sticky') return e } return null }
  const texts = []
  const w = document.createTreeWalker(document.querySelector('.app') || document.body, NodeFilter.SHOW_TEXT)
  while (w.nextNode()) {
    const t = w.currentNode; const el = t.parentElement
    if (!t.textContent.trim() || !el || el.closest('.sr, [aria-hidden="true"], .mock-toolbar, svg')) continue
    if (!vis(el)) continue
    const r = document.createRange(); r.selectNodeContents(t)
    let rects = [...r.getClientRects()].filter((q) => q.width > 2 && q.height > 2)
    if (el.closest('[inert], [hidden]')) continue
    let hiddenAnc = false
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      const cs = getComputedStyle(e)
      if (+cs.opacity < 0.05 || cs.visibility === 'hidden') { hiddenAnc = true; break }
      if (/hidden|clip|auto|scroll/.test(cs.overflowX + cs.overflowY) && !e.classList.contains('app-scroll')) {
        const c = e.getBoundingClientRect()
        rects = rects.map((q) => ({ left: Math.max(q.left, c.left), right: Math.min(q.right, c.right), top: Math.max(q.top, c.top), bottom: Math.min(q.bottom, c.bottom) })).filter((q) => q.right - q.left > 2 && q.bottom - q.top > 2)
      }
    }
    if (hiddenAnc) continue
    rects = rects.filter((q) => q.top >= 0 && q.bottom <= innerHeight && q.left >= 0 && q.right <= innerWidth)
    rects = rects.filter((q) => { const h = document.elementFromPoint((q.left + q.right) / 2, (q.top + q.bottom) / 2); return h && (h === el || el.contains(h) || h.contains(el)) })
    if (!rects.length) continue
    texts.push({ t: t.textContent.trim().slice(0, 40), el, rects, layer: layer(el) })
  }
  const overlaps = []
  for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
    const a = texts[i], b = texts[j]
    if (a.layer !== b.layer) continue // floating layer over content is by design
    if (a.el === b.el) continue
    for (const p of a.rects) for (const q of b.rects) {
      const x = Math.min(p.right, q.right) - Math.max(p.left, q.left)
      const y = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top)
      if (x > 3 && y > 4) { overlaps.push({ a: a.t, b: b.t, x: Math.round(x), y: Math.round(y), top: Math.round(p.top) }); break }
    }
  }
  const clipped = []
  for (const el of document.querySelectorAll('.app *')) {
    if (el.closest('.sr, .mock-toolbar, svg') || !vis(el)) continue
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
    if (!own) continue
    const cs = getComputedStyle(el)
    const hid = /hidden|clip/.test(cs.overflowX + cs.overflowY) || cs.textOverflow === 'ellipsis' || +cs.webkitLineClamp > 0
    if (!hid) continue
    if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 2) clipped.push({ t: el.textContent.trim().slice(0, 50), cls: String(el.className).slice(0, 40) })
  }
  const sc = document.querySelector('.app-scroll')
  const vh = innerHeight
  const prim = [...document.querySelectorAll('.btn.primary')].filter((b) => vis(b) && b.getClientRects().length)
  const primaries = prim.map((b) => { const r = b.getBoundingClientRect(); return { t: b.textContent.trim().slice(0, 40), top: Math.round(r.top), bottom: Math.round(r.bottom), inView: r.top >= 0 && r.bottom <= vh, disabled: b.disabled || b.getAttribute('aria-disabled') === 'true' } })
  return { overlaps: overlaps.slice(0, 40), overlapCount: overlaps.length, clipped: clipped.slice(0, 12), clippedCount: clipped.length, primaries, scrollH: sc ? sc.scrollHeight : 0 }
}

const discover = async () => {
  const p = await browser.newPage(); await p.goto(pathToFileURL(file).href + '#index'); await p.waitForFunction(() => !!window.__mock)
  const r = await p.evaluate(() => { const n = (s) => String(s || '').replace(/^#?\/?/, ''); const o = []; for (const r of window.__mock.routes()) { const i = (r.index || []).map((x) => n(x.to)); o.push(...(i.length ? i : (r.path && !/[:*]/.test(r.path) ? [n(r.path)] : []))) } return [...new Set(o)] })
  await p.close(); return r
}
let routes = await discover()
if (FILTER) { const f = FILTER.split(','); routes = routes.filter((r) => f.some((x) => r === x || r.startsWith(x + '?') || r.startsWith(x + '/'))) }
const res = []
const one = async (route, size) => {
  const ctx = await browser.newContext({ viewport: { width: size, height: H[size] }, colorScheme: SCHEME, reducedMotion: 'reduce' })
  const page = await ctx.newPage()
  try {
    await page.goto(pathToFileURL(file).href + '#' + route); await page.waitForFunction(() => !!window.__mock)
    await page.evaluate((s) => window.__mock.set(s), { size: 'auto', toolbar: 'off', tall: false, time: TIME, round: 'ask', glass: 'live', session: false, update: false, pageState: 'normal', theme: SCHEME })
    await page.evaluate((r) => { location.hash = '#' + r }, route)
    await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(350)
    const fold = await page.evaluate(SCAN)
    const full = { overlaps: [], overlapCount: 0, clipped: [], clippedCount: 0, primaries: [], scrollH: 0 }
    const H2 = await page.evaluate(() => { const sc = document.querySelector('.app-scroll'); return sc ? sc.scrollHeight : 0 })
    for (let y = 0; y < Math.min(H2, 6000); y += Math.round(page.viewportSize().height * 0.6)) {
      await page.evaluate((y) => { const sc = document.querySelector('.app-scroll'); if (sc) sc.scrollTop = y }, y); await page.waitForTimeout(60)
      const s1 = await page.evaluate(SCAN)
      for (const o of s1.overlaps) if (!full.overlaps.some((p) => p.a === o.a && p.b === o.b)) full.overlaps.push(o)
      for (const c of s1.clipped) if (!full.clipped.some((p) => p.t === c.t)) full.clipped.push(c)
      full.primaries = s1.primaries.length > full.primaries.length ? s1.primaries : full.primaries
    }
    full.overlapCount = full.overlaps.length; full.clippedCount = full.clipped.length; full.scrollH = H2
    res.push({ route, size, primariesInView: fold.primaries, primariesPage: full.primaries.length, overlapCount: full.overlapCount, overlaps: full.overlaps, clippedCount: full.clippedCount, clipped: full.clipped, pageHeight: full.scrollH })
  } catch (e) { res.push({ route, size, error: String(e).split('\n')[0] }) }
  await ctx.close()
}
const jobs = []; for (const r of routes) for (const s of SIZES) jobs.push([r, s])
const C = 6; let k = 0
await Promise.all(Array.from({ length: C }, async () => { while (k < jobs.length) { const [r, s] = jobs[k++]; await one(r, s) } }))
await browser.close()
fs.mkdirSync(path.dirname(OUT), { recursive: true })
fs.writeFileSync(OUT, JSON.stringify(res, null, 1))
for (const x of res.filter((x) => x.overlapCount || x.error)) console.log('OVERLAP', x.size, x.route, x.overlapCount, JSON.stringify(x.overlaps.slice(0, 3)), x.error || '')
console.log('done', res.length)
