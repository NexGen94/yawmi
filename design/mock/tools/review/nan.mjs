// Find where «NaN» renders (visible or screen-reader only) on a route.
import { createRequire } from 'node:module'; const require = createRequire(import.meta.url); const { chromium } = require('playwright-core')
const b = await chromium.launch({ executablePath: 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe' })
for (const size of [390, 1440]) {
const p = await b.newPage({ viewport: { width: size, height: 900 } })
await p.goto('file:///C:/dev/yawmi/design/mock/dist/mock.html#habits/no-soda'); await p.waitForFunction(() => !!window.__mock)
await p.evaluate(() => window.__mock.set({ size: 'auto', toolbar: 'off', time: 'day' })); await p.waitForTimeout(400)
console.log(size, JSON.stringify(await p.evaluate(() => { const o = []; const w = document.createTreeWalker(document.body, 4); while (w.nextNode()) if (/NaN/.test(w.currentNode.textContent)) { const e = w.currentNode.parentElement; o.push({ t: w.currentNode.textContent, cls: e.className, sr: !!e.closest('.sr'), anc: e.parentElement?.className, rect: e.getBoundingClientRect().width }) } return o })))
await p.close() }
await b.close()
