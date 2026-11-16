import { launch, open, OUT } from './lib.mjs'
import path from 'node:path'
const b = await launch()
const J = [
  ['goals/g-o3-1', 390, 'dark', 'section:has(h2:has-text("تحت هذا الهدف")), .card:has(h2:has-text("تحت هذا الهدف"))', 'el-under-390'],
  ['goals/g-o3-1', 1440, 'dark', '.card:has(h2:has-text("تحت هذا الهدف"))', 'el-under-1440'],
  ['goals/g-o3-1?edit=1', 390, 'light', '.card:has(h2:has-text("تحت هذا الهدف"))', 'el-under-edit-390-light'],
  ['home', 768, 'dark', '.card:has(h2:has-text("أهدافي الجارية"))', 'el-active-768'],
  ['home', 390, 'dark', '.card:has(h2:has-text("أهدافي الجارية"))', 'el-active-390'],
  ['habits/english-min?tab=log', 390, 'dark', '.card:has(h2:has-text("السجل"))', 'el-log-390'],
  ['habits/english-min?tab=plan', 390, 'light', '.card:has(h2:has-text("الخطة"))', 'el-plan-390-light'],
  ['habits/english-min', 390, 'dark', '.card:has(h2:has-text("الأنماط"))', 'el-patterns-390'],
  ['tasks?group=goal', 768, 'dark', 'main', 'el-tasks-group-768'],
  ['meditate?howto=1', 390, 'dark', '[role="dialog"]', 'el-guide-390'],
  ['goals?view=table&table=goals', 1440, 'dark', 'main', 'el-table-1440'],
]
for (const [r, w, s, sel, name] of J) {
  const { ctx, page } = await open(b, r, { width: w, scheme: s })
  const el = page.locator(sel).first()
  try { await el.screenshot({ path: path.join(OUT, name + '.png') }); console.log('ok', name) } catch (e) { console.log('ERR', name, String(e).slice(0, 80)) }
  await ctx.close()
}
await b.close()
