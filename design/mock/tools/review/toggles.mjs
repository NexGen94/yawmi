// Design review (phase 6): the default-ruling toggles and the time of day on the home page.
// node design/mock/tools/review/toggles.mjs → shots/review-design/toggles/*.png + toggles.json
import { createRequire } from 'node:module'
import { pathToFileURL, fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium } = require('playwright-core')
const here = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.join(here, '../../shots/review-design/toggles'); fs.mkdirSync(OUT, { recursive: true })
const file = pathToFileURL(path.join(here, '../../dist/mock.html')).href
const browser = await chromium.launch({ executablePath: process.env.PW_CHROME || 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe' })
const H = { 390: 844, 768: 1024, 1440: 900 }
const res = []
async function shot(name, size, route, set, { scheme = 'dark', after, measure } = {}) {
  const ctx = await browser.newContext({ viewport: { width: size, height: H[size] }, colorScheme: scheme, reducedMotion: 'reduce' })
  const p = await ctx.newPage()
  await p.goto(file + '#' + route); await p.waitForFunction(() => !!window.__mock)
  await p.evaluate((s) => window.__mock.set(s), { size: 'auto', toolbar: 'off', tall: false, time: 'day', round: 'ask', glass: 'live', session: false, update: false, pageState: 'normal', theme: 'dark', ...set })
  await p.evaluate((r) => { location.hash = '#' + r }, route)
  await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(400)
  if (after) await after(p)
  const m = await p.evaluate(() => {
    const tabs = document.querySelector('.y-tabs'); const lim = tabs && tabs.getBoundingClientRect().height ? tabs.getBoundingClientRect().top : innerHeight
    const rows = [...document.querySelectorAll('main .hrow')].filter((r) => { const b = r.getBoundingClientRect(); return b.top >= 0 && b.bottom <= lim })
    const prim = [...document.querySelectorAll('.btn.primary')].filter((b) => b.getClientRects().length).map((b) => b.textContent.trim())
    const g = document.querySelector('.tabbar, .y-side')
    const bf = g ? getComputedStyle(g).backdropFilter : ''
    const bg = g ? getComputedStyle(g).backgroundColor : ''
    const root = document.documentElement
    return { rowsFullyVisible: rows.length, primaries: prim, glassBackdrop: bf, glassBg: bg, theme: root.getAttribute('data-theme') || document.querySelector('.app')?.getAttribute('data-theme') || '', bodyBg: getComputedStyle(document.body).backgroundColor }
  })
  if (measure) Object.assign(m, await measure(p))
  await p.screenshot({ path: path.join(OUT, name + '.png') })
  res.push({ name, size, route, set, scheme, ...m }); await ctx.close()
}
for (const t of ['morning', 'day', 'evening']) { await shot(`home-${t}-390`, 390, 'home', { time: t }); await shot(`home-${t}-1440`, 1440, 'home', { time: t }) }
await shot('home-closed-390', 390, 'home', { time: 'evening' }, { after: async (p) => { await p.evaluate(() => { location.hash = '#day/evening?closed=1' }); await p.waitForTimeout(500); await p.evaluate(() => { location.hash = '#home' }); await p.waitForTimeout(500) } })
await shot('round-plus-390', 390, 'home', { round: 'plus' })
await shot('round-plus-open-390', 390, 'home', { round: 'plus' }, { after: async (p) => { await p.locator('.roundbtn').click(); await p.waitForTimeout(600) }, measure: async (p) => ({ sheet: (await p.locator('[role="dialog"]').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200) }) })
await shot('round-plus-goals-390', 390, 'goals', { round: 'plus' }, { after: async (p) => { await p.locator('.roundbtn').click(); await p.waitForTimeout(600) }, measure: async (p) => ({ sheet: (await p.locator('[role="dialog"]').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200) }) })
await shot('glass-solid-390', 390, 'home', { glass: 'solid' })
await shot('glass-solid-1440', 1440, 'home', { glass: 'solid' })
await shot('theme-light-390', 390, 'home', { theme: 'light' }, { scheme: 'light' })
await shot('theme-auto-oslight-390', 390, 'home', { theme: 'auto' }, { scheme: 'light' })
await shot('theme-auto-osdark-390', 390, 'home', { theme: 'auto' }, { scheme: 'dark' })
await shot('update-390', 390, 'home', { update: true })
await shot('update-1440', 1440, 'home', { update: true })
await shot('session-390', 390, 'habits', { session: true })
await shot('session-1440', 1440, 'habits', { session: true })
await shot('offline-390', 390, 'home', { pageState: 'offline' })
await shot('error-1440', 1440, 'home', { pageState: 'error' })
// reduced transparency: emulate via CSS media
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', reducedMotion: 'reduce' })
  const p = await ctx.newPage(); await p.emulateMedia({ forcedColors: 'none' })
  await p.goto(file + '#home'); await p.waitForFunction(() => !!window.__mock)
  await p.evaluate(() => window.__mock.set({ size: 'auto', toolbar: 'off', time: 'day' }))
  const rt = await p.evaluate(() => { const out = []; for (const s of document.styleSheets) { try { for (const r of s.cssRules) if (r.conditionText && /reduced-transparency|supports not/.test(r.conditionText)) out.push(r.conditionText) } catch {} } return [...new Set(out)] })
  res.push({ name: 'css-fallback-rules', rules: rt }); await ctx.close()
}
await browser.close()
fs.writeFileSync(path.join(OUT, 'toggles.json'), JSON.stringify(res, null, 1))
for (const r of res) console.log(r.name, '| rows', r.rowsFullyVisible, '| primary', JSON.stringify(r.primaries), '| glass', r.glassBackdrop, r.glassBg, '|', r.sheet || '', r.rules ? JSON.stringify(r.rules) : '')
