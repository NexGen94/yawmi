// Final review wave · the breathing method cards (PatternRow with details) at 390, scrolled to the list.
import { launch, open, OUT } from './lib.mjs'
import path from 'node:path'
const b = await launch()
const { ctx, page } = await open(b, 'breath', { width: 390 })
const el = page.locator('.ss-patterns').first()
await el.screenshot({ path: path.join(OUT, 'look-b-methods-390.png') })
// arrows: one Tab stop, ArrowDown moves and chooses
await page.locator('[role="radio"][aria-checked="true"]').first().focus()
const before = await page.locator('[role="radio"][aria-checked="true"]').getAttribute('data-pattern')
await page.keyboard.press('ArrowDown'); await page.waitForTimeout(200)
const after = await page.locator('[role="radio"][aria-checked="true"]').getAttribute('data-pattern')
const focused = await page.evaluate(() => document.activeElement?.getAttribute('data-pattern'))
const named = await page.locator('[role="radio"][aria-checked="true"]').evaluate((e) => [e.getAttribute('aria-labelledby'), e.getAttribute('aria-describedby')])
console.log({ before, after, focused, named })
await ctx.close(); await b.close()
