// Design review: wait for the «اسأل» answer (after consent) and read it, at 390 and 1440.
import { createRequire } from 'node:module'; const require = createRequire(import.meta.url); const { chromium } = require('playwright-core')
const b = await chromium.launch({ executablePath: 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe' })
for (const size of [390, 1440]) {
  const p = await b.newPage({ viewport: { width: size, height: size === 390 ? 844 : 900 } })
  await p.goto('file:///C:/dev/yawmi/design/mock/dist/mock.html#ask?q=2&consent=1'); await p.waitForFunction(() => !!window.__mock)
  await p.evaluate(() => window.__mock.set({ size: 'auto', toolbar: 'off', time: 'day' })); await p.waitForTimeout(3500)
  await p.screenshot({ path: `C:/dev/yawmi/design/mock/shots/review-design/scroll/ask-answer-${size}.png` })
  console.log(size, (await p.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 900)); await p.close()
}
await b.close()
