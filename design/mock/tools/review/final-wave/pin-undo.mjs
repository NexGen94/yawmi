// Final review wave · ص3: a pinned goal set to «منجز» loses its pin (frees a slot); «تراجع» brings back the
// status AND the pin at its old place. g-o4-1 is the first pinned goal of the mock.
import { launch, open, go, toasts, save } from './lib.mjs'
const b = await launch()
const { ctx, page, errs } = await open(b, 'goals?active=1', { width: 1440 })
const order = () => page.locator('main .ag-row').evaluateAll((els) => els.map((e) => (e.getAttribute('href') || '').replace(/.*goals\//, '') + (/مثبّت/.test(e.getAttribute('aria-label') || '') ? '*' : '')))
const before = await order()
await go(page, 'goals/g-o4-1')
await page.locator('button[aria-label^="تعديل الحالة"]').first().click()
await page.waitForTimeout(200)
await page.locator('main .chip', { hasText: /^منجز$/ }).first().click()
await page.waitForTimeout(300)
const t1 = await toasts(page)
await go(page, 'goals?active=1')
const done = await order()
await page.locator('.toast button', { hasText: 'تراجع' }).last().click()
await page.waitForTimeout(400)
const undone = await order()
const out = { before, done, undone, t1, errs, pass: before[0] === 'g-o4-1*' && !done.includes('g-o4-1*') && undone[0] === 'g-o4-1*' && JSON.stringify(undone) === JSON.stringify(before) }
console.log(JSON.stringify(out, null, 1))
save('pin-undo.json', out)
await ctx.close(); await b.close()
