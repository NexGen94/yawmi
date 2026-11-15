// Design review: what of each page's primary task (02-ia §4) is fully visible in the first screen.
import { createRequire } from 'node:module'; import { pathToFileURL, fileURLToPath } from 'node:url'; import path from 'node:path'; import fs from 'node:fs'
const require = createRequire(import.meta.url); const { chromium } = require('playwright-core')
const here = path.dirname(fileURLToPath(import.meta.url)); const file = pathToFileURL(path.join(here, '../../dist/mock.html')).href
const b = await chromium.launch({ executablePath: 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe' })
const CHECK = [
  ['home', 'day', ['.btn.primary', '.hrow']], ['home', 'morning', ['.btn.primary', '.hrow']], ['home', 'evening', ['.btn.primary', '.hrow']],
  ['day/morning', 'morning', ['input,textarea', '.btn.primary', 'button:has-text("اقتراح أولويات")', 'button:has-text("90 دقيقة")']],
  ['day/evening', 'evening', ['[role="radio"]', '.btn.primary']], ['day/evening?closed=1', 'evening', ['h2,h3', 'button:has-text("تعديل الإغلاق"), a:has-text("تعديل الإغلاق")']],
  ['habits', 'day', ['.hrow', '.btn.primary']], ['habits/english-min', 'day', ['.btn.primary', 'button:has-text("تخطي اليوم")', 'button:has-text("إجازة")']],
  ['habits/new', 'day', ['.btn.primary', 'input']], ['goals?view=tree', 'day', ['[role="tablist"] a, .seg a, .segmented a, nav a']],
  ['goals/g-o4-1', 'day', ['.btn.primary', 'a:has-text("بدء تركيز"), button:has-text("بدء تركيز")']],
  ['review', 'day', ['.btn.primary']], ['focus', 'day', ['.btn.primary']], ['breath', 'day', ['.btn.primary', '[role="radio"]']],
  ['ask', 'day', ['textarea, input', '.btn.primary']], ['settings', 'day', ['h2']], ['pair', 'day', ['input', '.btn']],
]
const out = []
for (const size of [390, 1440]) for (const [route, time, sels] of CHECK) {
  const p = await b.newPage({ viewport: { width: size, height: size === 390 ? 844 : 900 }, reducedMotion: 'reduce', colorScheme: 'dark' })
  await p.goto(file + '#' + route); await p.waitForFunction(() => !!window.__mock)
  await p.evaluate((t) => window.__mock.set({ size: 'auto', toolbar: 'off', time: t, tall: false, theme: 'dark', pageState: 'normal', session: false, update: false }), time)
  await p.evaluate((r) => { location.hash = '#' + r }, route); await p.waitForTimeout(450)
  const res = {}
  for (const s of sels) {
    const loc = p.locator('main ' + s.split(',').join(', main '))
    const n = await loc.count(); let vis = 0, total = 0
    for (let i = 0; i < Math.min(n, 40); i++) {
      const r = await loc.nth(i).evaluate((el) => { const q = el.getBoundingClientRect(); if (!q.width || !q.height) return null; let lim = innerHeight; const t = document.querySelector('.y-tabs'); if (t && t.getBoundingClientRect().height) lim = t.getBoundingClientRect().top; return q.top >= 0 && q.bottom <= lim })
      if (r === null) continue; total++; if (r) vis++
    }
    res[s] = `${vis}/${total}`
  }
  out.push({ size, route, time, res }); console.log(size, route, time, JSON.stringify(res)); await p.close()
}
await b.close(); fs.writeFileSync(path.join(here, '../../shots/review-design/fold.json'), JSON.stringify(out, null, 1))
