// One viewport screenshot at a scroll position, for the design review.
// node design/mock/tools/review/shot.mjs <route> <size> <scrollY> <out.png> [scheme] [time] [extra-json] [click-selector]
import { createRequire } from 'node:module'
import { pathToFileURL, fileURLToPath } from 'node:url'
import path from 'node:path'
const require = createRequire(import.meta.url)
const { chromium } = require('playwright-core')
const here = path.dirname(fileURLToPath(import.meta.url))
const [route, size = '390', y = '0', out = 'shot.png', scheme = 'dark', time = 'day', extra = '{}', click = ''] = process.argv.slice(2)
const H = { 390: 844, 768: 1024, 1440: 900 }
const b = await chromium.launch({ executablePath: process.env.PW_CHROME || 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe' })
const p = await b.newPage({ viewport: { width: +size, height: H[size] || 900 }, colorScheme: scheme, reducedMotion: 'reduce' })
const file = pathToFileURL(path.join(here, '../../dist/mock.html')).href
await p.goto(file + '#' + route); await p.waitForFunction(() => !!window.__mock)
await p.evaluate((s) => window.__mock.set(s), { size: 'auto', toolbar: 'off', tall: false, time, round: 'ask', glass: 'live', session: false, update: false, pageState: 'normal', theme: scheme, ...JSON.parse(extra) })
await p.evaluate((r) => { location.hash = '#' + r }, route)
await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(400)
if (click) { for (const c of click.split('||')) { await p.locator(c).first().click(); await p.waitForTimeout(400) } }
await p.evaluate((y) => { const sc = document.querySelector('.app-scroll'); if (sc) sc.scrollTop = +y }, y); await p.waitForTimeout(200)
await p.screenshot({ path: out }); await b.close(); console.log(out)
