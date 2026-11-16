// Final review wave · the screens to look at: the meditation session (run), the goals page with «الجارية»
// on, and the meditation idle page, at 390 and 1440 (dark). → shots/review-final-wave/look-*.png
import { launch, open, OUT } from './lib.mjs'
import path from 'node:path'
const b = await launch()
const shots = [
  ['meditate/session?demo=run', 'ms'],
  ['goals?active=1', 'ga'],
  ['meditate', 'm'],
  ['breath', 'b'],
]
for (const [route, name] of shots) for (const w of [390, 768, 1440]) {
  if (w === 768 && name !== 'm') continue
  const { ctx, page } = await open(b, route, { width: w })
  await page.waitForTimeout(500)
  await page.screenshot({ path: path.join(OUT, `look-${name}-${w}.png`) })
  if (name === 'ga') {
    const seg = await page.locator('.gl-views [aria-checked="true"], .gl-views [aria-pressed="true"], .gl-views [aria-selected="true"]').count()
    console.log(`goals?active=1 ${w}: selected view segments = ${seg}`)
  }
  await ctx.close()
}
await b.close()
