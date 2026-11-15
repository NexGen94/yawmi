import { chromium, EXE, open, OUT } from './lib.mjs'
const b = await chromium.launch({ executablePath: EXE })
for (const r of ['habits', 'ask', 'habits/read-20', 'review', 'day/evening', 'review?tab=journal']) {
  const { ctx, page } = await open(b, r, { width: 320, mock: {} })
  const info = await page.evaluate(() => {
    const sc = document.querySelector('.app-scroll'); const cw = sc.clientWidth; const sr = sc.getBoundingClientRect()
    const ox = getComputedStyle(sc).overflowX
    const offenders = []
    for (const el of sc.querySelectorAll('*')) { const rr = el.getBoundingClientRect(); if (rr.width && (rr.left < sr.left - 1 || rr.right > sr.left + cw + 1)) { let clipped = false; for (let a = el.parentElement; a && a !== sc; a = a.parentElement) { if (/(hidden|auto|scroll|clip)/.test(getComputedStyle(a).overflowX)) { clipped = true; break } } if (!clipped) offenders.push(`${el.tagName.toLowerCase()}.${String(el.className.baseVal ?? el.className).slice(0, 30)} L${Math.round(rr.left)} R${Math.round(rr.right)} «${(el.textContent || '').trim().slice(0, 20)}»`) } }
    return { ox, sw: sc.scrollWidth, cw, offenders: offenders.slice(0, 6) }
  })
  console.log(r, JSON.stringify(info))
  await page.screenshot({ path: `${OUT}/reflow-320-${r.replace(/[/?=&]/g, '_')}.png` })
  await ctx.close()
}
await b.close()
