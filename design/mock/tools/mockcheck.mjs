// Smoke test of the mock's shell and toolbar on the built file. Prints PASS/FAIL lines and exits 1
// on any failure. Phase 5 agents run it with their own route to check keyboard reach.
// Usage: node design/mock/tools/mockcheck.mjs [--route home] [--file design/mock/dist/mock.html]
import { createRequire } from 'node:module'
import { pathToFileURL, fileURLToPath } from 'node:url'
import path from 'node:path'
const require = createRequire(import.meta.url)
const { chromium } = require('playwright-core')
const here = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d }
const file = path.resolve(opt('file', path.join(here, '../dist/mock.html')))
const route = opt('route', 'home')
const exe = process.env.PW_CHROME || 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe'
const browser = await chromium.launch({ executablePath: exe })
let failed = 0
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  · ' + extra : ''}`); if (!ok) failed++ }

async function open(width, height, extra = {}, ctxOpt = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: 'dark', ...ctxOpt })
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await page.goto(pathToFileURL(file).href + '#' + route, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.__mock)
  await page.evaluate((s) => window.__mock.set(s), { size: 'auto', toolbar: 'off', pageState: 'normal', time: 'day', round: 'ask', glass: 'live', theme: 'dark', ...extra })
  await page.waitForTimeout(300)
  return { ctx, page, errs }
}

/* 1. keyboard reach at 390: tab bar, round button, primary action */
{
  const { ctx, page, errs } = await open(390, 844)
  const seen = new Set()
  for (let i = 0; i < 120; i++) {
    await page.keyboard.press('Tab')
    const d = await page.evaluate(() => {
      const a = document.activeElement
      if (!a) return null
      const r = a.getBoundingClientRect()
      const cs = getComputedStyle(a)
      return { cls: a.className && a.className.baseVal === undefined ? String(a.className) : '', label: a.getAttribute('aria-label') || a.textContent.trim().slice(0, 20), visible: r.width > 0 && r.height > 0, outline: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2 }
    })
    if (!d) continue
    if (/\btab\b/.test(d.cls)) seen.add('tab')
    if (/roundbtn/.test(d.cls)) seen.add('round')
    if (/btn primary/.test(d.cls)) { seen.add('primary'); if (d.outline) seen.add('primary-ring') }
  }
  check('390: Tab reaches the tab bar', seen.has('tab'))
  check('390: Tab reaches the round button', seen.has('round'))
  check('390: Tab reaches the primary action', seen.has('primary'))
  check('390: focus ring visible on the primary action', seen.has('primary-ring'))
  check('390: no page errors', errs.length === 0, errs.join(' | '))
  await ctx.close()
}

/* 2. toolbar toggles */
{
  const { ctx, page } = await open(1440, 900)
  const html = (fn) => page.evaluate(fn)
  await page.evaluate(() => window.__mock.set({ theme: 'light' }))
  check('theme light → data-theme=light and light background', await html(() => document.documentElement.dataset.theme === 'light' && getComputedStyle(document.body).backgroundColor === 'rgb(237, 240, 245)'))
  await page.evaluate(() => window.__mock.set({ theme: 'dark' }))
  check('theme dark → dark background', await html(() => getComputedStyle(document.body).backgroundColor === 'rgb(10, 16, 32)'))
  await page.evaluate(() => window.__mock.set({ theme: 'auto' }))
  check('theme auto → no data-theme', await html(() => !document.documentElement.hasAttribute('data-theme')))
  await page.evaluate(() => window.__mock.set({ glass: 'solid' }))
  check('glass solid → no backdrop-filter on the side panel', await html(() => getComputedStyle(document.querySelector('.y-side')).backdropFilter === 'none'))
  await page.evaluate(() => window.__mock.set({ glass: 'live' }))
  check('glass live → backdrop-filter on the side panel', await html(() => getComputedStyle(document.querySelector('.y-side')).backdropFilter.includes('blur')))
  await page.evaluate(() => window.__mock.set({ size: 390 })); await page.waitForTimeout(200)
  check('size 390 → phone layout in a frame', await html(() => document.querySelector('.app').dataset.layout === 'phone' && !!document.querySelector('.frame-box')))
  await page.evaluate(() => window.__mock.set({ size: 768 })); await page.waitForTimeout(200)
  check('size 768 → tablet layout with the rail', await html(() => document.querySelector('.app').dataset.layout === 'tablet' && !!document.querySelector('.y-rail')))
  await page.evaluate(() => window.__mock.set({ size: 1440 })); await page.waitForTimeout(200)
  check('size 1440 → desk layout with the side panel', await html(() => document.querySelector('.app').dataset.layout === 'desk' && !!document.querySelector('.y-side')))
  await page.evaluate(() => window.__mock.set({ size: 'auto' })); await page.waitForTimeout(200)
  for (const st of ['loading', 'error', 'offline', 'empty']) {
    await page.evaluate((s) => window.__mock.set({ pageState: s }), st); await page.waitForTimeout(150)
    const probe = {
      loading: () => !!document.querySelector('[aria-busy="true"] .skel'),
      error: () => !!document.querySelector('.banner.err'),
      offline: () => !!document.querySelector('.banner.off') && /بلا اتصال/.test(document.querySelector('.y-conn')?.textContent || ''),
      empty: () => !!document.querySelector('.state-msg'),
    }[st]
    check(`page state ${st}`, await html(probe))
  }
  await page.evaluate(() => window.__mock.set({ pageState: 'normal' }))
  const primary = async () => html(() => document.querySelector('.btn.primary')?.textContent.trim())
  await page.evaluate(() => window.__mock.set({ time: 'morning' })); await page.waitForTimeout(150)
  const m = await primary()
  await page.evaluate(() => window.__mock.set({ time: 'day' })); await page.waitForTimeout(150)
  const d = await primary()
  await page.evaluate(() => window.__mock.set({ time: 'evening' })); await page.waitForTimeout(150)
  const e = await primary()
  check('time of day changes the one primary button', m !== d && d !== e && m !== e, `${m} | ${d} | ${e}`)
  check('one primary button per screen', (await html(() => document.querySelectorAll('.btn.primary').length)) === 1)
  await page.evaluate(() => window.__mock.set({ size: 'auto', time: 'day' }))
  await ctx.close()
}

/* 3. round button modes at 390, and the ask layer */
{
  const { ctx, page } = await open(390, 844)
  await page.click('.roundbtn')
  await page.waitForTimeout(250)
  check('round «اسأل» opens the ask sheet', await page.evaluate(() => !!document.querySelector('.ov-sheet.full')))
  await page.keyboard.press('Escape'); await page.waitForTimeout(200)
  check('Escape closes it', await page.evaluate(() => !document.querySelector('.ov-sheet')))
  await page.evaluate(() => window.__mock.set({ round: 'plus' })); await page.waitForTimeout(150)
  await page.click('.roundbtn'); await page.waitForTimeout(250)
  check('round «+» opens the quick-log sheet', await page.evaluate(() => !!document.querySelector('.ov-sheet:not(.full)') && /تسجيل سريع/.test(document.querySelector('.ov-sheet').textContent)))
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.__mock.set({ round: 'ask' }))
  await page.keyboard.press('Control+KeyK'); await page.waitForTimeout(250)
  check('Ctrl+K opens «اسأل»', await page.evaluate(() => !!document.querySelector('.ov-sheet.full')))
  await ctx.close()
}

/* 4. reduced motion */
{
  const { ctx, page } = await open(390, 844, {}, { reducedMotion: 'reduce' })
  const dur = await page.evaluate(() => {
    const el = document.querySelector('.hcheck > span')
    return el ? getComputedStyle(el).transitionDuration : 'none'
  })
  check('reduced motion: transitions are 0s', /^0s/.test(dur), dur)
  await ctx.close()
}

await browser.close()
console.log(failed ? `\n${failed} failed` : '\nall passed')
process.exit(failed ? 1 : 0)
