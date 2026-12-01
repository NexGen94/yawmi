// Route-aware smoke test of the built mock. Prints PASS / FAIL / SKIP lines and exits 1 on any FAIL.
// A check that does not apply to a route (no primary action, a bare or immersive page, no empty
// state) is a SKIP with the reason, never a FAIL, so a FAIL always means a real problem.
//
// Usage:
//   node design/mock/tools/mockcheck.mjs [--route home]                 one route + the shell checks
//   node design/mock/tools/mockcheck.mjs --all [--routes a,b] [--concurrency 4] [--json out.json]
//        [--file design/mock/dist/mock.html] [--tabs 150] [--verbose]
//
// --all runs every registered route and sub-state (window.__mock.routes() when the build has it,
// otherwise the <a href="#…"> entries of #index), prints one line per route, and runs the shell-level
// checks (toolbar toggles, round button, quick log) once on «home». --routes filters entries: «habits»
// matches habits, habits?…, habits/…; «=habits» matches only habits itself.
//
// Per route (390 unless noted, dark, reduced motion, toolbar off, size 'auto'):
//   · Tab reaches the tab bar and the round button      (chrome 'full', no dialog open on load)
//   · Tab reaches the primary action + visible focus ring (only if a .btn.primary is shown)
//   · at most one visible .btn.primary (390 and 1440; in the open dialog if any; not on gallery)
//   · Ctrl+K opens «اسأل»                                 (chrome 'full', not the ask page)
//   · reduced motion: no element keeps a transition/animation > 10ms, no running JS animation
//   · page states loading / error / offline at 1440      (chrome 'full'; empty: SKIP if the page has none)
//   · time of day changes the primary                    (home only)
//   · no page errors or console errors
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

const file = path.resolve(opt('file', path.join(here, '../dist/mock.html')))
const ALL = flag('all')
const ROUTE = opt('route', 'home')
const FILTER = opt('routes', null)
const JSON_OUT = opt('json', null)
const CONC = Math.max(1, Number(opt('concurrency', '4')))
const TABS = Number(opt('tabs', '150'))
const VERBOSE = flag('verbose')
const BASE = { size: 'auto', toolbar: 'off', tall: false, pageState: 'normal', time: 'day', round: 'plus', glass: 'live', theme: 'dark' }
const href = (r) => pathToFileURL(file).href + '#' + r
const baseOf = (r) => r.split('?')[0]

if (!fs.existsSync(file)) { console.error(`no such file: ${file}`); process.exit(2) }
const exe = process.env.PW_CHROME || 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe'
const browser = await chromium.launch({ executablePath: exe })
const t0 = Date.now()

/* ---------- route discovery: __mock.routes() or the #index page ---------- */
async function discover() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  await page.goto(href('index'), { waitUntil: 'load' })
  await page.waitForFunction(() => !!window.__mock)
  let data = await page.evaluate(() => {
    if (typeof window.__mock.routes !== 'function') return null
    const norm = (s) => String(s || '').replace(/^#?\/?/, '')
    const out = []
    for (const r of window.__mock.routes() || []) {
      const idx = (r.index || []).map((i) => norm(i.to)).filter(Boolean)
      const list = idx.length ? idx : (r.path && !/[:*]/.test(r.path) ? [norm(r.path)] : [])
      for (const to of list) out.push({ route: to, chrome: r.chrome || 'full', id: r.id })
    }
    return { source: '__mock.routes()', entries: out }
  })
  if (!data) {
    await page.waitForSelector('.idx-list a[href^="#"]', { timeout: 10000 })
    const list = await page.evaluate(() => [...document.querySelectorAll('.idx-list a[href^="#"]')].map((a) => a.getAttribute('href').slice(1)).filter(Boolean))
    data = { source: '#index anchors', entries: list.map((route) => ({ route, chrome: null })) }
  }
  await ctx.close()
  const seen = new Set()
  data.entries = data.entries.filter((e) => !seen.has(e.route) && seen.add(e.route))
  return data
}
const matches = (route, f) => f.startsWith('=') ? route === f.slice(1) : route === f || route.startsWith(f + '?') || route.startsWith(f + '/')

/* ---------- page helpers ---------- */
async function open(route, width, height, extra = {}, ctxOpt = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: 'dark', deviceScaleFactor: 1, reducedMotion: 'reduce', ...ctxOpt })
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  // a failed Google Fonts request (this network drops some: QUIC, reset) is not an app error: the app
  // renders with its fallback font stack. Only other errors count (Phase 6).
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.(googleapis|gstatic)\.com/.test(m.location()?.url || '') && !/fonts\.(googleapis|gstatic)\.com/.test(m.text())) errs.push('console: ' + m.text()) })
  // gate B: the controls are set on a neutral page FIRST and only then is the route opened, so a page
  // that sets a control from its query (home?time=…, settings?…&update=1) or starts a session at mount
  // (…/session?demo=…: the shell's session flag) keeps it. Before, loading the route first and setting
  // the base after wrote time 'day', update false and session false over them, silently.
  await page.goto(href('index'), { waitUntil: 'load' })
  await page.waitForFunction(() => !!window.__mock)
  await page.evaluate((s) => window.__mock.set(s), { ...BASE, ...extra })
  await page.evaluate((r) => { if (location.hash !== '#' + r) location.hash = '#' + r }, route)
  // the page may rewrite its own hash at once (`?demo=`, `?method=` are cleared), so wait only for the leave
  if (route !== 'index') await page.waitForFunction(() => location.hash !== '#index')
  await page.evaluate(() => document.fonts && document.fonts.ready)
  await page.waitForTimeout(300)
  return { ctx, page, errs }
}
const setMock = async (page, s, ms = 150) => { await page.evaluate((x) => window.__mock.set(x), s); await page.waitForTimeout(ms) }

// visible .btn.primary in scope: the open dialog when the route opens with one (focus is trapped
// there), otherwise the app minus overlays. enabled = can take keyboard focus
const PRIMARIES = () => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && !el.closest('[hidden], [aria-hidden="true"], [inert]') }
  const dialog = [...document.querySelectorAll('.app [role="dialog"], .app .ov-sheet')].find(vis) || null
  const all = dialog
    ? [...dialog.querySelectorAll('.btn.primary')].filter(vis)
    : [...document.querySelectorAll('.app .btn.primary')].filter(vis).filter((el) => !el.closest('.ov-sheet, [role="dialog"]'))
  return { dialog: !!dialog, count: all.length, enabled: all.filter((el) => !el.disabled).length, texts: all.map((el) => el.textContent.trim().slice(0, 24)) }
}

// records what keyboard focus lands on; for the primary action, the ring while focused
const FOCUS_SPY = () => {
  const s = (window.__seen = { tab: false, round: false, primary: false, outline: null, shadow: null, label: '' })
  document.addEventListener('focusin', (e) => {
    const a = e.target
    if (!(a instanceof Element)) return
    if (a.closest('.y-tabs .tab')) s.tab = true
    if (a.closest('.roundbtn')) s.round = true
    if (a.matches('.btn.primary') && !s.primary) {
      const cs = getComputedStyle(a)
      s.primary = true
      s.label = a.textContent.trim().slice(0, 24)
      s.outline = { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) || 0, color: cs.outlineColor }
      s.shadow = cs.boxShadow
      window.__primEl = a
    }
  }, true)
}
const RING = () => {
  const s = window.__seen, el = window.__primEl
  if (!s.primary || !el) return null
  const outlineOk = s.outline.style !== 'none' && s.outline.width >= 2
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur()
  const restShadow = getComputedStyle(el).boxShadow
  const shadowOk = s.shadow && s.shadow !== 'none' && s.shadow !== restShadow
  return { ok: outlineOk || shadowOk, desc: `outline ${s.outline.style} ${s.outline.width}px${shadowOk ? ', box-shadow ring' : ''}` }
}

// under reduced motion nothing may keep a transition or animation longer than 10ms
const MOTION = () => {
  const sec = (v) => Math.max(0, ...String(v).split(',').map((x) => (x.trim().endsWith('ms') ? parseFloat(x) / 1000 : parseFloat(x)) || 0))
  const name = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + [...el.classList].slice(0, 2).map((c) => '.' + c).join('')
  const off = []
  for (const el of document.querySelectorAll('body *')) {
    for (const pseudo of [null, '::before', '::after']) {
      const cs = getComputedStyle(el, pseudo)
      if (pseudo && (cs.content === 'none' || cs.content === 'normal')) continue
      const t = sec(cs.transitionDuration)
      const a = cs.animationName !== 'none' ? sec(cs.animationDuration) : 0
      if (t > 0.01 || a > 0.01) off.push(`${name(el)}${pseudo || ''} (${t > 0.01 ? 'transition ' + cs.transitionDuration : 'animation ' + cs.animationName + ' ' + cs.animationDuration})`)
    }
  }
  for (const an of document.getAnimations ? document.getAnimations() : []) {
    const d = Number(an.effect && an.effect.getTiming().duration) || 0
    if (an.playState === 'running' && d > 10) off.push(`${an.effect.target ? name(an.effect.target) : '?'} (running ${an.constructor.name} ${d}ms)`)
  }
  return off
}

/* ---------- per-route checks ---------- */
async function checkRoute(route, hintChrome) {
  const R = []
  const add = (name, status, extra = '') => R.push({ name, status, extra })
  const pf = (name, ok, extra = '') => add(name, ok ? 'PASS' : 'FAIL', extra)
  const { ctx, page, errs } = await open(route, 390, 844)
  try {
    const chrome = (await page.evaluate(() => document.querySelector('.app')?.dataset.chrome || null)) || hintChrome || 'full'
    const full = chrome === 'full'
    const isAsk = baseOf(route) === 'ask'

    /* keyboard reach at 390 */
    const prim = await page.evaluate(PRIMARIES)
    await page.evaluate(FOCUS_SPY)
    const shellReach = full && !prim.dialog
    const want = () => ({ tab: shellReach, round: shellReach, primary: prim.enabled > 0 })
    let seen = {}
    for (let i = 0; i < TABS; i++) {
      await page.keyboard.press('Tab')
      if (i % 10 === 9 || i === TABS - 1) {
        seen = await page.evaluate(() => window.__seen)
        const w = want()
        if ((!w.tab || seen.tab) && (!w.round || seen.round) && (!w.primary || seen.primary)) break
      }
    }
    if (shellReach) {
      pf('390: Tab reaches the tab bar', seen.tab)
      pf('390: Tab reaches the round button', seen.round)
    } else {
      const why = full ? 'a dialog is open on this route (focus is trapped in it)' : `chrome ${chrome}`
      add('390: Tab reaches the tab bar', 'SKIP', why)
      add('390: Tab reaches the round button', 'SKIP', why)
    }
    if (prim.count === 0) {
      add('390: Tab reaches the primary action', 'SKIP', 'no primary on this route')
      add('390: focus ring on the primary action', 'SKIP', 'no primary on this route')
    } else if (prim.enabled === 0) {
      add('390: Tab reaches the primary action', 'SKIP', 'primary is disabled')
      add('390: focus ring on the primary action', 'SKIP', 'primary is disabled')
    } else {
      pf('390: Tab reaches the primary action', seen.primary, seen.primary ? seen.label : `not reached in ${TABS} Tabs (${prim.texts.join(' | ')})`)
      const ring = await page.evaluate(RING)
      if (ring) pf('390: focus ring on the primary action', ring.ok, ring.desc)
      else add('390: focus ring on the primary action', 'SKIP', 'primary not reached')
    }
    const gallery = baseOf(route) === 'gallery'
    const onePrimary = (label, p) => gallery ? add(label, 'SKIP', 'component gallery shows every button variant')
      : pf(label, p.count <= 1, p.count > 1 ? `${p.count}: ${p.texts.join(' | ')}` : '')
    onePrimary('390: at most one primary button', prim)

    /* Ctrl+K opens «اسأل» on every full page except the ask page itself */
    if (full && !isAsk) {
      await page.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur())
      await page.keyboard.press('Control+KeyK'); await page.waitForTimeout(250)
      pf('390: Ctrl+K opens «اسأل»', await page.evaluate(() => !!document.querySelector('.ov-sheet.full')))
      await page.keyboard.press('Escape'); await page.waitForTimeout(200)
    } else add('390: Ctrl+K opens «اسأل»', 'SKIP', isAsk ? 'ask page hides the layer' : `chrome ${chrome}`)

    /* reduced motion */
    const motion = await page.evaluate(MOTION)
    pf('reduced motion: no transition/animation > 10ms', motion.length === 0, motion.length ? `${motion.length}: ${motion.slice(0, 5).join(', ')}` : '')

    /* page states and one primary at 1440 */
    await page.setViewportSize({ width: 1440, height: 900 }); await page.waitForTimeout(250)
    const p1440 = await page.evaluate(PRIMARIES)
    onePrimary('1440: at most one primary button', p1440)
    const PROBE = {
      loading: () => !!document.querySelector('[aria-busy="true"] .skel'),
      error: () => !!document.querySelector('.banner.err'),
      offline: () => !!document.querySelector('.banner.off') && /بلا اتصال/.test(document.querySelector('.y-conn')?.textContent || ''),
      empty: () => !!document.querySelector('.state-msg'),
    }
    // pages without data of their own: the component gallery, and the shell's «الصفحة غير موجودة»
    // (registered at #not-found, and drawn for any unknown hash): their states are the shell's
    const noData = gallery || (await page.evaluate(() => !!document.querySelector('.dy-nf')))
    for (const st of ['loading', 'error', 'offline', 'empty']) {
      if (!full) { add(`page state ${st}`, 'SKIP', `chrome ${chrome}`); continue }
      if (noData) { add(`page state ${st}`, 'SKIP', gallery ? 'component gallery, not an app page' : 'not-found page has no data'); continue }
      await setMock(page, { pageState: st })
      const ok = await page.evaluate(PROBE[st])
      if (st === 'empty' && !ok) add('page state empty', 'SKIP', 'no empty state on this route')
      else pf(`page state ${st}`, ok)
    }
    await setMock(page, { pageState: 'normal' })

    /* time of day: home only */
    if (route === 'home') {
      const primary = () => page.evaluate(() => document.querySelector('.app .btn.primary')?.textContent.trim())
      const t = {}
      for (const time of ['morning', 'day', 'evening']) { await setMock(page, { time }); t[time] = await primary() }
      await setMock(page, { time: 'day' })
      pf('time of day changes the primary button', t.morning && t.day && t.evening && t.morning !== t.day && t.day !== t.evening && t.morning !== t.evening, `${t.morning} | ${t.day} | ${t.evening}`)
    }

    pf('no page or console errors', errs.length === 0, errs.slice(0, 3).join(' | '))
    return { route, chrome, results: R }
  } catch (e) {
    add('route check ran', 'FAIL', String(e).split('\n')[0])
    return { route, chrome: hintChrome, results: R }
  } finally { await ctx.close() }
}

/* ---------- shell-level checks, run once ---------- */
async function checkShell(togglesRoute, roundRoute) {
  const R = []
  const pf = (name, ok, extra = '') => R.push({ name, status: ok ? 'PASS' : 'FAIL', extra })
  {
    const { ctx, page, errs } = await open(togglesRoute, 1440, 900)
    const q = (fn) => page.evaluate(fn)
    await setMock(page, { theme: 'light' }, 100)
    pf('theme light → data-theme=light and light background', await q(() => document.documentElement.dataset.theme === 'light' && getComputedStyle(document.body).backgroundColor === 'rgb(244, 245, 240)')) // W8: Sunny Beach --bg (was the night-crystal #EDF0F5)
    await setMock(page, { theme: 'dark' }, 100)
    pf('theme dark → dark background', await q(() => getComputedStyle(document.body).backgroundColor === 'rgb(21, 40, 48)')) // W8: Sunny Beach --bg (was #0A1020)
    await setMock(page, { theme: 'auto' }, 100)
    pf('theme auto → no data-theme', await q(() => !document.documentElement.hasAttribute('data-theme')))
    await setMock(page, { theme: 'dark', glass: 'solid' }, 100)
    pf('glass solid → no backdrop-filter on the side panel', await q(() => getComputedStyle(document.querySelector('.y-side')).backdropFilter === 'none'))
    await setMock(page, { glass: 'live' }, 100)
    // W8: the approved Sunny Beach look is solid in both modes (src/sunny.css), so «live» has no blur either
    pf('glass live → still solid under Sunny Beach (no backdrop-filter)', await q(() => getComputedStyle(document.querySelector('.y-side')).backdropFilter === 'none'))
    await setMock(page, { size: 390 }, 200)
    pf('size 390 → phone layout in a frame', await q(() => document.querySelector('.app').dataset.layout === 'phone' && !!document.querySelector('.frame-box')))
    await setMock(page, { size: 768 }, 200)
    pf('size 768 → tablet layout with the rail', await q(() => document.querySelector('.app').dataset.layout === 'tablet' && !!document.querySelector('.y-rail')))
    await setMock(page, { size: 1440 }, 200)
    pf('size 1440 → desk layout with the side panel', await q(() => document.querySelector('.app').dataset.layout === 'desk' && !!document.querySelector('.y-side')))
    await setMock(page, { size: 'auto' }, 200)
    pf('toggles: no page or console errors', errs.length === 0, errs.slice(0, 3).join(' | '))
    await ctx.close()
  }
  {
    const { ctx, page, errs } = await open(roundRoute, 390, 844)
    // (2026-11-16) «+» is the default: the round button logs, «اسأل» is in the header capsule and on Ctrl+K
    pf('round «+» (default) opens the quick-log sheet', await (async () => { await page.click('.roundbtn'); await page.waitForTimeout(250); return page.evaluate(() => !!document.querySelector('.ov-sheet:not(.full)') && /تسجيل سريع/.test(document.querySelector('.ov-sheet').textContent)) })())
    await page.keyboard.press('Escape'); await page.waitForTimeout(200)
    pf('Escape closes it', await page.evaluate(() => !document.querySelector('.ov-sheet')))
    await page.click('.conn-ask'); await page.waitForTimeout(250)
    pf('header «اسأل» opens the ask sheet', await page.evaluate(() => !!document.querySelector('.ov-sheet.full')))
    await page.keyboard.press('Escape'); await page.waitForTimeout(200)
    await page.keyboard.press('Control+k'); await page.waitForTimeout(250)
    pf('Ctrl+K opens the ask sheet', await page.evaluate(() => !!document.querySelector('.ov-sheet.full')))
    await page.keyboard.press('Escape'); await page.waitForTimeout(200)
    await setMock(page, { round: 'ask' })
    await page.click('.roundbtn'); await page.waitForTimeout(250)
    pf('round «اسأل» (toolbar switch) opens the ask sheet', await page.evaluate(() => !!document.querySelector('.ov-sheet.full')))
    await page.keyboard.press('Escape'); await page.waitForTimeout(200)
    await setMock(page, { round: 'plus' })
    pf('round button: no page or console errors', errs.length === 0, errs.slice(0, 3).join(' | '))
    await ctx.close()
  }
  return { route: `shell (${togglesRoute === roundRoute ? togglesRoute : togglesRoute + ' / ' + roundRoute})`, chrome: 'full', results: R }
}

/* ---------- run ---------- */
async function pool(items, n, fn) {
  const out = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i) }
  }))
  return out
}

const reports = []
let source = 'single route'
if (ALL) {
  const d = await discover()
  source = d.source
  let entries = d.entries
  if (FILTER) { const fs_ = FILTER.split(',').map((s) => s.trim()).filter(Boolean); entries = entries.filter((e) => fs_.some((f) => matches(e.route, f))) }
  console.log(`${entries.length} routes from ${d.source}, concurrency ${CONC}`)
  let done = 0
  reports.push(...await pool(entries, CONC, async (e) => {
    const r = await checkRoute(e.route, e.chrome)
    done++
    if (done % 10 === 0) process.stderr.write(`  … ${done}/${entries.length}\n`)
    return r
  }))
  reports.push(await checkShell('home', 'home'))
} else {
  const r = await checkRoute(ROUTE, null)
  reports.push(r)
  const usable = r.chrome === 'full' && baseOf(ROUTE) !== 'ask'
  reports.push(await checkShell(r.chrome === 'full' ? ROUTE : 'home', usable ? ROUTE : 'home'))
}
await browser.close()

const count = (rep, s) => rep.results.filter((x) => x.status === s).length
let failed = 0
for (const rep of reports) failed += count(rep, 'FAIL')
const line = (x) => `${x.status.padEnd(4)}  ${x.name}${x.extra ? '  · ' + x.extra : ''}`
if (ALL && !VERBOSE) {
  const w = Math.min(44, Math.max(...reports.map((r) => r.route.length)))
  for (const rep of reports) {
    const fails = rep.results.filter((x) => x.status === 'FAIL')
    console.log(`${fails.length ? 'FAIL' : 'ok  '}  ${rep.route.padEnd(w)}  ${String(rep.chrome || '?').padEnd(9)} pass ${String(count(rep, 'PASS')).padStart(2)}  skip ${String(count(rep, 'SKIP')).padStart(2)}${fails.length ? '  ✗ ' + fails.map((f) => f.name + (f.extra ? ` (${f.extra.slice(0, 140)})` : '')).join('; ') : ''}`)
  }
} else {
  for (const rep of reports) {
    console.log(`\n== ${rep.route}  [chrome ${rep.chrome}]`)
    for (const x of rep.results) console.log(line(x))
  }
}
const secs = ((Date.now() - t0) / 1000).toFixed(0)
if (JSON_OUT) {
  fs.mkdirSync(path.dirname(path.resolve(JSON_OUT)), { recursive: true })
  fs.writeFileSync(JSON_OUT, JSON.stringify({ file, generatedAt: new Date().toISOString(), source, seconds: +secs, totals: { routes: reports.length, failedRoutes: reports.filter((r) => count(r, 'FAIL')).length, failedChecks: failed }, reports }, null, 1))
}
console.log(failed ? `\n${failed} failed (${reports.filter((r) => count(r, 'FAIL')).length} of ${reports.length} groups) in ${secs}s` : `\nall passed (${reports.length} groups) in ${secs}s`)
process.exit(failed ? 1 : 0)
