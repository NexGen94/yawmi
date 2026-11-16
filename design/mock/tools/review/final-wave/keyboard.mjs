// Final review · step 4b: keyboard walk of the new layers: focus the opener, Enter, focus lands inside,
// Tab stays inside, Escape closes, focus returns to the opener. 390 and 1440. → shots/review-final/keyboard.json
import { launch, open, save } from './lib.mjs'
const L = [
  ['task form · «مهمة جديدة»', 'tasks', 'main button.btn.primary'],
  ['task form · فتح مهمة', 'tasks', 'main button.tk-open'],
  ['add layer · «إضافة»', 'goals/g-o3-1', 'main button[aria-label="إضافة تحت هذا الهدف"]'],
  ['back-fill · «تسجيل يوم فائت»', 'habits/english-min?tab=log', 'main button:has-text("تسجيل يوم فائت")'],
  ['meditation guide · «كيف أتأمل؟»', 'meditate', 'main button:has-text("كيف أتأمل؟")'],
  ['link goal · «تغيير» (habit plan)', 'habits/english-min?tab=plan', 'main button:has-text("تغيير")'],
]
const b = await launch()
const out = []
for (const [name, route, sel] of L) for (const width of [390, 1440]) {
  const { ctx, page } = await open(b, route, { width })
  const r = { name, route, width }
  try {
    const opener = page.locator(sel).first()
    await opener.focus()
    r.openerName = await opener.evaluate((e) => (e.getAttribute('aria-label') || e.innerText).trim().slice(0, 40))
    await page.keyboard.press('Enter'); await page.waitForTimeout(500)
    const st = await page.evaluate(() => { const d = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].pop(); const a = document.activeElement; return { open: !!d, inside: !!d && d.contains(a), focus: a ? `${a.tagName.toLowerCase()} «${(a.getAttribute('aria-label') || a.innerText || a.getAttribute('placeholder') || '').trim().slice(0, 30)}»` : '' } })
    Object.assign(r, st)
    let escaped = false
    for (let i = 0; i < 25; i++) { await page.keyboard.press('Tab'); if (!(await page.evaluate(() => { const d = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].pop(); return !!d && d.contains(document.activeElement) }))) { escaped = true; break } }
    r.trapped = !escaped
    await page.keyboard.press('Escape'); await page.waitForTimeout(450)
    r.closed = await page.evaluate(() => ![...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].length)
    r.returned = await opener.evaluate((e) => e === document.activeElement)
    r.after = await page.evaluate(() => { const a = document.activeElement; return a ? `${a.tagName.toLowerCase()}#${a.id} «${(a.getAttribute('aria-label') || a.innerText || '').trim().slice(0, 30)}»` : '' })
    r.hash = await page.evaluate(() => location.hash)
  } catch (e) { r.err = String(e).split('\n')[0] }
  r.pass = !!(r.open && r.inside && r.trapped && r.closed && r.returned)
  out.push(r)
  console.log(`${r.pass ? 'ok ' : 'BAD'} ${name} @${width}: open=${r.open} inside=${r.inside} (${r.focus}) trap=${r.trapped} esc=${r.closed} back=${r.returned} (${r.after}) ${r.err || ''}`)
  await ctx.close()
}
save('keyboard.json', out)
await b.close()
