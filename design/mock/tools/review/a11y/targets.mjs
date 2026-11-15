// Per route: touch targets at 390 (every interactive box, with ::after enlargers; spacing to the nearest
// neighbour), text under 12px, truncated/clipped text at 390 and at 320 (WCAG 1.4.10 reflow), and the
// horizontal overflow at 320. Also: does text follow the root font size (200%)?
import fs from 'node:fs'; import path from 'node:path'
import { chromium, EXE, OUT, open, routes, pool } from './lib.mjs'
const browser = await chromium.launch({ executablePath: EXE })
let list = await routes(browser)
if (!list.find((e) => e.route === 'mission')) list.push({ route: 'mission', chrome: 'full' })
const MEASURE = () => {
  const sel = 'button, a[href], input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="switch"], [role="slider"], [role="radio"], [role="tab"], [role="checkbox"], [role="link"]'
  const els = [...document.querySelectorAll(sel)].filter((e) => !e.closest('.tool, [aria-hidden="true"], [inert]') && !e.disabled)
  const vis = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' }
  const boxes = []
  for (const e of els) {
    if (!vis(e)) continue
    if (e.matches('[role="radio"]') && e.closest('.face') == null && e.parentElement.closest('[role="radio"]')) continue
    let r = e.getBoundingClientRect(); let x0 = r.left, y0 = r.top, x1 = r.right, y1 = r.bottom
    const a = getComputedStyle(e, '::after')
    if (a.content !== 'none' && a.position === 'absolute') {
      const n = (v) => (v.endsWith('px') ? parseFloat(v) : 0)
      x0 = Math.min(x0, r.left + n(a.left)); x1 = Math.max(x1, r.right - n(a.right)); y0 = Math.min(y0, r.top + n(a.top)); y1 = Math.max(y1, r.bottom - n(a.bottom))
    }
    // inline link inside running text: exempt (2.5.5/2.5.8 inline exception)
    const inline = e.tagName === 'A' && getComputedStyle(e).display === 'inline' && e.parentElement && /\S/.test([...e.parentElement.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(''))
    const name = (e.getAttribute('aria-label') || e.textContent || e.getAttribute('placeholder') || '').replace(/\s+/g, ' ').trim().slice(0, 36)
    boxes.push({ name, tag: e.tagName.toLowerCase(), cls: String(e.className).split(' ').slice(0, 2).join('.'), w: Math.round(x1 - x0), h: Math.round(y1 - y0), x0, y0, x1, y1, inline })
  }
  const small = []
  for (const b of boxes) {
    if (b.inline || (b.w >= 44 && b.h >= 44)) continue
    // spacing: nearest other target edge distance
    let near = Infinity, nearName = ''
    for (const o of boxes) { if (o === b) continue; const dx = Math.max(0, o.x0 - b.x1, b.x0 - o.x1), dy = Math.max(0, o.y0 - b.y1, b.y0 - o.y1); const d = Math.hypot(dx, dy); if (d < near) { near = d; nearName = o.name } }
    // 2.5.8: a 24px circle centred on the target must not touch another target or its circle
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2
    let ok24 = b.w >= 24 && b.h >= 24
    if (!ok24) { ok24 = boxes.every((o) => { if (o === b) return true; const dx = Math.max(0, o.x0 - cx, cx - o.x1), dy = Math.max(0, o.y0 - cy, cy - o.y1); return Math.hypot(dx, dy) >= 12 }) }
    small.push({ name: b.name, tag: b.tag, cls: b.cls, w: b.w, h: b.h, gap: Math.round(near), nearName, ok24 })
  }
  // text under 12px (html and svg text)
  const tiny = []
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (w.nextNode()) {
    const t = w.currentNode, el = t.parentElement
    if (!t.textContent.trim() || !el || el.closest('.sr, .tool, [aria-hidden="true"] .sr')) continue
    if (!el.getClientRects().length) continue
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || +cs.opacity === 0) continue
    let fs = parseFloat(cs.fontSize)
    const svg = el.closest('svg')
    if (svg && el instanceof SVGElement) { const vb = svg.viewBox?.baseVal; const r = svg.getBoundingClientRect(); if (vb && vb.width) fs = fs * r.width / vb.width }
    if (fs < 11.95) tiny.push({ text: t.textContent.trim().slice(0, 30), size: +fs.toFixed(1), cls: String(el.className?.baseVal ?? el.className).slice(0, 30) })
  }
  // truncated / clipped text
  const trunc = []
  for (const el of document.querySelectorAll('.app *')) {
    if (el.closest('.sr, svg') || !el.firstChild) continue
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
    if (!hasText) continue
    const cs = getComputedStyle(el)
    if (cs.visibility === 'hidden' || !el.getClientRects().length) continue
    const clipsX = /(hidden|clip)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1
    const clamp = cs.webkitLineClamp !== 'none' && cs.webkitLineClamp && el.scrollHeight > el.clientHeight + 2
    const clipsY = /(hidden|clip)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 2 && !clamp
    if (clipsX || clamp || clipsY) {
      const full = el.textContent.replace(/\s+/g, ' ').trim()
      const host = el.closest('a, button, [aria-label]')
      const named = host && (host.getAttribute('aria-label') || '').includes(full.slice(0, 12))
      trunc.push({ text: full.slice(0, 40), how: clipsX ? (cs.textOverflow === 'ellipsis' ? 'ellipsis' : 'clipped-x') : clamp ? `line-clamp ${cs.webkitLineClamp}` : 'clipped-y', cls: String(el.className).slice(0, 30), fullInName: !!named })
    }
  }
  const d = document.documentElement, sc = document.querySelector('.app-scroll')
  return { small, tiny, trunc, overflowDoc: d.scrollWidth - d.clientWidth, overflowScroll: sc ? sc.scrollWidth - sc.clientWidth : 0, total: boxes.length }
}
const jobs = []
for (const e of list) for (const width of [390, 320]) jobs.push({ ...e, width })
const res = await pool(jobs, 5, async (j) => {
  const { ctx, page } = await open(browser, j.route, { width: j.width })
  try { return { route: j.route, width: j.width, ...(await page.evaluate(MEASURE)) } } catch (e) { return { route: j.route, width: j.width, error: String(e).slice(0, 160) } } finally { await ctx.close() }
})
// root font size 200%: does body text grow?
const { ctx, page } = await open(browser, 'home', { width: 390 })
const rootTest = await page.evaluate(() => {
  const el = document.querySelector('.app p, .app .meta, .app li') || document.querySelector('.app')
  const before = parseFloat(getComputedStyle(el).fontSize)
  document.documentElement.style.fontSize = '200%'
  const after = parseFloat(getComputedStyle(el).fontSize)
  return { sample: el.textContent.trim().slice(0, 30), before, after }
})
await page.screenshot({ path: path.join(OUT, 'root-font-200-home-390.png') })
await ctx.close()
await browser.close()
fs.writeFileSync(path.join(OUT, 'targets.json'), JSON.stringify({ rootTest, res }, null, 1))
console.log('root font 200%:', JSON.stringify(rootTest))
for (const r of res) console.log(`${r.route}@${r.width} total=${r.total} small=${r.small?.length} (fail24=${r.small?.filter((s) => !s.ok24).length}) tiny=${r.tiny?.length} trunc=${r.trunc?.length} ovDoc=${r.overflowDoc} ovScroll=${r.overflowScroll} ${r.error || ''}`)
