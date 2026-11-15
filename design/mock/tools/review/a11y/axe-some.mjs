// Phase 6 fix round: axe on a few routes (quick check while fixing). node axe-some.mjs route[@width] …
import { chromium, EXE, open, runAxe } from './lib.mjs'
const browser = await chromium.launch({ executablePath: EXE })
for (const arg of process.argv.slice(2)) {
  const [route, w = '390', click] = arg.split('@')
  const { ctx, page, errs } = await open(browser, route, { width: +w })
  if (click) { await page.locator(click).first().click(); await page.waitForTimeout(500) }
  const r = await runAxe(page)
  const v = r.violations.flatMap((x) => x.nodes.filter((n) => n.where !== 'toolbar').map((n) => `${x.impact}:${x.id} ${n.target.slice(0, 60)}`))
  console.log(route, w, click || '', v.length ? '\n  ' + [...new Set(v)].join('\n  ') : 'clean', errs.length ? 'ERR ' + errs.join(' | ') : '')
  await ctx.close()
}
await browser.close()
