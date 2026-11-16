// Final review wave · the three figures the review found with two values (rows 15, 16, 18 of
// 07-features-review §3), read where they repeat, on the fixed build. The other 15 rows are re-read
// by consistency.mjs. → shots/review-final-wave/figures.json
import { launch, open, go, text, save } from './lib.mjs'
const b = await launch()
const out = {}
const { ctx, page, errs } = await open(b, 'meditate', { width: 1440 })
const m = (t, re) => { const x = t.match(re); return x ? (x[1] ?? x[2]) : null }
// 15 · the meditation habit's streak: the meditation page, the habit detail (two cards), the goals tree
let t = await text(page)
out.med_page_streak = m(t, /(\d+) أيام متتالية/)
out.med_page_days = m(t, /(\d+) أيام فيها جلسة/)
out.med_page_days_label = /أيام فيها جلسة/.test(t)
out.med_page_old_label = / جلسات(?! )/.test(t.replace(/آخر الجلسات|لا جلسات بعد/g, ''))
out.med_bars_nonzero = await page.locator('main .pbars [data-v], main .pbars .bar').count().catch(() => null)
await go(page, 'habits/meditate')
t = await text(page)
out.hd_streak = m(t, /السلسلة الحالية\D*?(\d+)/)
out.hd_streak_days = m(t, /(\d+)\s*السلسلة بالأيام/)
await go(page, 'goals?view=tree')
// open O11's node and read the habit's line
const node = page.locator('.gl-node', { hasText: 'O11' }).first()
await node.locator('summary, button[aria-expanded]').first().click().catch(() => {})
await page.waitForTimeout(300)
const row = await node.locator('.gl-subrow', { hasText: 'جلسة تأمل 10 دقائق' }).first().innerText().catch(() => '')
out.tree_streak = m(row.replace(/\s+/g, ' '), /السلسلة (\d+)/)
// the same rule on a habit done today without a session page: water
await go(page, 'habits/water')
out.water_hd = m(await text(page), /السلسلة الحالية\D*?(\d+)/)
const node1 = page.locator('.gl-node', { hasText: 'O1' })
await go(page, 'goals?view=tree')
const n1 = page.locator('.gl-node', { hasText: 'كوب ماء' }).first()
await page.locator('.gl-node').filter({ hasText: /^O1\b|O1 / }).first().locator('summary, button[aria-expanded]').first().click().catch(() => {})
await page.waitForTimeout(300)
out.water_tree = m(((await page.locator('.gl-subrow', { hasText: 'كوب ماء بعد الاستيقاظ' }).first().innerText().catch(() => '')) || '').replace(/\s+/g, ' '), /السلسلة (\d+)/)
// 18 · the late milestone: home and the late view
await go(page, 'home')
const homeT = await text(page)
out.home_late = (homeT.match(/اختبار تحديد المستوى (متأخر\S* \S+ \S+( عن موعد\S*)?)/) || [null])[0]
await go(page, 'goals?view=late')
const lateRows = (await page.locator('main li, main a, main .row, main tr').filter({ hasText: 'اختبار تحديد المستوى' }).allInnerTexts()).map((x) => x.replace(/\s+/g, ' '))
out.late_view = lateRows.find((x) => /متأخر/.test(x)) ?? lateRows.join(' | ')
out.errs = errs
const word = (s) => (s || '').match(/متأخر\S* \S+ \S+/)?.[0] ?? null
out.verdict = {
  '15 streak agrees (page, detail ×2, tree)': [out.med_page_streak, out.hd_streak, out.hd_streak_days, out.tree_streak].every((v) => v && v === out.med_page_streak),
  '15b water streak agrees (detail, tree)': !!out.water_hd && out.water_hd === out.water_tree,
  '16 week card counts days and says so': out.med_page_days_label && !out.med_page_old_label,
  '18 one lateness word (home, late view)': !!word(out.home_late) && word(out.home_late) === word(out.late_view),
}
console.log(JSON.stringify(out, null, 1))
save('figures.json', out)
await ctx.close(); await b.close()
