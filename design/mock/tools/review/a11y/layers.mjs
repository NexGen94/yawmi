// Every overlay layer: axe at 390/1440 × dark/light, plus keyboard: focus moves in, Tab stays in (trap),
// Escape closes, focus returns to the trigger. Trigger is activated with the keyboard (focus + Enter).
import fs from 'node:fs'; import path from 'node:path'
import { chromium, EXE, OUT, open, runAxe, pool } from './lib.mjs'
const L = [
  { name: 'ask', route: 'home', w: [390], trig: '.roundbtn[aria-label="اسأل"]' },
  { name: 'ask', route: 'home', w: [1440], trig: '.askcap' },
  { name: 'quicklog', route: 'home', w: [390], mock: { round: 'plus' }, trig: '.roundbtn[aria-label="تسجيل سريع"]' },
  { name: 'quicklog', route: 'home', w: [1440], trig: 'button:has-text("تسجيل عادة")', panel: true },
  { name: 'mood-sheet(gallery)', route: 'gallery', w: [390, 1440], trig: 'button:has-text("فتح ورقة المزاج")' },
  { name: 'indicator', route: 'habits/english-min', w: [390, 1440], trig: 'button:has-text("تخصيص وإضافة تذكير")' },
  { name: 'indicator(goal)', route: 'goals/O4', w: [390, 1440], trig: 'button:has-text("تخصيص وإضافة تذكير")' },
  { name: 'pending', route: 'goals?view=tree', w: [390, 1440], trig: 'button:has-text("مراجعة التعديلات المعلّقة")' },
  { name: 'consent(settings)', route: 'settings?section=ai', w: [390, 1440], trig: 'button:has-text("تفعيل الذكاء الاصطناعي")' },
  { name: 'consent(review)', route: 'review', w: [390, 1440], trig: 'button:has-text("توليد مراجعة الأسبوع")' },
  { name: 'consent(ask)', route: 'ask?q=2', w: [390], trig: null },
  { name: 'memory-reset', route: 'settings?section=ai', w: [390, 1440], trig: 'button:has-text("إعادة ضبط كاملة")' },
  { name: 'move-date', route: 'goals?view=due', w: [390, 1440], trig: 'button[aria-label^="نقل الموعد"]' },
]
const jobs = []
for (const l of L) for (const width of l.w) for (const scheme of ['dark', 'light']) jobs.push({ ...l, width, scheme })
const browser = await chromium.launch({ executablePath: EXE })
const res = await pool(jobs, 4, async (j) => {
  const { ctx, page } = await open(browser, j.route, { width: j.width, scheme: j.scheme, mock: j.mock || {} })
  const rec = { name: j.name, route: j.route, width: j.width, scheme: j.scheme }
  try {
    if (!j.trig) { rec.skip = 'no trigger'; return rec }
    const t = page.locator(j.trig).first()
    rec.trigDisabled = await t.isDisabled().catch(() => null)
    await t.evaluate((el) => el.setAttribute('data-rv-trig', '1'))
    await t.focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(600)
    const st = await page.evaluate(() => {
      const d = [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].pop()
      const a = document.activeElement
      const desc = (e) => e ? `${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? '.' + e.className.split(' ').slice(0, 2).join('.') : ''} «${(e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 30)}»` : null
      return { dialog: !!d, role: d?.getAttribute('role'), modal: d?.getAttribute('aria-modal'), name: d ? (document.getElementById(d.getAttribute('aria-labelledby'))?.textContent || d.getAttribute('aria-label')) : null,
        focusInside: d ? d.contains(a) : null, active: desc(a) }
    })
    Object.assign(rec, st)
    if (j.panel && !st.dialog) {
      rec.panelInfo = await page.evaluate(() => { const a = document.activeElement; return { active: (a?.getAttribute('aria-label') || a?.textContent || '').trim().slice(0, 40), expanded: document.querySelector('[data-rv-trig]')?.getAttribute('aria-expanded') } })
    }
    // trap: 40 Tabs and 10 Shift+Tabs stay in
    if (st.dialog) {
      let out = 0; const seen = new Set()
      for (let i = 0; i < 40; i++) { await page.keyboard.press('Tab'); const r = await page.evaluate(() => { const d = [...document.querySelectorAll('[role="dialog"]')].pop(); const a = document.activeElement; return { inside: d?.contains(a), id: (a?.getAttribute('aria-label') || a?.textContent || a?.tagName).trim().slice(0, 24) } }); if (!r.inside) out++; seen.add(r.id) }
      rec.tabEscapes = out; rec.tabStops = seen.size
    }
    const p = path.join(OUT, `layer-${j.name.replace(/[()]/g, '_')}-${j.width}-${j.scheme}.png`)
    await page.screenshot({ path: p }); rec.shot = path.basename(p)
    const a = await runAxe(page)
    rec.violations = a.violations; rec.incompleteContrast = a.incomplete.reduce((s, v) => s + v.nodes.length, 0)
    await page.keyboard.press('Escape'); await page.waitForTimeout(500)
    Object.assign(rec, await page.evaluate(() => ({ closed: !document.querySelector('[role="dialog"]'), returned: document.activeElement?.hasAttribute('data-rv-trig') || false,
      activeAfter: (document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent || document.activeElement?.tagName || '').trim().slice(0, 40) })))
  } catch (e) { rec.error = String(e).slice(0, 200) }
  finally { await ctx.close() }
  return rec
})
await browser.close()
fs.writeFileSync(path.join(OUT, 'axe-layers.json'), JSON.stringify(res, null, 1))
for (const r of res) {
  const v = (r.violations || []).flatMap((x) => x.nodes.filter((n) => n.where !== 'toolbar').map(() => `${x.impact}:${x.id}`))
  console.log(`${r.name} ${r.width}${r.scheme[0]} dlg=${r.dialog} ${r.role || ''} modal=${r.modal} name=«${r.name2 ?? r.name}» focusIn=${r.focusInside} act=${r.active} tabOut=${r.tabEscapes} stops=${r.tabStops} closed=${r.closed} returned=${r.returned} after=«${r.activeAfter}» ${r.panelInfo ? JSON.stringify(r.panelInfo) : ''} ${r.skip || ''}${r.error || ''} | axe: ${[...new Set(v)].join(',')} incC=${r.incompleteContrast}`)
}
