// Custom controls with the keyboard: roles, names, states and arrow keys (RTL: ArrowLeft = forward).
// Plus the toast after a keyboard tick: is it announced, how long does it live, can «تراجع» be reached.
import fs from 'node:fs'; import path from 'node:path'
import { chromium, EXE, OUT, open } from './lib.mjs'
const b = await chromium.launch({ executablePath: EXE })
const out = {}
const st = (page, sel) => page.evaluate((sel) => [...document.querySelectorAll(sel)].map((e) => ({ name: (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 24), checked: e.getAttribute('aria-checked') ?? e.getAttribute('aria-pressed'), ti: e.getAttribute('tabindex'), x: Math.round(e.getBoundingClientRect().left), focused: e === document.activeElement })), sel)
const act = (page) => page.evaluate(() => { const a = document.activeElement; return { name: (a.getAttribute('aria-label') || a.textContent || '').trim().slice(0, 30), role: a.getAttribute('role') || a.tagName.toLowerCase(), x: Math.round(a.getBoundingClientRect().left), checked: a.getAttribute('aria-checked') ?? a.getAttribute('aria-pressed'), vt: a.getAttribute('aria-valuetext'), v: a.value } })
{ // mood faces (evening step 1)
  const { ctx, page } = await open(b, 'day/evening', { width: 390 })
  await page.locator('.faces [role="radio"][tabindex="0"]').first().focus()
  const r = { start: await act(page) }
  await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(80); r.left = await act(page)
  await page.keyboard.press('ArrowRight'); await page.waitForTimeout(80); r.right = await act(page)
  await page.keyboard.press('Home'); await page.waitForTimeout(80); r.home = await act(page)
  r.tabStops = (await st(page, '.faces [role="radio"]')).filter((x) => x.ti === '0').length
  out.moodFaces = r; await ctx.close()
}
{ // breath patterns (radiogroup)
  const { ctx, page } = await open(b, 'breath', { width: 390 })
  const radios = await st(page, '.ss-prows [role="radio"]')
  await page.locator('.ss-prows [role="radio"][aria-checked="true"]').first().focus()
  const r = { count: radios.length, inTabOrder: radios.filter((x) => x.ti !== '-1').length, start: await act(page) }
  await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(120); r.left = await act(page)
  await page.keyboard.press('ArrowDown'); await page.waitForTimeout(120); r.down = await act(page)
  out.breathPatterns = r
  // minutes slider
  const s = page.locator('.sld input[type="range"]').first()
  if (await s.count()) {
    await s.focus(); const a0 = await act(page)
    await page.keyboard.press('ArrowRight'); const a1 = await act(page)
    await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); const a2 = await act(page)
    await page.keyboard.press('ArrowUp'); const a3 = await act(page)
    out.minutesSlider = { start: a0, afterRight: a1, after2Left: a2, afterUp: a3 }
  }
  // switch
  const sw = page.locator('[role="switch"]').first()
  if (await sw.count()) { await sw.focus(); const s0 = await act(page); await page.keyboard.press('Space'); await page.waitForTimeout(80); const s1 = await act(page); await page.keyboard.press('Enter'); await page.waitForTimeout(80); const s2 = await act(page); out.switch = { s0, space: s1, enter: s2 } }
  await ctx.close()
}
{ // evening scales: unset sliders, set by keyboard?
  const { ctx, page } = await open(b, 'day/evening?step=2', { width: 390 })
  const s = page.locator('.sld input[type="range"]').first()
  if (await s.count()) {
    await s.focus(); const a0 = await act(page)
    await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(80); const a1 = await act(page)
    await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(80); const a2 = await act(page)
    await page.keyboard.press('ArrowRight'); await page.waitForTimeout(80); const a3 = await act(page)
    const unsetAfter = await page.evaluate(() => document.querySelector('.sld')?.classList.contains('unset'))
    out.scaleSlider = { start: a0, left: a1, left2: a2, right: a3, stillUnset: unsetAfter }
  }
  await ctx.close()
}
{ // month calendar: tab stops and arrows
  const { ctx, page } = await open(b, 'habits?view=month', { width: 390 })
  const cells = await st(page, '.cal button')
  const r = { cells: cells.length, tabbable: cells.filter((x) => x.ti !== '-1').length }
  if (cells.length) { await page.locator('.cal button').nth(10).focus(); const a0 = await act(page); await page.keyboard.press('ArrowLeft'); const a1 = await act(page); await page.keyboard.press('ArrowDown'); const a2 = await act(page); r.arrows = { a0, a1, a2 } }
  out.calendar = r; await ctx.close()
}
{ // week strip on review
  const { ctx, page } = await open(b, 'review', { width: 390 })
  const cells = await st(page, '.wstrip button')
  out.weekStrip = { cells: cells.length, tabbable: cells.filter((x) => x.ti !== '-1').length, sample: cells.slice(0, 2) }
  await ctx.close()
}
{ // segmented (habits status) semantics
  const { ctx, page } = await open(b, 'habits', { width: 390 })
  out.segmented = await page.evaluate(() => [...document.querySelectorAll('.segc')].slice(0, 3).map((g) => ({ role: g.getAttribute('role'), label: g.getAttribute('aria-label'), opts: [...g.querySelectorAll('.opt')].map((o) => `${o.tagName.toLowerCase()} ${o.getAttribute('role') || ''} pressed=${o.getAttribute('aria-pressed')} current=${o.getAttribute('aria-current')} sel=${o.getAttribute('aria-selected')} «${o.textContent.trim()}»`) })))
  // toast after a keyboard tick
  const tick = page.locator('button.hcheck').first()
  const name = await tick.getAttribute('aria-label')
  await tick.focus(); await page.keyboard.press('Enter')
  const t0 = Date.now(); await page.waitForTimeout(150)
  const toast = await page.evaluate(() => { const t = document.querySelector('.toast'); const live = t?.closest('[role="status"],[aria-live]'); return t ? { text: t.textContent.trim().slice(0, 60), inLive: !!live, liveRole: live?.getAttribute('role'), focusAfter: (document.activeElement.getAttribute('aria-label') || document.activeElement.textContent || '').trim().slice(0, 30) } : null })
  let alive = 0
  for (let i = 0; i < 40; i++) { await page.waitForTimeout(250); if (!(await page.evaluate(() => !!document.querySelector('.toast')))) { alive = Date.now() - t0; break } }
  // reach the undo by Tab within the toast's life: count Tabs from the ticked control
  await page.locator('button.hcheck, button[aria-label^="إلغاء تأشير"]').first().focus()
  await page.keyboard.press('Enter'); await page.waitForTimeout(100)
  let tabsToUndo = null
  for (let i = 1; i <= 60; i++) { await page.keyboard.press('Tab'); if (await page.evaluate(() => !!document.activeElement.closest('.toast'))) { tabsToUndo = i; break } }
  const hover = await page.evaluate(() => !!document.querySelector('.toast'))
  out.toast = { ticked: name, toast, lifetimeMs: alive || '>10000', tabsToUndo, stillOpenAfterTabbing: hover }
  await ctx.close()
}
{ // timeline markers overlap
  const { ctx, page } = await open(b, 'goals?view=timeline', { width: 390 })
  out.timeline = await page.evaluate(() => { const m = [...document.querySelectorAll('a.gl-mk')]; let ov = 0; for (let i = 0; i < m.length; i++) for (let j = i + 1; j < m.length; j++) { const a = m[i].getBoundingClientRect(), c = m[j].getBoundingClientRect(); if (a.left < c.right && c.left < a.right && a.top < c.bottom && c.top < a.bottom) ov++ } return { markers: m.length, overlappingPairs: ov, size: m[0] ? Math.round(m[0].getBoundingClientRect().width) : 0 } })
  await page.screenshot({ path: path.join(OUT, 'timeline-390.png') })
  await ctx.close()
}
await b.close()
fs.writeFileSync(path.join(OUT, 'controls.json'), JSON.stringify(out, null, 1))
console.log(JSON.stringify(out, null, 1))
