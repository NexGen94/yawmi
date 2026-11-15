import { chromium, EXE, open, routes } from './lib.mjs'
const b = await chromium.launch({ executablePath: EXE })
const list = await routes(b)
const found = {}
for (const e of list) {
  const { ctx, page } = await open(b, e.route, { width: 1440 })
  const r = await page.evaluate(() => ({ heat: !!document.querySelector('.heat'), segc: !!document.querySelector('.segc'), cal: !!document.querySelector('.cal button'), hcheck: !!document.querySelector('.hcheck'), field: !!document.querySelector('.field'), trk: !!document.querySelector('.ringsvg .trk, .segs, .lvl .bar, .streak'), dock: !!document.querySelector('[data-dock]') }))
  for (const [k, v] of Object.entries(r)) if (v) (found[k] = found[k] || []).push(e.route)
  await ctx.close()
}
for (const [k, v] of Object.entries(found)) console.log(k, v.length, v.join(' '))
await b.close()
