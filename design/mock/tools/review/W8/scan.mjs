// W8 depersonalization scan (D-102 / W1 parity). Visible text, aria-labels and titles of every registered
// route and sub-state, at 390 and 1440, in four page states, plus the screen index itself, must hold none of:
// «O1…O12» codes, Notion, 2031, the old «مخرج» word, the four fixed domains, «الاثنا عشر».
// Usage: node design/mock/tools/review/W8/scan.mjs   (reads design/mock/dist/mock.html)
import { pathToFileURL } from 'node:url'
import { chromium, EXE, FILE } from '../a11y/lib.mjs'

// also the gendered address the team forbids (CLAUDE.md: wording does not address a gender)
const re = /(\bO\d{1,2}\b|Notion|2031|مخرج|المهني|العلمي|الاثنا عشر|أحسنت|عزيزي|عزيزتي)/g
const ATTRS = ['aria-label', 'title', 'placeholder', 'alt', 'aria-description', 'aria-placeholder', 'value', 'data-label']
const b = await chromium.launch({ executablePath: EXE })
const bad = []
let n = 0
let routeCount = 0
for (const width of [390, 1440]) {
  const ctx = await b.newContext({ viewport: { width, height: width > 600 ? 900 : 844 }, reducedMotion: 'reduce' })
  const p = await ctx.newPage()
  await p.goto(pathToFileURL(FILE).href + '#index'); await p.waitForFunction(() => !!window.__mock)
  await p.evaluate(() => window.__mock.set({ size: 'auto', toolbar: 'off', pageState: 'normal' }))
  // the index page is itself a screen
  const idx = await p.evaluate(() => document.body.innerText)
  n++; { const m = idx.match(re); if (m) bad.push([width, '#index', 'normal', [...new Set(m)].join(',')]) }
  const routes = await p.evaluate(() => window.__mock.routes().flatMap((r) => (r.index.length ? r.index.map((i) => String(i.to).replace(/^#?\/?/, '')) : (/[:*]/.test(r.path) ? [] : [r.path]))))
  routeCount = routes.length
  for (const r of routes) {
    for (const st of ['normal', 'empty', 'error', 'offline']) {
      await p.evaluate((s) => window.__mock.set({ pageState: s }), st)
      await p.evaluate((h) => { location.hash = '#' + h }, r)
      await p.waitForTimeout(90)
      const t = await p.evaluate((attrs) => document.body.innerText + '\n' + [...document.querySelectorAll(attrs.map((a) => (a === 'value' ? 'input[value]' : `[${a}]`)).join(','))].map((e) => attrs.map((a) => e.getAttribute(a) || '').join(' ')).join('\n') + '\n' + [...document.querySelectorAll('option')].map((o) => o.textContent).join('\n'), ATTRS)
      n++
      const m = t.match(re)
      if (m) bad.push([width, r, st, [...new Set(m)].join(',')])
    }
  }
  await ctx.close()
}
console.log(`routes ${routeCount} · scans ${n} · hits ${bad.length}`)
for (const x of bad.slice(0, 40)) console.log(x.join(' | '))
await b.close()
process.exit(bad.length ? 1 : 0)
