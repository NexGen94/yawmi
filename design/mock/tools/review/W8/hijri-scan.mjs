// W8 م15 coverage: every Gregorian date shown in words («15 نوفمبر») must have its Hijri date within
// the same line, or in the same element's name, while the Hijri switch is on. Lists the ones that do not.
// Usage: node design/mock/tools/review/W8/hijri-scan.mjs [--routes a,b]   (reads design/mock/dist/mock.html)
import { pathToFileURL } from 'node:url'
import { chromium, EXE, FILE } from '../a11y/lib.mjs'

const G = 'يناير|فبراير|مارس|أبريل|مايو|يونيو|يوليو|أغسطس|سبتمبر|أكتوبر|نوفمبر|ديسمبر'
const H = 'محرم|صفر|ربيع الأول|ربيع الآخر|جمادى الأولى|جمادى الآخرة|رجب|شعبان|رمضان|شوال|ذو القعدة|ذو الحجة'
const only = (process.argv.find((a) => a.startsWith('--routes=')) || '').slice(9).split(',').filter(Boolean)
const b = await chromium.launch({ executablePath: EXE })
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
const p = await ctx.newPage()
await p.goto(pathToFileURL(FILE).href + '#index'); await p.waitForFunction(() => !!window.__mock)
await p.evaluate(() => window.__mock.set({ size: 'auto', toolbar: 'off', pageState: 'normal' }))
const routes = (await p.evaluate(() => window.__mock.routes().flatMap((r) => (r.index.length ? r.index.map((i) => String(i.to).replace(/^#?\/?/, '')) : (/[:*]/.test(r.path) ? [] : [r.path])))))
  .filter((r) => !only.length || only.some((o) => r.startsWith(o)))
const miss = new Map()
let total = 0
for (const r of routes) {
  await p.evaluate((h) => { location.hash = '#' + h }, r)
  await p.waitForTimeout(110)
  // each text-bearing leaf element: its own text plus its aria-label
  const found = await p.evaluate(({ G, H }) => {
    const out = []
    const g = new RegExp(`\\d{1,2} (?:${G})`, 'g'), h = new RegExp(H)
    const isVisible = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length)
    for (const e of document.querySelectorAll('.app *')) {
      if (!isVisible(e)) continue
      const own = [...e.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent).join(' ')
      const block = e.closest('li,p,div,h1,h2,h3,td,a,button,span') || e
      const scope = (block.innerText || '') + ' ' + (e.getAttribute('aria-label') || '') + ' ' + (block.parentElement ? block.parentElement.innerText : '') + ' ' + (block.parentElement && block.parentElement.parentElement ? block.parentElement.parentElement.innerText : '')
      const ms = own.match(g)
      if (!ms) continue
      for (const m of ms) out.push({ m, ok: h.test(own) || h.test(scope), ctx: own.trim().slice(0, 70), el: e.tagName.toLowerCase() + '.' + String(e.className || '').split(' ')[0] })
    }
    return out
  }, { G, H })
  for (const f of found) {
    total++
    if (!f.ok) { const k = `${r} | ${f.m} | ${f.ctx} | <${f.el}>`; miss.set(k, (miss.get(k) || 0) + 1) }
  }
}
console.log(`routes ${routes.length} · Gregorian date mentions ${total} · without Hijri nearby ${miss.size}`)
const by = {}
for (const k of miss.keys()) { const g = k.split(' | ')[0].split(/[?/]/)[0]; by[g] = (by[g] || 0) + 1 }
console.log('by page group:', JSON.stringify(by))
for (const [k, c] of miss) console.log(k, c > 1 ? `×${c}` : '')
await b.close()
