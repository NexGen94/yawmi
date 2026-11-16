// Final review wave (fixer): a copy of review/final with its own output (shots/review-final-wave) and build (dist-fix).
import { createRequire } from 'node:module'
import { pathToFileURL, fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
export const { chromium } = require('playwright-core')
export const here = path.dirname(fileURLToPath(import.meta.url))
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d }
export const FILE = path.resolve(arg('--file', path.join(here, '../../../dist-fix/mock.html')))
export const OUT = path.resolve(here, '../../../shots/review-final-wave')
fs.mkdirSync(OUT, { recursive: true })
export const EXE = 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe'
export const axeSrc = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')
export const href = (r) => pathToFileURL(FILE).href + '#' + r
export const HEIGHT = { 320: 700, 390: 844, 768: 1024, 1440: 900 }
export const BASE = { size: 'auto', toolbar: 'off', tall: false, pageState: 'normal', time: 'day', round: 'ask', glass: 'live', session: false, update: false }
export async function launch() { return chromium.launch({ executablePath: EXE }) }
export async function open(browser, route, { width = 390, scheme = 'dark', mock = {}, reduced = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: HEIGHT[width] ?? 900 }, colorScheme: scheme, deviceScaleFactor: 1, reducedMotion: reduced ? 'reduce' : 'no-preference' })
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()) })
  await page.goto(href(route), { waitUntil: 'load' })
  await page.waitForFunction(() => !!window.__mock)
  await page.evaluate((s) => window.__mock.set(s), { ...BASE, theme: scheme, ...mock })
  await page.evaluate((r) => { if (location.hash !== '#' + r) location.hash = '#' + r }, route)
  await page.evaluate(() => document.fonts && document.fonts.ready)
  await page.waitForTimeout(450)
  return { ctx, page, errs }
}
export const go = async (page, r) => { await page.evaluate((r) => { location.hash = '#' + r }, r); await page.waitForTimeout(450) }
export const text = async (page, sel = 'main') => (await page.locator(sel).first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim()
export const toasts = async (page) => (await page.locator('.toast').allInnerTexts().catch(() => [])).map((t) => t.replace(/\s+/g, ' ').trim())
export async function routes(browser) {
  const ctx = await browser.newContext(); const page = await ctx.newPage()
  await page.goto(href('index')); await page.waitForFunction(() => !!window.__mock)
  const list = await page.evaluate(() => {
    const out = []
    for (const r of window.__mock.routes()) {
      const idx = (r.index || []).map((i) => String(i.to).replace(/^#?\/?/, ''))
      const l = idx.length ? idx : (!/[:*]/.test(r.path) ? [r.path] : [])
      for (const to of l) out.push({ route: to, chrome: r.chrome || 'full', id: r.id })
    }
    return out
  })
  await ctx.close()
  const seen = new Set(); return list.filter((e) => !seen.has(e.route) && seen.add(e.route))
}
export const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice']
export async function runAxe(page) {
  await page.addScriptTag({ content: axeSrc })
  return page.evaluate(async ({ TAGS }) => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: TAGS }, resultTypes: ['violations'] })
    const inApp = (n) => { let el = null; try { el = document.querySelector(n.target[n.target.length - 1]) } catch {} ; return !el || !el.closest('.tool, .tool-handle') }
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.filter(inApp).map((n) => ({ target: n.target.join(' '), html: n.html.slice(0, 160), summary: (n.failureSummary || '').slice(0, 220) })) })).filter((v) => v.nodes.length)
  }, { TAGS })
}
export async function pool(items, n, fn) {
  const out = new Array(items.length); let next = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i) } }))
  return out
}
export function save(name, data) { fs.writeFileSync(path.join(OUT, name), JSON.stringify(data, null, 1)) }
