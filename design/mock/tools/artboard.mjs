// Screenshot an artboard of the approved board (d.html) at real size, for side-by-side comparison.
// Usage: node design/mock/tools/artboard.mjs <phone|desk> <n> <out.png> [dark|light]
//   phone n: 0 home · 1 evening · 2 habits · 3 breath      desk n: 0 home · 1 goals
import { createRequire } from 'node:module'; import { pathToFileURL, fileURLToPath } from 'node:url'; import path from 'node:path'
const require = createRequire(import.meta.url); const { chromium } = require('playwright-core')
const here = path.dirname(fileURLToPath(import.meta.url))
const [kind = 'phone', n = '0', out = 'artboard.png', scheme = 'dark'] = process.argv.slice(2)
const b = await chromium.launch({ executablePath: process.env.PW_CHROME || 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe' })
const p = await b.newPage({ viewport: { width: 1700, height: 1000 }, colorScheme: scheme, reducedMotion: 'reduce' })
await p.goto(pathToFileURL(path.join(here, '../docs/03-directions/d.html')).href, { waitUntil: 'networkidle' })
await p.evaluate(() => document.fonts.ready)
await p.evaluate(() => { document.querySelectorAll('.tray').forEach((t) => t.setAttribute('data-full', '')); window.dispatchEvent(new Event('resize')) })
await p.evaluate(() => document.querySelectorAll('[data-true]').forEach((x) => x.click()))
await p.waitForTimeout(300)
const el = p.locator(kind === 'desk' ? '.y-desk' : '.y-phone').nth(+n)
await el.scrollIntoViewIfNeeded(); await el.screenshot({ path: out }); await b.close(); console.log(out)
