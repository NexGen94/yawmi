import { createRequire } from 'node:module'
import { pathToFileURL, fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
export const { chromium } = require('playwright-core')
export const here = path.dirname(fileURLToPath(import.meta.url))
export const FILE = path.resolve(here, '../../../dist/mock.html')
export const OUT = path.resolve(here, '../../../shots/review-a11y')
fs.mkdirSync(OUT, { recursive: true })
export const EXE = 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe'
export const axeSrc = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')
export const href = (r) => pathToFileURL(FILE).href + '#' + r
export const HEIGHT = { 320: 700, 390: 844, 768: 1024, 1440: 900 }
export const BASE = { size: 'auto', toolbar: 'off', tall: false, pageState: 'normal', time: 'day', round: 'ask', glass: 'live' }
export async function open(browser, route, { width = 390, scheme = 'dark', mock = {}, reduced = true, ctxOpt = {} } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: HEIGHT[width] ?? 900 }, colorScheme: scheme, deviceScaleFactor: 1, reducedMotion: reduced ? 'reduce' : 'no-preference', ...ctxOpt })
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(href(route), { waitUntil: 'load' })
  await page.waitForFunction(() => !!window.__mock)
  await page.evaluate((s) => window.__mock.set(s), { ...BASE, theme: scheme, ...mock })
  await page.evaluate((r) => { if (location.hash !== '#' + r) location.hash = '#' + r }, route)
  await page.evaluate(() => document.fonts && document.fonts.ready)
  await page.waitForTimeout(450)
  return { ctx, page, errs }
}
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
export async function runAxe(page, context = 'document') {
  await page.addScriptTag({ content: axeSrc })
  return page.evaluate(async ({ TAGS }) => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: TAGS }, resultTypes: ['violations', 'incomplete'] })
    const where = (n) => {
      let el = null
      try { el = document.querySelector(n.target[n.target.length - 1]) } catch {}
      if (!el) return 'unknown'
      if (el.closest('.tool, .tool-handle')) return 'toolbar'
      if (el.closest('.app')) return 'app'
      if (el.closest('[role="dialog"]')) return 'app'
      return 'frame'
    }
    const map = (v) => ({ id: v.id, impact: v.impact, help: v.help, tags: v.tags.filter((t) => /^wcag\d/.test(t)),
      nodes: v.nodes.map((n) => ({ where: where(n), target: n.target.join(' '), html: n.html.slice(0, 200), summary: (n.failureSummary || '').slice(0, 300),
        data: (n.any[0] && n.any[0].data && typeof n.any[0].data === 'object') ? n.any[0].data : null })) })
    return { violations: r.violations.map(map), incomplete: r.incomplete.filter((v) => v.id === 'color-contrast').map(map) }
  }, { TAGS })
}
export async function pool(items, n, fn) {
  const out = new Array(items.length); let next = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i) } }))
  return out
}
