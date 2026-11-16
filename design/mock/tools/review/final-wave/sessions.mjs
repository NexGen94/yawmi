// Final review wave · م1: one session at a time. For each ordered pair (A running, then B asked for):
//  1. B's page shows the busy banner, its start is disabled with the «… معطّل حتى تُنهى الجلسة الجارية» line;
//  2. a forced start of B (the store, as a link or a demo entry would) is refused: the shell bar still
//     holds A, B's run is not created, and the toast says «جلسة جارية الآن. تُنهى أولاً.»;
//  3. when A is the meditation: no scheduled stroke was cancelled or replaced (its bells stay its own)
//     and none was added by B (breathing's tone is off by default).
// node design/mock/tools/review/final-wave/sessions.mjs [--file …]  → shots/review-final-wave/sessions.json
import { launch, open, go, toasts, save } from './lib.mjs'
const b = await launch()
const KINDS = ['meditate', 'breath', 'focus']
const PAGE = { meditate: 'meditate', breath: 'breath', focus: 'focus' }
const START_TEXT = { meditate: /^بدء التأمل/, breath: /^بدء$/, focus: /^بدء تركيز/ }
const results = []
async function startA(page, kind) {
  await go(page, PAGE[kind])
  await page.locator('main .btn.primary', { hasText: START_TEXT[kind] }).first().click()
  await page.waitForTimeout(500)
}
for (const a of KINDS) for (const bk of KINDS) {
  if (a === bk) continue
  const checks = []
  const ok = (name, cond, ev = '') => checks.push({ name, pass: !!cond, ev: String(ev).slice(0, 200) })
  const { ctx, page, errs } = await open(b, PAGE[a], { width: 390, reduced: true })
  // count the meditation strokes on the audio clock: starts placed, and explicit early stops (cancel)
  await page.evaluate(() => {
    const P = OscillatorNode.prototype; const s = P.start; const st = P.stop
    window.__starts = 0; window.__cancels = 0
    P.start = function () { window.__starts++; return s.apply(this, arguments) }
    P.stop = function () { if (!arguments.length) window.__cancels++; return st.apply(this, arguments) }
  })
  await startA(page, a)
  const starts0 = await page.evaluate(() => window.__starts)
  // B's page: banner, disabled start, why
  await go(page, PAGE[bk])
  const hash = await page.evaluate(() => location.hash)
  const startBtn = page.locator('main .btn.primary', { hasText: START_TEXT[bk] }).first()
  const disabled = await startBtn.isDisabled().catch(() => null)
  const banner = await page.locator('main .banner').allInnerTexts()
  const why = await page.locator('main .why').allInnerTexts()
  ok(`${bk}: the page stays (no redirect into a session)`, hash === '#' + PAGE[bk], hash)
  ok(`${bk}: «بدء» disabled`, disabled === true, disabled)
  ok(`${bk}: banner «جلسة جارية الآن. تُنهى أولاً.»`, banner.some((t) => t.includes('جلسة جارية الآن. تُنهى أولاً.')), banner.join(' | '))
  ok(`${bk}: why line`, why.some((t) => /معطّل حتى تُنهى الجلسة الجارية/.test(t)), why.join(' | '))
  if (bk === 'focus') {
    const favs = await page.locator('main .ss-fav-chip').evaluateAll((els) => els.map((e) => e.disabled))
    ok('focus: favourites disabled', favs.length > 0 && favs.every(Boolean), JSON.stringify(favs))
  }
  // a forced start (a link or a demo entry): the session pages' demo entries call the store directly
  const demo = { breath: 'breath/session?demo=run', focus: 'focus/session?demo=run', meditate: 'meditate/session?demo=run' }[bk]
  await go(page, demo)
  await page.waitForTimeout(400)
  const t = await toasts(page)
  ok(`${bk}: forced start refused with the toast`, t.some((x) => x.includes('جلسة جارية الآن. تُنهى أولاً.')), t.join(' | '))
  // the shell bar: read it from the visible bar text
  await go(page, PAGE[bk])
  const barText = (await page.locator('.sessbar').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') + ' ' + e.innerText))).join(' | ')
  const word = { meditate: 'تأمل', breath: 'تنفّس', focus: 'تركيز' }
  ok(`shell bar still shows ${a}`, barText.includes(word[a]) && !(barText.includes(word[bk]) && !barText.includes(word[a])), barText || '(no bar text found)')
  if (a === 'meditate') {
    const cancels = await page.evaluate(() => window.__cancels)
    const starts = await page.evaluate(() => window.__starts)
    ok('meditation strokes not cancelled', cancels === 0, `cancels=${cancels}`)
    ok('no stroke added by the refused start', starts === starts0, `starts ${starts0} → ${starts}`)
  }
  // ending A frees B: end the running A from its page, then B's start is enabled again
  ok('no page errors', errs.length === 0, errs.join(' | '))
  const pass = checks.every((c) => c.pass)
  results.push({ pair: `${a} → ${bk}`, pass, checks })
  console.log(`${pass ? 'PASS' : 'FAIL'} ${a} → ${bk}`)
  for (const c of checks) console.log(`   ${c.pass ? '✓' : '✗'} ${c.name} · ${c.ev}`)
  await ctx.close()
}
save('sessions.json', results)
console.log(`${results.filter((r) => r.pass).length}/${results.length} pairs pass`)
await b.close()
