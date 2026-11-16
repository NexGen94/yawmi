// Sweep every registered route and sub-state of the built mock across sizes, schemes and page states:
// a screenshot per combination plus the mockshot checks (horizontal overflow of the document and of
// .app-scroll, rendered text contrast, text under 12px, page and console errors).
//
// Usage:
//   node design/mock/tools/mocksweep.mjs [--file design/mock/dist/mock.html] [--out design/mock/shots/sweep]
//        [--routes home,habits,focus] [--sizes 390,768,1440] [--schemes dark,light]
//        [--states empty,loading,error,offline] [--state-sizes 390,768,1440] [--state-schemes dark,light]
//        [--concurrency 4] [--wait 400] [--full] [--motion]
//
// Combinations: every route × --sizes × --schemes at pageState normal, plus every route × --states ×
// --state-sizes × --state-schemes. Routes come from window.__mock.routes() when the build has it,
// otherwise from the <a href="#…"> entries of #index. --routes filters them: «habits» matches habits,
// habits?… and habits/…; «=habits» matches only habits itself.
// A combination FAILS on any overflow > 0, contrast failure, text under 12px, or error.
// --full also takes a tall full-page shot and checks its contrast (like mockshot --full).
// Writes <out>/<route>-<size>-<scheme>-<state>.png and <out>/summary.json; exits 1 if any combo fails.
import { createRequire } from 'node:module'
import { pathToFileURL, fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium } = require('playwright-core')

const here = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d }
const flag = (k) => args.includes(`--${k}`)
const list = (k, d) => opt(k, d).split(',').map((s) => s.trim()).filter(Boolean)

const file = path.resolve(opt('file', path.join(here, '../dist/mock.html')))
const out = path.resolve(opt('out', path.join(here, '../shots/sweep')))
const FILTER = opt('routes', null)
const SIZES = list('sizes', '390,768,1440').map(Number)
const SCHEMES = list('schemes', 'dark,light')
const STATES = list('states', 'empty,loading,error,offline')
const STATE_SIZES = list('state-sizes', '390,768,1440').map(Number) // 768 and light added in Phase 6 (06-review م-17)
const STATE_SCHEMES = list('state-schemes', 'dark,light')
const CONC = Math.max(1, Number(opt('concurrency', '4')))
const WAIT = Number(opt('wait', '400'))
const FULL = flag('full')
const HEIGHT = { 390: 844, 768: 1024, 1440: 900 }
const BASE = { size: 'auto', toolbar: 'off', tall: false, time: 'day', round: 'plus', glass: 'live', session: false, update: false }
const href = (r) => pathToFileURL(file).href + '#' + r
const safe = (r) => r.replace(/[/?=&]/g, '_')

if (!fs.existsSync(file)) { console.error(`no such file: ${file}`); process.exit(2) }
fs.mkdirSync(out, { recursive: true })
const exe = process.env.PW_CHROME || 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe'
const browser = await chromium.launch({ executablePath: exe })
const t0 = Date.now()

// verbatim from mockshot.mjs
const CONTRAST = () => {
  const parse = (c) => { const m = (c.match(/[\d.]+/g) || [0, 0, 0, 0]).map(Number); return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 } }
  const lum = ({ r, g, b }) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0)
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 })
  // composite every translucent background up the tree onto the first opaque one
  const bgOf = (el) => {
    const stack = []
    for (let e = el; e; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor)
      if (c.a > 0) stack.push(c)
      if (c.a >= 0.999) break
    }
    let base = { r: 10, g: 16, b: 32, a: 1 }
    if (stack.length && stack[stack.length - 1].a >= 0.999) base = stack.pop()
    for (let i = stack.length - 1; i >= 0; i--) base = over(stack[i], base)
    return base
  }
  const fails = []
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (w.nextNode()) {
    const t = w.currentNode
    if (!t.textContent.trim()) continue
    const el = t.parentElement
    if (!el || el.closest('[aria-hidden="true"] .sr, .sr')) continue
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    if (cs.visibility === 'hidden' || cs.display === 'none' || !el.getClientRects().length || r.width < 2 || +cs.opacity === 0) continue
    if (r.bottom < 0 || r.top > innerHeight * 3) continue
    if (el.closest('button:disabled, [aria-disabled="true"]')) continue
    const fg = parse(cs.color)
    const bg = bgOf(el)
    const fgc = fg.a < 1 ? over(fg, bg) : fg
    const L1 = lum(fgc), L2 = lum(bg)
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05)
    const size = parseFloat(cs.fontSize)
    const large = size >= 24 || (size >= 18.66 && +cs.fontWeight >= 700)
    if (ratio < (large ? 3 : 4.5)) fails.push({ text: t.textContent.trim().slice(0, 40), ratio: +ratio.toFixed(2), size, fg: cs.color, bg: `rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)})` })
  }
  const small = []
  const w2 = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (w2.nextNode()) {
    const el = w2.currentNode.parentElement
    if (!w2.currentNode.textContent.trim() || !el || el.closest('.sr')) continue
    const fs = parseFloat(getComputedStyle(el).fontSize)
    if (fs < 12 && el.getClientRects().length) small.push({ text: w2.currentNode.textContent.trim().slice(0, 30), size: fs })
  }
  return { fails, small }
}

/* ---------- route discovery: __mock.routes() or the #index page ---------- */
async function discover() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  await page.goto(href('index'), { waitUntil: 'load' })
  await page.waitForFunction(() => !!window.__mock)
  let data = await page.evaluate(() => {
    if (typeof window.__mock.routes !== 'function') return null
    const norm = (s) => String(s || '').replace(/^#?\/?/, '')
    const res = []
    for (const r of window.__mock.routes() || []) {
      const idx = (r.index || []).map((i) => norm(i.to)).filter(Boolean)
      const l = idx.length ? idx : (r.path && !/[:*]/.test(r.path) ? [norm(r.path)] : [])
      for (const to of l) res.push(to)
    }
    return { source: '__mock.routes()', routes: res }
  })
  if (!data) {
    await page.waitForSelector('.idx-list a[href^="#"]', { timeout: 10000 })
    data = { source: '#index anchors', routes: await page.evaluate(() => [...document.querySelectorAll('.idx-list a[href^="#"]')].map((a) => a.getAttribute('href').slice(1)).filter(Boolean)) }
  }
  await ctx.close()
  data.routes = [...new Set(data.routes)]
  return data
}
const matches = (route, f) => f.startsWith('=') ? route === f.slice(1) : route === f || route.startsWith(f + '?') || route.startsWith(f + '/')

/* ---------- one combination ---------- */
async function shoot({ route, size, scheme, state }) {
  const ctx = await browser.newContext({ viewport: { width: size, height: HEIGHT[size] ?? 900 }, colorScheme: scheme, deviceScaleFactor: 1, reducedMotion: flag('motion') ? 'no-preference' : 'reduce' })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  // a failed Google Fonts request (this network drops some: QUIC, reset) is not an app error: the app
  // renders with its fallback font stack. Only other errors count (Phase 6).
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.(googleapis|gstatic)\.com/.test(m.location()?.url || '') && !/fonts\.(googleapis|gstatic)\.com/.test(m.text())) errors.push('console: ' + m.text()) })
  const png = path.join(out, `${safe(route)}-${size}-${scheme}-${state}.png`)
  const rec = { route, size, scheme, state, png: path.relative(out, png), horizontalOverflowPx: 0, scrollOverflowPx: 0, contrastFailures: 0, contrastSample: [], textUnder12: [], errors }
  try {
    // gate B: the controls are set on a neutral page FIRST and only then is the route opened, so a page
    // that sets a control from its query (home?time=…, settings?…&update=1) or starts a session at mount
    // (…/session?demo=…: the shell's session flag) keeps it. Before, loading the route first and setting
    // the base after wrote time 'day', update false and session false over them, silently.
    // a running-session demo is a moment in time (breath/session?demo=sigh opens inside the 1-second short
    // inhale): the page's clock (Date.now) is fixed once the page has mounted, so the shot shows that moment.
    // setFixedTime, not pauseAt: pauseAt refused at random («Cannot fast-forward to the past»), 12 of 3390
    const frozen = /\/session\?demo=/.test(route)
    await page.goto(href('index'), { waitUntil: 'load' })
    await page.waitForFunction(() => !!window.__mock)
    await page.evaluate((s) => window.__mock.set(s), { ...BASE, pageState: state, theme: scheme })
    await page.evaluate((r) => { location.hash = '#' + r }, route)
    // the page may rewrite its own hash at once (`?demo=`, `?method=` are cleared), so wait only for the leave
    if (route !== 'index') await page.waitForFunction(() => location.hash !== '#index')
    if (frozen) { await page.waitForTimeout(150); await page.clock.setFixedTime(await page.evaluate(() => Date.now())) }
    await page.evaluate(() => document.fonts && document.fonts.ready)
    await page.waitForTimeout(WAIT)
    const m = await page.evaluate(() => {
      const d = document.documentElement
      const sc = document.querySelector('.app-scroll')
      return { doc: d.scrollWidth - d.clientWidth, scroll: sc ? sc.scrollWidth - sc.clientWidth : 0 }
    })
    await page.screenshot({ path: png })
    const c = await page.evaluate(CONTRAST)
    Object.assign(rec, { horizontalOverflowPx: m.doc, scrollOverflowPx: m.scroll, contrastFailures: c.fails.length, contrastSample: c.fails.slice(0, 8), textUnder12: c.small.slice(0, 5), textUnder12Count: c.small.length })
    if (FULL) {
      await page.evaluate(() => window.__mock.set({ tall: true }))
      await page.waitForTimeout(250)
      const fp = png.replace(/\.png$/, '-full.png')
      await page.screenshot({ path: fp, fullPage: true })
      const c2 = await page.evaluate(CONTRAST)
      Object.assign(rec, { full: path.relative(out, fp), contrastFailuresFull: c2.fails.length, contrastSampleFull: c2.fails.slice(0, 8) })
    }
  } catch (e) {
    errors.push('sweep: ' + String(e).split('\n')[0])
  } finally { await ctx.close() }
  rec.ok = rec.horizontalOverflowPx <= 0 && rec.scrollOverflowPx <= 0 && rec.contrastFailures === 0 && !(rec.contrastFailuresFull > 0) && rec.textUnder12.length === 0 && errors.length === 0
  return rec
}

/* ---------- run ---------- */
const d = await discover()
let routes = d.routes
if (FILTER) { const fl = FILTER.split(',').map((s) => s.trim()).filter(Boolean); routes = routes.filter((r) => fl.some((f) => matches(r, f))) }
const combos = []
for (const route of routes) {
  for (const size of SIZES) for (const scheme of SCHEMES) combos.push({ route, size, scheme, state: 'normal' })
  for (const state of STATES) for (const size of STATE_SIZES) for (const scheme of STATE_SCHEMES) combos.push({ route, size, scheme, state })
}
console.log(`${routes.length} routes from ${d.source} → ${combos.length} combinations, concurrency ${CONC}`)
const results = new Array(combos.length)
let next = 0, done = 0
await Promise.all(Array.from({ length: Math.min(CONC, combos.length) }, async () => {
  while (next < combos.length) {
    const i = next++
    results[i] = await shoot(combos[i])
    if (++done % 50 === 0) process.stderr.write(`  … ${done}/${combos.length}  ${((Date.now() - t0) / 1000).toFixed(0)}s\n`)
  }
}))
await browser.close()

const reasons = (r) => {
  const w = []
  if (r.horizontalOverflowPx > 0) w.push(`doc overflow ${r.horizontalOverflowPx}px`)
  if (r.scrollOverflowPx > 0) w.push(`scroll overflow ${r.scrollOverflowPx}px`)
  if (r.contrastFailures) w.push(`contrast ×${r.contrastFailures} (“${r.contrastSample[0].text}” ${r.contrastSample[0].ratio})`)
  if (r.contrastFailuresFull > 0) w.push(`full contrast ×${r.contrastFailuresFull} (“${r.contrastSampleFull[0].text}” ${r.contrastSampleFull[0].ratio})`)
  if (r.textUnder12.length) w.push(`text<12px ×${r.textUnder12Count} (“${r.textUnder12[0].text}” ${r.textUnder12[0].size}px)`)
  if (r.errors.length) w.push(`errors ×${r.errors.length}: ${r.errors[0].slice(0, 120)}`)
  return w.join('; ')
}
const failed = results.filter((r) => !r.ok)
if (failed.length) {
  console.log('\nFailing combinations:')
  const w = Math.min(40, Math.max(...failed.map((r) => r.route.length)))
  for (const r of failed) console.log(`FAIL  ${r.route.padEnd(w)}  ${String(r.size).padStart(4)} ${r.scheme.padEnd(5)} ${r.state.padEnd(7)}  ${reasons(r)}`)
}
console.log('\nPer route (combos / fails):')
const w = Math.min(40, Math.max(...routes.map((r) => r.length)))
for (const route of routes) {
  const rs = results.filter((r) => r.route === route)
  const f = rs.filter((r) => !r.ok).length
  console.log(`${f ? 'FAIL' : 'ok  '}  ${route.padEnd(w)}  ${String(rs.length).padStart(3)} / ${f}`)
}
const secs = ((Date.now() - t0) / 1000).toFixed(0)
const summary = { file, generatedAt: new Date().toISOString(), source: d.source, seconds: +secs, totals: { routes: routes.length, combos: results.length, failed: failed.length }, results }
fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify(summary, null, 1))
console.log(`\n${routes.length} routes, ${results.length} combos, ${failed.length} failed in ${secs}s → ${path.join(out, 'summary.json')}`)
process.exit(failed.length ? 1 : 0)
