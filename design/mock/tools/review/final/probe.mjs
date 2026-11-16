// Probe: list routes, and for given routes print main text and the controls (role/name) at a size.
// node probe.mjs --routes "tasks,meditate" --w 390 [--time day]
import { launch, open, routes, save } from './lib.mjs'
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d }
const b = await launch()
if (process.argv.includes('--list')) { const r = await routes(b); console.log(r.map((x) => `${x.route}\t${x.chrome}`).join('\n')); save('routes.json', r); await b.close(); process.exit(0) }
const list = arg('--routes', 'home').split(',')
const w = +arg('--w', 390)
for (const r of list) {
  const { ctx, page, errs } = await open(b, r, { width: w, mock: { time: arg('--time', 'day') } })
  const out = await page.evaluate(() => {
    const main = document.querySelector('main')
    const t = (main?.innerText || '').replace(/\n+/g, ' ⏎ ').slice(0, 2500)
    const ctrls = [...document.querySelectorAll('.app a[href], .app button, .app [role="tab"], .app input, .app select, .app textarea')].filter((e) => e.getClientRects().length).map((e) => `${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? '.' + e.className.split(' ').slice(0, 3).join('.') : ''}[${(e.getAttribute('aria-label') || e.innerText || e.getAttribute('placeholder') || '').replace(/\s+/g, ' ').slice(0, 50)}]${e.getAttribute('href') ? '→' + e.getAttribute('href') : ''}`)
    return { t, ctrls }
  })
  console.log(`\n=== ${r} @${w} errs=${errs.length} ${errs.slice(0, 2).join(' | ')}\n${out.t}\n--- controls (${out.ctrls.length})\n${out.ctrls.join('\n')}`)
  await ctx.close()
}
await b.close()
