// Drive the built mock (design/mock/dist/mock.html) with Playwright: route, size, scheme and the
// mock controls, then screenshot, measure horizontal overflow, and check rendered text contrast.
//
// Usage (from the repo root or anywhere):
//   node design/mock/tools/mockshot.mjs --route home --out design/mock/shots/home
//        [--sizes 390,768,1440] [--schemes dark,light] [--state normal] [--time day]
//        [--round plus] [--glass live] [--session] [--update] [--full] [--motion] [--no-contrast]
//        [--click "<css selector>"] [--wait 600] [--file design/mock/dist/mock.html]
//
// Writes <out>-<size>-<scheme>.png (and <out>-<size>-<scheme>-full.png with --full) and prints JSON:
// [{ file, width, scheme, horizontalOverflowPx, scrollOverflowPx, contrastFailures, contrastSample }]
// The mock toolbar is hidden, size is 'auto' (the viewport IS the device width), reduced motion is on
// unless --motion (so numbers are final and the orb is still).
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
const route = opt('route', 'home')
const out = opt('out', path.join(here, '../shots', route.replace(/[/?=&]/g, '_')))
const sizes = opt('sizes', '390,768,1440').split(',').map(Number)
const schemes = opt('schemes', 'dark,light').split(',')
const HEIGHT = { 390: 844, 768: 1024, 1440: 900 }
const state = {
  size: 'auto', toolbar: 'off', tall: false,
  pageState: opt('state', 'normal'), time: opt('time', 'day'), round: opt('round', 'plus'), glass: opt('glass', 'live'),
  session: flag('session'), update: flag('update'),
}
const clickSel = opt('click', null)
const wait = Number(opt('wait', '500'))
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true })

const exe = process.env.PW_CHROME || 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe'
const browser = await chromium.launch({ executablePath: exe })
const results = []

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

for (const width of sizes) {
  for (const scheme of schemes) {
    const ctx = await browser.newContext({ viewport: { width, height: HEIGHT[width] ?? 900 }, colorScheme: scheme, deviceScaleFactor: 1, reducedMotion: flag('motion') ? 'no-preference' : 'reduce' })
    const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    // gate B: the controls are set on a neutral page FIRST and only then is the route opened, so a page
    // that sets a control from its query (home?time=…, settings?…&update=1) or starts a session at mount
    // (…/session?demo=…: the shell's session flag) keeps it. Before, loading the route first and setting
    // the base after wrote time 'day', update false and session false over them, silently.
    await page.goto(pathToFileURL(file).href + '#index', { waitUntil: 'networkidle' })
    await page.waitForFunction(() => !!window.__mock)
    await page.evaluate((s) => window.__mock.set(s), { ...state, theme: scheme })
    await page.evaluate((r) => { location.hash = '#' + r }, route)
    // the page may rewrite its own hash at once (`?demo=`, `?method=` are cleared), so wait only for the leave
    if (route !== 'index') await page.waitForFunction(() => location.hash !== '#index')
    await page.evaluate(() => document.fonts && document.fonts.ready)
    if (clickSel) { await page.click(clickSel); }
    await page.waitForTimeout(wait)
    const m = await page.evaluate(() => {
      const d = document.documentElement
      const sc = document.querySelector('.app-scroll')
      return { doc: d.scrollWidth - d.clientWidth, scroll: sc ? sc.scrollWidth - sc.clientWidth : 0, height: sc ? sc.scrollHeight : d.scrollHeight }
    })
    const p = `${out}-${width}-${scheme}.png`
    await page.screenshot({ path: p })
    const c = flag('no-contrast') ? { fails: [], small: [] } : await page.evaluate(CONTRAST)
    const rec = { file: p, width, scheme, route, horizontalOverflowPx: m.doc, scrollOverflowPx: m.scroll, contentHeightPx: m.height, contrastFailures: c.fails.length, contrastSample: c.fails.slice(0, 8), textUnder12: c.small.slice(0, 5), errors }
    if (flag('full')) {
      await page.evaluate(() => window.__mock.set({ tall: true }))
      await page.waitForTimeout(250)
      const fp = `${out}-${width}-${scheme}-full.png`
      await page.screenshot({ path: fp, fullPage: true })
      rec.full = fp
      if (!flag('no-contrast')) { const c2 = await page.evaluate(CONTRAST); rec.contrastFailuresFull = c2.fails.length; rec.contrastSampleFull = c2.fails.slice(0, 8) }
    }
    results.push(rec)
    await ctx.close()
  }
}
await browser.close()
console.log(JSON.stringify(results, null, 1))
