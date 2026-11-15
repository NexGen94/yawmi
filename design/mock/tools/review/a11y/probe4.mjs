import { chromium, EXE, open, OUT } from './lib.mjs'
const b = await chromium.launch({ executablePath: EXE })
for (const [r, name] of [['day/evening?draft=yesterday', 'هدوء'], ['day', ''], ['habits/new', ''], ['goals?view=timeline', 'الوحدة الثانية من دورة']]) {
  const { ctx, page } = await open(b, r, { width: 390 })
  for (let i = 0; i < 200; i++) {
    await page.keyboard.press('Tab')
    const s = await page.evaluate(() => { const a = document.activeElement; const r = a.getBoundingClientRect(); const nm = (a.getAttribute('aria-label') || a.textContent || '').trim(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { nm, tag: a.tagName, cls: String(a.className).slice(0, 30), y: Math.round(r.top), h: Math.round(r.height), cov: t && !a.contains(t) ? String(t.closest('[data-dock]')?.className || t.className).slice(0, 30) : '' } })
    if (s.cov && (!name || s.nm.startsWith(name))) { console.log(r, JSON.stringify(s)); await page.screenshot({ path: `${OUT}/obscured-${r.replace(/[/?=&]/g, '_')}.png` }); break }
  }
  await ctx.close()
}
await b.close()
