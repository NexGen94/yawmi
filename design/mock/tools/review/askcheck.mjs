// Design review: with the round button set to «+», is «اسأل» still reachable at 390 (link, button or key)?
import { createRequire } from 'node:module'; const require = createRequire(import.meta.url); const { chromium } = require('playwright-core')
const b = await chromium.launch({ executablePath: 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe' })
for (const route of ['home', 'habits', 'goals', 'focus', 'settings', 'review']) {
  const p = await b.newPage({ viewport: { width: 390, height: 844 } })
  await p.goto('file:///C:/dev/yawmi/design/mock/dist/mock.html#' + route); await p.waitForFunction(() => !!window.__mock)
  await p.evaluate(() => window.__mock.set({ size: 'auto', toolbar: 'off', round: 'plus', time: 'day', tall: true })); await p.waitForTimeout(400)
  const r = await p.evaluate(() => [...document.querySelectorAll('.app a, .app button')].filter((e) => /#ask/.test(e.getAttribute('href') || '') || /اسأل/.test((e.getAttribute('aria-label') || '') + e.textContent)).map((e) => (e.getAttribute('href') || e.tagName) + ' · ' + (e.getAttribute('aria-label') || e.textContent.trim()).slice(0, 50)))
  console.log(route, JSON.stringify(r)); await p.close()
}
await b.close()
