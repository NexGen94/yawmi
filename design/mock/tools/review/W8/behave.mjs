// W8 evidence script. Usage: node design/mock/tools/review/W8/behave.mjs  (reads design/mock/dist/mock.html)
import { pathToFileURL } from 'node:url'
import { chromium, EXE, FILE } from '../a11y/lib.mjs'
const b = await chromium.launch({ executablePath: EXE })
const out = []
const ok = (name, cond, extra = '') => { out.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  | ' + extra : ''}`) }
async function open(width, route, reduced = true) {
  const ctx = await b.newContext({ viewport: { width, height: width > 600 ? 900 : 844 }, reducedMotion: reduced ? 'reduce' : 'no-preference', colorScheme: 'light' })
  const p = await ctx.newPage()
  p.setDefaultTimeout(4000)
  const errs = []
  p.on('pageerror', (e) => errs.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()) })
  await p.goto(pathToFileURL(FILE).href + '#' + route); await p.waitForFunction(() => !!window.__mock)
  await p.evaluate(() => window.__mock.set({ size: 'auto', toolbar: 'off', pageState: 'normal', time: 'day', theme: 'light' }))
  await p.evaluate((r) => { location.hash = '#' + r }, route); await p.waitForTimeout(400)
  return { ctx, p, errs }
}
async function block(name, fn) {
  try { await fn() } catch (e) { ok(`${name} CRASHED`, false, e.message.split('\n')[0].slice(0, 160)) }
}
const dlg = (p) => p.getByRole('dialog', { name: 'الاختصارات' })

await block('م14', async () => {
  const { ctx, p, errs } = await open(390, 'home')
  ok('م14 absent on fresh load', (await p.locator('.inst').count()) === 0)
  await p.locator('.hcheck[aria-pressed="false"]').first().click(); await p.waitForTimeout(300)
  ok('م14 shown after first completion', (await p.locator('.inst').count()) === 1)
  await p.locator('.inst').getByRole('button', { name: 'ليس الآن' }).click(); await p.waitForTimeout(150)
  ok('م14 dismissed in one tap', (await p.locator('.inst').count()) === 0)
  ok('no page errors (home)', errs.length === 0, errs.join(' / ').slice(0, 200))
  await ctx.close()
})
await block('م11', async () => {
  for (const reduced of [true, false]) {
    const { ctx, p } = await open(390, 'home', reduced)
    await p.locator('.hcheck[aria-pressed="false"]').first().click()
    const has = await p.locator('.hrow.cele').count()
    const anim = await p.evaluate(() => { const s = document.querySelector('.hrow.cele .hcheck'); return s ? getComputedStyle(s, '::after').animationName + '/' + getComputedStyle(s, '::after').opacity : 'none' })
    ok(`م11 celebration class (reduced=${reduced})`, has === 1, `::after animation/opacity=${anim}`)
    await p.waitForTimeout(1500)
    ok(`م11 celebration ends (reduced=${reduced})`, (await p.locator('.hrow.cele').count()) === 0)
    await ctx.close()
  }
})
await block('م1', async () => {
  const { ctx, p } = await open(1440, 'habits')
  const t = await p.locator('.hmeta').first().innerText()
  ok('م1/م7 meta line on habits list', /بنسبة|جديدة/.test(t) && /لأجل/.test(t), t.replace(/\n/g, ' '))
  const words = await p.locator('.hstr').allInnerTexts()
  ok('م1 no blame words', !words.some((w) => /ضعيف|فاشل|سيئ/.test(w)), [...new Set(words.map((w) => w.replace(/\d+/, 'N')))].join(' | '))
  await p.evaluate(() => { location.hash = '#home' }); await p.waitForTimeout(400)
  ok('م1/م7 meta on home (1440)', (await p.locator('.hmeta').count()) > 0)
  await ctx.close()
})
await block('م13', async () => {
  const { ctx, p } = await open(1440, 'home')
  await p.keyboard.press('?'); await p.waitForTimeout(200)
  ok('م13 "?" opens the dialog', (await dlg(p).count()) === 1)
  ok('م13 lists the shortcuts', (await p.locator('.sc-body li').count()) >= 12, `rows=${await p.locator('.sc-body li').count()}`)
  await p.keyboard.press('Escape'); await p.waitForTimeout(150)
  ok('م13 Esc closes', (await dlg(p).count()) === 0)
  await p.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: '؟', bubbles: true }))); await p.waitForTimeout(200)
  ok('م13 Arabic question mark also opens it', (await dlg(p).count()) === 1)
  await p.keyboard.press('Escape'); await p.waitForTimeout(150)
  await p.getByRole('button', { name: /الاختصارات/ }).first().click(); await p.waitForTimeout(150)
  ok('م13 visible entry in the side panel opens it', (await dlg(p).count()) === 1)
  await p.keyboard.press('Escape')
  await p.evaluate(() => { location.hash = '#settings?section=device' }); await p.waitForTimeout(500)
  const toggled = await p.evaluate(() => { const sw = [...document.querySelectorAll('[role=switch]')].find((e) => /اختصارات الحرف الواحد/.test((e.getAttribute('aria-label') || '') + (e.closest('label,div')?.textContent || ''))); if (!sw) return 'no switch'; sw.click(); return sw.getAttribute('aria-checked') })
  await p.waitForTimeout(200)
  await p.keyboard.press('?'); await p.waitForTimeout(150)
  ok('م13 "?" is silent when single-key shortcuts are off (WCAG 2.1.4)', (await dlg(p).count()) === 0, `switch now ${toggled}`)
  await ctx.close()
})
await block('calendar', async () => {
  const { ctx, p, errs } = await open(1440, 'calendar?view=month')
  ok('calendar grid role + one tab stop', (await p.locator('[role=grid] [role=gridcell][tabindex="0"]').count()) === 1)
  const sel = () => p.evaluate(() => document.querySelector('[role=gridcell][aria-selected="true"]')?.getAttribute('data-iso'))
  const start = await sel()
  await p.locator('[role=gridcell][aria-selected="true"]').focus()
  await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(150)
  const left = await sel()
  await p.keyboard.press('ArrowRight'); await p.waitForTimeout(150); await p.keyboard.press('ArrowRight'); await p.waitForTimeout(150)
  const right = await sel()
  ok('RTL: ArrowLeft = next day, ArrowRight = previous', start === '2026-11-15' && left === '2026-11-16' && right === '2026-11-14', `${start} -> L ${left} -> R,R ${right}`)
  await p.keyboard.press('ArrowDown'); await p.waitForTimeout(150)
  ok('ArrowDown = +7 days', (await sel()) === '2026-11-21', await sel())
  await p.keyboard.press('Home'); await p.waitForTimeout(150)
  const home = await sel()
  await p.keyboard.press('End'); await p.waitForTimeout(150)
  const end = await sel()
  ok('Home/End = first/last of the row (Sunday at the right edge)', home === '2026-11-15' && end === '2026-11-21', `${home}..${end}`)
  await p.keyboard.press('PageDown'); await p.waitForTimeout(250)
  ok('PageDown = next month', (await sel()) === '2026-12-21', await sel())
  ok('focus stays on a cell after the month changed', await p.evaluate(() => document.activeElement?.getAttribute('role') === 'gridcell'))
  const label = await p.evaluate(() => document.activeElement?.getAttribute('aria-label'))
  ok('cell name: weekday, both dates, sentence', /جمادى|رجب/.test(label) && /:/.test(label), label)
  const before = await p.locator('.cal-hj').count()
  await p.getByRole('switch', { name: 'الهجري بجانب الميلادي' }).click(); await p.waitForTimeout(150)
  const after = await p.locator('.cal-hj').count()
  ok('Hijri switch hides Hijri in the cells', before > 0 && after === 0, `${before} -> ${after}`)
  await p.getByRole('switch', { name: 'الهجري بجانب الميلادي' }).click()
  for (const v of ['week', 'agenda']) { await p.evaluate((x) => { location.hash = '#calendar?view=' + x }, v); await p.waitForTimeout(350); ok(`view ${v} renders`, (await p.locator(v === 'agenda' ? '.cal-ag' : '[role=gridcell]').count()) > 0) }
  for (const st of ['empty', 'loading', 'error', 'offline']) {
    await p.evaluate((s) => window.__mock.set({ pageState: s }), st); await p.waitForTimeout(300)
    const txt = await p.evaluate(() => document.querySelector('main')?.innerText ?? '')
    const good = st === 'empty' ? /لا شيء مجدول بعد/.test(txt) : st === 'error' ? /تعذّر تحديث التقويم/.test(txt) : st === 'offline' ? /ما على هذا الجهاز/.test(txt) : (await p.locator('[aria-busy="true"]').count()) > 0
    ok(`calendar state ${st}`, good)
  }
  ok('no page errors (calendar)', errs.length === 0, errs.join(' / ').slice(0, 200))
  await ctx.close()
})
await block('م5', async () => {
  const { ctx, p } = await open(1440, 'habits')
  await p.getByRole('button', { name: 'يوم راحة' }).first().click(); await p.waitForTimeout(250)
  ok('م5 dialog says nothing counts against you', /لا يُحتسب شيء ضدّك/.test(await p.getByRole('dialog').innerText()))
  await p.getByRole('button', { name: 'تسجيل يوم راحة' }).click(); await p.waitForTimeout(350)
  const rest = await p.locator('.hrow[data-state="skipped"]').count()
  ok('م5 due habits became rest rows', rest > 0, `rows=${rest}`)
  await ctx.close()
})
await block('م8', async () => {
  const { ctx, p } = await open(390, 'habits/first')
  const t0 = Date.now()
  await p.getByRole('button', { name: 'الجسم' }).click()
  await p.getByRole('button', { name: /كوب ماء/ }).click()
  await p.getByRole('button', { name: '8:00 صباحاً' }).click()
  await p.getByRole('button', { name: 'إضافة العادة' }).click(); await p.waitForTimeout(600)
  ok('م8 first habit made in 4 taps', (await p.evaluate(() => location.hash)).startsWith('#habits') && !(await p.evaluate(() => location.hash)).includes('first'), `${Date.now() - t0}ms`)
  await ctx.close()
})
await block('م4', async () => {
  const { ctx, p } = await open(1440, 'habits/new')
  await p.getByRole('radio', { name: /مرات في الأسبوع/ }).click(); await p.waitForTimeout(200)
  ok('م4 weekly option selectable, stepper shows', (await p.getByRole('button', { name: 'أكثر بمرة' }).count()) === 1)
  await p.getByRole('button', { name: 'أكثر بمرة' }).click(); await p.waitForTimeout(100)
  ok('م4 stepper changes the count', /4 مرات في الأسبوع/.test(await p.locator('.hb-rh.week').innerText()), await p.locator('.hb-rh.week').innerText())
  await ctx.close()
})
await block('م6', async () => {
  const { ctx, p } = await open(1440, 'habits/english-min')
  ok('م6 year grid present', (await p.locator('.yg [role=grid]').count()) === 1)
  ok('م6 one tab stop', (await p.locator('.yg [role=gridcell][tabindex="0"]').count()) === 1)
  await p.locator('.yg [role=gridcell][tabindex="0"]').focus()
  const cur = () => p.evaluate(() => document.activeElement?.getAttribute('data-o'))
  const a = +(await cur()); await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(100); const b2 = +(await cur())
  ok('م6 RTL: ArrowLeft = next week (+7 days)', b2 - a === 7, `${b2 - a}`)
  await p.keyboard.press('ArrowDown'); await p.waitForTimeout(100)
  ok('م6 ArrowDown = next day', +(await cur()) - b2 === 1)
  await ctx.close()
})
await block('م9', async () => {
  const { ctx, p } = await open(1440, 'review')
  const n = await p.locator('.rt-lines [data-ai-line]').count()
  ok('م9 ritual shows three questions', (await p.locator('#rt-worked, #rt-stumbled, #rt-next').count()) === 3)
  ok('م9/م12 at most 2 AI lines', n >= 1 && n <= 2, `lines=${n}`)
  await p.locator('.rt-lines .ai-why').first().click()
  ok('م12 "why" shows the data source', /كيف حُسب|من أي بيانات/.test(await p.locator('.ai-from').first().innerText()))
  await p.locator('.rt-lines .ai-x').first().click(); await p.waitForTimeout(200)
  ok('م12 dismiss in one tap', (await p.locator('.rt-lines [data-ai-line]').count()) === n - 1)
  await ctx.close()
})
await block('م10', async () => {
  const { ctx, p } = await open(390, 'focus')
  ok('م10 breathe-first link before the session', (await p.getByRole('link', { name: 'تنفّس أولاً' }).count()) === 1)
  await ctx.close()
})
await block('fix-round', async () => {
  // 2: editor: advanced folded, three rhythm options clear the sticky save bar at 390
  { const { ctx, p } = await open(390, 'habits/new')
    ok('editor: «متقدّم» is folded by default', !(await p.locator('.hb-adv').isVisible()) && (await p.getByText('متقدّم', { exact: true }).count()) === 1)
    const weekly = await p.locator('.hb-rh-wrap').boundingBox(); const dock = await p.locator('[data-dock]').boundingBox()
    ok('editor 390: the weekly option sits above the sticky save bar', weekly && dock && weekly.y + weekly.height <= dock.y + 1, `weekly bottom ${Math.round(weekly.y + weekly.height)} vs dock top ${Math.round(dock.y)}`)
    await p.getByText('متقدّم', { exact: true }).click(); await p.waitForTimeout(150)
    ok('editor: «متقدّم» opens the old period/target/schedule controls', (await p.locator('.hb-adv').isVisible()) && /كم مرة في الفترة/.test(await p.locator('.hb-adv').innerText()))
    await ctx.close() }
  // 3: calendar 390: today pill state, visible words for the selected day, kbd-wrapped key names
  { const { ctx, p } = await open(390, 'calendar?view=week')
    ok('calendar: «اليوم» pill is pressed (not greyed) on today', (await p.getByRole('button', { name: 'اليوم', pressed: true }).count()) === 1)
    ok('calendar 390: visible sentence for the selected day', /عادة/.test(await p.locator('.cal-sel').innerText()), (await p.locator('.cal-sel').innerText()).slice(0, 80))
    await ctx.close() }
  { const { ctx, p } = await open(1440, 'calendar?view=month')
    ok('calendar: key names are in <kbd>', (await p.locator('.cal-keys kbd').count()) >= 4)
    await ctx.close() }
  // 4: shortcuts: sequences read right-to-left, scroll cue present
  { const { ctx, p } = await open(1440, 'home')
    await p.keyboard.press('?'); await p.waitForTimeout(300)
    const row = p.locator('.sc-body li', { hasText: 'الرئيسية' }).first()
    const ks = await row.locator('kbd').all(); const a = await ks[0].boundingBox(); const b = await ks[1].boundingBox()
    ok('shortcuts: «G ثم H» has G at the start (right) edge', a.x > b.x, `G.x=${Math.round(a.x)} H.x=${Math.round(b.x)}`)
    ok('shortcuts: scroll cue shown while the list overflows', (await p.locator('.sc-cue').count()) === 1)
    await ctx.close() }
  // 5, 6: install button name, visible «إخفاء»
  { const { ctx, p } = await open(390, 'home')
    await p.locator('.hcheck[aria-pressed="false"]').first().click(); await p.waitForTimeout(300)
    ok('install card: «كيف أثبّت؟» (the mock explains, the real build uses beforeinstallprompt)', (await p.locator('.inst').getByRole('button', { name: 'كيف أثبّت؟' }).count()) === 1)
    await ctx.close() }
  { const { ctx, p } = await open(1440, 'review')
    ok('AI line: the word «إخفاء» is visible beside the ✕', /إخفاء/.test(await p.locator('.rt-lines .ai-x').first().innerText()))
    const bb = await p.locator('.rt-lines .ai-x').first().boundingBox()
    ok('AI line: hide target is at least 44px tall', bb.height >= 43.5, String(Math.round(bb.height)))
    await ctx.close() }
  // 8: no punishing red for «behind»
  { const { ctx, p } = await open(1440, 'goals')
    const late = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--late').trim())
    const err = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--err').trim())
    ok('«خلف الوتيرة» uses a neutral token; coral is kept for real errors only', late !== err && !/^#(ff9a82|b83d24)$/i.test(late) && !/^var\(--sb-coral/.test(late), `--late=${late}`)
    ok('the pace word is «خلف الوتيرة» (no «متأخر» pill)', /خلف الوتيرة/.test(await p.locator('main').innerText()))
    await ctx.close() }
  // 9: year grid: keyboard hint only for fine pointers
  { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: true, isMobile: false })
    const p = await ctx.newPage(); await p.goto(pathToFileURL(FILE).href + '#habits/english-min'); await p.waitForFunction(() => !!window.__mock)
    await p.evaluate(() => window.__mock.set({ size: 'auto', toolbar: 'off' })); await p.waitForTimeout(400)
    const fine = await p.evaluate(() => matchMedia('(pointer: fine)').matches)
    const vis = await p.evaluate(() => getComputedStyle(document.querySelector('.yg-keys')).display)
    ok('year grid: the keyboard hint follows (pointer: fine)', (fine && vis === 'block') || (!fine && vis === 'none'), `fine=${fine} display=${vis}`)
    await ctx.close() }
})
await block('fix-round-2', async () => {
  { const { ctx, p } = await open(390, 'calendar?view=week')
    const s = await p.locator('.cal-sel').innerText()
    ok('A: selected-day sentence separates Hijri with a space and parentheses', s.includes(' (') && /[(][0-9]+ [^)]+[)]:/.test(s) && !s.includes('نوفمبر5'), s.slice(0, 60))
    const bb = await p.locator('.cal-tools .chip').boundingBox()
    ok('G: «اليوم» chip is at least 44px tall', bb.height >= 43.5, `${Math.round(bb.width)}x${Math.round(bb.height)}`)
    await ctx.close() }
  { const { ctx, p } = await open(390, 'home')
    await p.locator('.hcheck[aria-pressed="false"]').first().click(); await p.waitForTimeout(300)
    await p.locator('.inst').getByRole('button', { name: 'كيف أثبّت؟' }).click(); await p.waitForTimeout(150)
    ok('B: the install steps open inside the card and the card stays', (await p.locator('.inst .inst-steps li').count()) === 3 && (await p.locator('.inst').count()) === 1)
    ok('E: no gendered «أحسنت» in the card', !/أحسنت/.test(await p.locator('.inst').innerText()))
    await p.locator('.inst').getByRole('button', { name: 'ليس الآن' }).click(); await p.waitForTimeout(150)
    ok('B: «ليس الآن» closes it', (await p.locator('.inst').count()) === 0)
    await ctx.close() }
  { const { ctx, p } = await open(390, 'habits/new')
    await p.getByRole('radio', { name: /مرات في الأسبوع/ }).click(); await p.waitForTimeout(200)
    const plus = await p.getByRole('button', { name: 'أكثر بمرة' }).boundingBox(); const dock = await p.locator('[data-dock]').boundingBox()
    ok('weekly stepper at 390 is not covered by the save bar at first scroll', plus.y + plus.height <= dock.y + 1, `plus bottom ${Math.round(plus.y + plus.height)} vs dock top ${Math.round(dock.y)}`)
    const live = await p.locator('.hb-step .n').getAttribute('aria-live')
    ok('weekly stepper value is announced politely', live === 'polite')
    await p.getByRole('button', { name: 'أقل بمرة' }).click(); await p.getByRole('button', { name: 'أقل بمرة' }).click(); await p.waitForTimeout(150)
    ok('F: 1 time reads «مرة واحدة في الأسبوع», not «1 مرات»', /مرة واحدة في الأسبوع/.test(await p.locator('.hb-rh.week').innerText()))
    await ctx.close() }
  { const { ctx, p } = await open(1440, 'goals/g-o4-1')
    const txt = await p.locator('main').innerText()
    ok('D: no «متأخر عن المطلوب» for the pace (it says «خلف الوتيرة»)', !/متأخر عن المطلوب/.test(txt))
    await ctx.close() }
  { const { ctx, p } = await open(1440, 'habits?status=late')
    ok('D: the habit status filter says «قيد الاستحقاق», not «متأخرة»', /قيد الاستحقاق/.test(await p.locator('main').innerText()) && !/متأخرة/.test(await p.locator('main').innerText()))
    await ctx.close() }
  { const { ctx, p } = await open(1440, 'tasks?new=1')
    const ph = await p.locator('input[type=search]').first().getAttribute('placeholder')
    ok('C: the goal search placeholder has no O-code', !/O\d/.test(ph || ''), ph || '')
    await ctx.close() }
})
console.log(out.join('\n'))
await b.close()
