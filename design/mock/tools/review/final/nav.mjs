// Final review · step 2b: navigation state on the new routes (390 tab + section switch, 768 rail, 1440 panel)
// and the running-session bar for focus, breathing and meditation. → shots/review-final/nav.json
import { launch, open, go, text, save, OUT } from './lib.mjs'
import path from 'node:path'
const b = await launch()
const R = [
  ['tasks', 'التقدّم', 'المهام'], ['tasks?scope=done', 'التقدّم', 'المهام'], ['tasks?task=t-2', 'التقدّم', 'المهام'], ['habits/english-min?tab=log', 'التقدّم', 'العادات'],
  ['goals/g-o3-1?add=menu', 'التقدّم', 'الأهداف'], ['goals?active=1', 'التقدّم', 'الأهداف'], ['habits/new?source=goal&goal=g-o3-1&return=goals/g-o3-1', 'التقدّم', 'العادات'],
  ['meditate', 'الجلسات', 'التأمل'], ['meditate?howto=1', 'الجلسات', 'التأمل'], ['breath', 'الجلسات', 'التنفّس'], ['breath?method=box', 'الجلسات', 'التنفّس'], ['focus', 'الجلسات', 'التركيز'],
]
const out = []
for (const [route, tab, seg] of R) for (const w of [390, 768, 1440]) {
  const { ctx, page } = await open(b, route, { width: w })
  const r = await page.evaluate(() => {
    const cur = (sel) => [...document.querySelectorAll(sel)].filter((e) => e.getClientRects().length && (e.getAttribute('aria-current') === 'page' || e.getAttribute('aria-current') === 'true' || e.getAttribute('aria-pressed') === 'true' || e.getAttribute('aria-selected') === 'true' || e.getAttribute('data-state') === 'on' || e.getAttribute('aria-checked') === 'true' || e.classList.contains('on') || e.classList.contains('active'))).map((e) => (e.innerText || e.getAttribute('aria-label') || '').trim().split('\n')[0])
    const sw = document.querySelector('main .opt')?.closest('[role="group"], [role="radiogroup"], nav, .seg, .segmented')
    return {
      tab: cur('.y-tabs a.tab, .y-tabs .tab'),
      seg: [...document.querySelectorAll('main a.opt')].filter((e) => e.getAttribute('aria-current')).map((e) => e.innerText.trim()),
      segClass: [...document.querySelectorAll('main a.opt')].map((e) => e.closest('[class*="n4"], [class*="n3"]')?.className.match(/\bn[34]\b/)?.[0]).filter(Boolean)[0] || '',
      segCount: document.querySelectorAll('main a.opt').length,
      rail: cur('.y-rail a, .y-rail button'),
      side: cur('.y-side a, .y-side button'),
      tabsShown: !!document.querySelector('.y-tabs') && getComputedStyle(document.querySelector('.y-tabs')).display !== 'none',
    }
  })
  let pass
  if (w === 390) pass = r.tab.some((t) => t.includes(tab)) && r.seg.includes(seg)
  else if (w === 768) pass = r.rail.some((t) => t.includes(seg))
  else pass = r.side.some((t) => t.includes(seg))
  out.push({ route, w, pass, ...r })
  console.log(`${pass ? 'ok ' : 'BAD'} ${route} @${w} tab=${r.tab.join('/')} seg=${r.seg.join('/')}(${r.segCount},${r.segClass}) rail=${r.rail.join('/')} side=${r.side.join('/')}`)
  await ctx.close()
}
// immersive routes have no tab bar
for (const r of ['meditate/session?demo=run', 'breath/session?demo=run']) {
  const { ctx, page } = await open(b, r, { width: 390 })
  const has = await page.evaluate(() => { const t = document.querySelector('.y-tabs'); return !!t && t.getClientRects().length > 0 })
  console.log(`${!has ? 'ok ' : 'BAD'} ${r} immersive: tab bar ${has ? 'shown' : 'hidden'}`)
  out.push({ route: r, w: 390, pass: !has, immersive: true })
  await ctx.close()
}
// running-session bar: one kind after another
const sess = []
{
  const { ctx, page } = await open(b, 'focus', { width: 390 })
  const bar = async () => (await page.locator('.sessbar').first().innerText().catch(() => '—')).replace(/\s+/g, ' ')
  const link = async () => page.locator('.sessbar a').first().getAttribute('href').catch(() => '—')
  await page.locator('main .btn.primary', { hasText: 'بدء تركيز' }).first().click(); await page.waitForTimeout(500)
  await go(page, 'home'); sess.push(['تركيز ثم الرئيسية', await bar(), await link()])
  await go(page, 'meditate'); const mtxt = await text(page); sess.push(['صفحة التأمل أثناء تركيز جارٍ', mtxt.match(/.{0,80}(جارية|جلسة تركيز|إيقاف).{0,60}/)?.[0] || mtxt.slice(0, 160), await page.locator('main .btn.primary').first().innerText().catch(() => '—')])
  sess.push(['زر التأمل أثناء التركيز', (await page.locator('main .btn.primary').first().isDisabled()) ? 'معطّل' : 'فعّال', (await page.locator('main .why, main [class*="why"]').allInnerTexts()).join(' | ').slice(0, 160)])
  await page.screenshot({ path: path.join(OUT, 'nav-meditate-during-focus.png') })
  await ctx.close()
}
{
  const { ctx, page } = await open(b, 'meditate', { width: 390 })
  const bar = async () => (await page.locator('.sessbar').first().innerText().catch(() => '—')).replace(/\s+/g, ' ')
  const link = async () => page.locator('.sessbar a').first().getAttribute('href').catch(() => '—')
  await page.locator('main .btn.primary').first().click(); await page.waitForTimeout(600)
  await go(page, 'tasks'); sess.push(['تأمل ثم المهام', await bar(), await link()])
  await page.screenshot({ path: path.join(OUT, 'nav-sessbar-meditate-tasks.png') })
  await go(page, 'breath'); sess.push(['زر التنفّس أثناء التأمل', (await page.locator('main .btn.primary').first().isDisabled()) ? 'معطّل' : 'فعّال', (await page.locator('main .why, main [class*="why"]').allInnerTexts()).join(' | ').slice(0, 160)])
  await go(page, 'focus'); sess.push(['زر التركيز أثناء التأمل', (await page.locator('main .btn.primary').first().isDisabled().catch(() => 'لا زر')) ? 'معطّل' : 'فعّال', (await text(page)).slice(0, 140)])
  const l = await link(); if (l && l !== '—') { await page.locator('.sessbar a').first().click(); await page.waitForTimeout(500); sess.push(['رابط الشريط', await page.evaluate(() => location.hash), ''] ) }
  await ctx.close()
}
{
  const { ctx, page } = await open(b, 'breath', { width: 390 })
  const bar = async () => (await page.locator('.sessbar').first().innerText().catch(() => '—')).replace(/\s+/g, ' ')
  await page.locator('main .btn.primary').first().click(); await page.waitForTimeout(600)
  await go(page, 'home'); sess.push(['تنفّس ثم الرئيسية', await bar(), await page.locator('.sessbar a').first().getAttribute('href').catch(() => '—')])
  await go(page, 'meditate'); sess.push(['زر التأمل أثناء التنفّس', (await page.locator('main .btn.primary').first().isDisabled()) ? 'معطّل' : 'فعّال', (await page.locator('main .why, main [class*="why"]').allInnerTexts()).join(' | ').slice(0, 160)])
  await ctx.close()
}
for (const s of sess) console.log('SESS', s.join(' · '))
save('nav.json', { out, sess })
await b.close()
