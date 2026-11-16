// The owner's four decisions of 2026-11-16, checked on the built mock (design/mock/dist/mock.html):
//  1 five breathing methods in the evidence order; a cyclic-sighing session through its three phases to
//    a whole cycle; no text says a breath hold is forbidden, temporary or waiting for a decision;
//  2 an outcome's domain set to «بلا مجال» and undone, the counts agreeing on home, the tree and the
//    review; «إظهار المجالات» off and on;
//  3 the day summary says when the two evening lines appear, before the day is closed;
//  4 the round button is «+» by default and opens the quick log; «اسأل» opens from the header and Ctrl+K.
// Usage: node design/mock/tools/review/decisions-round/verify.mjs [file]
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
const require = createRequire(import.meta.url)
const { chromium } = require('playwright-core')
const file = path.resolve(process.argv[2] || 'design/mock/dist/mock.html')
const exe = process.env.PW_CHROME || 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe'
const browser = await chromium.launch({ executablePath: exe })
const R = []
const pf = (name, ok, info = '') => { R.push({ name, ok: !!ok, info }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  · ' + info : ''}`) }
const strip = (s) => s.replace(/[\u2066-\u2069]/g, '').trim()

async function open(route, width = 1440, height = 900, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: opts.reduced ? 'reduce' : 'no-preference' })
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(e.message.slice(0, 200)))
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g/.test(m.text()) && !/ERR_/.test(m.text())) errs.push(m.text().slice(0, 200)) })
  if (opts.clock) await page.clock.install()
  await page.goto(pathToFileURL(file).href + '#' + route, { waitUntil: 'load' })
  await page.waitForFunction(() => !!window.__mock)
  await page.evaluate(() => window.__mock.set({ size: 'auto', toolbar: 'off', tall: false, pageState: 'normal', time: 'day', theme: 'dark' }))
  await page.waitForTimeout(opts.clock ? 0 : 300)
  return { ctx, page, errs }
}
const go = async (page, r) => { await page.evaluate((x) => window.__mock.go(x), r); await page.waitForTimeout(350) }
const text = (page) => page.evaluate(() => document.querySelector('main')?.innerText ?? document.body.innerText)

/* ---------- 1 breathing ---------- */
{
  const { ctx, page, errs } = await open('breath')
  const names = (await page.$$eval('.ss-prows [role="radio"]', (els) => els.map((e) => document.getElementById(e.getAttribute('aria-labelledby'))?.textContent ?? e.textContent))).map(strip)
  const want = ['التنفس الهادئ البطيء', 'التنهّد الدوري', 'الزفير الممتد', 'تمرين الصندوق', 'تنفس 4-7-8']
  pf('five methods in the evidence order', names.length === 5 && want.every((w, i) => names[i].startsWith(w)), names.join(' | '))
  const body = await text(page)
  pf('the cyclic-sighing card says its seconds are a guide', /الثواني إرشادية/.test(body) && /المرجع إيقاع المتنفّس/.test(body))
  pf('no ratio is given to the study on the page (review M-3)', /الشهيق الثاني أقصر من الأول، والزفير أطول من الشهيقين/.test(body) && !/الدراسة التقريبية|ربع الأول|1 : 0.25/.test(body))
  pf('the hold caution stays on the box and 4-7-8 cards', (body.match(/يتضمن حبساً للنفَس/g) || []).length >= 2)
  const ban = /الحبس ممنوع|منع الحبس|يُمنع الحبس|بلا حبس مؤقت|مراجعة أمان|ينتظر قرار|قرار الأمان/
  pf('no text on the breathing page says a hold is forbidden or waits', !ban.test(body))
  await go(page, 'index')
  pf('no index entry says a hold is forbidden or waits', !ban.test(await page.evaluate(() => document.body.innerText)))
  pf('breathing page: no errors', errs.length === 0, errs.slice(0, 2).join(' | '))
  await ctx.close()
}
{
  // a fake clock: the session runs 23 cycles of 13 s; the words follow the three phases
  const { ctx, page, errs } = await open('breath?method=cyclic-sigh', 1440, 900, { clock: true })
  await page.clock.runFor(500)
  await page.click('.ss-start .btn.primary')
  await page.clock.runFor(500)
  const word = () => page.evaluate(() => document.querySelector('.ss-phase b')?.textContent?.trim())
  const phase = () => page.evaluate(() => document.querySelector('.ss-phase')?.dataset.phase)
  const seen = []
  for (const t of [0, 4000, 1000]) { await page.clock.runFor(t); seen.push(`${await phase()}:${await word()}`) }
  pf('session: inhale → short inhale → exhale', seen[0] === 'inhale:شهيق' && seen[1] === 'inhale2:شهيق قصير' && seen[2] === 'exhale:زفير', seen.join(' · '))
  const meta = await page.evaluate(() => document.querySelector('.ss-runstats')?.textContent)
  pf('session: 23 cycles', /من\s*23/.test(meta ?? ''), meta)
  await page.clock.runFor(299_000 - 5_500 + 400)
  const after = await page.evaluate(() => document.body.innerText)
  pf('session ends by itself at the whole 23rd cycle (4:59) and asks the one question', /23 دورة كاملة/.test(after) && /4:59/.test(after) && /كيف الحال الآن/.test(after))
  pf('session: no errors', errs.length === 0, errs.slice(0, 2).join(' | '))
  await ctx.close()
}
{
  const { ctx, page } = await open('breath/session?demo=sigh', 390, 844, { reduced: true, clock: true })
  await page.clock.runFor(300)
  const st = await page.evaluate(() => {
    const p = document.querySelector('.ss-paced')
    return { on: p?.classList.contains('on'), word: document.querySelector('.ss-phase b')?.textContent?.trim(), count: document.querySelector('.ss-count')?.textContent }
  })
  pf('reduced motion: the orb rests, the phase word and count stay', st.on === false && st.word === 'شهيق قصير' && !!st.count, JSON.stringify(st))
  await ctx.close()
}

/* ---------- 2 domains ---------- */
async function counts(page) {
  await go(page, 'home')
  const home = await page.evaluate(() => {
    const card = [...document.querySelectorAll('.card')].find((c) => c.querySelector('h2')?.textContent?.trim() === 'المجالات')
    if (!card) return null
    return [...card.querySelectorAll('.domain')].map((a) => ({ t: a.querySelector('b').textContent, n: a.querySelector('.t-small').textContent }))
  })
  await go(page, 'goals?view=tree')
  const tree = await page.evaluate(() => [...document.querySelectorAll('.gl-domain')].map((s) => ({ t: s.querySelector('h2').textContent, nodes: [...s.querySelectorAll('.gl-node')].length })))
  await go(page, 'review')
  const review = await page.evaluate(() => {
    const ul = document.querySelector('.rv-domains')
    return { label: ul?.getAttribute('aria-label'), rows: [...(ul?.querySelectorAll('li') ?? [])].map((li) => li.textContent.trim()) }
  })
  const verdict = await page.evaluate(() => document.querySelector('#rv-verdict')?.textContent ?? '')
  return { home, tree, review, verdict }
}
const num = (s) => { const m = /(\d+) مخرج|مخرج واحد|مخرجان/.exec(s); return !m ? 0 : m[1] ? +m[1] : /واحد/.test(m[0]) ? 1 : 2 }
{
  const { ctx, page, errs } = await open('goals/O4')
  const before = await counts(page)
  pf('before: tree 12 outcomes in 4 domains', before.tree.length === 4 && before.tree.reduce((a, s) => a + s.nodes, 0) === 12, JSON.stringify(before.tree))
  await go(page, 'goals/O4')
  await page.click('button[aria-label^="تعديل المجال"]')
  await page.locator('.gl-ev-open .chip, .gl-ev-open button', { hasText: 'بلا مجال' }).first().click()
  await page.waitForTimeout(300)
  const pend = await page.evaluate(() => document.body.innerText)
  pf('O4 → «بلا مجال»: pending, in the log', /المجال/.test(pend) && /بلا مجال/.test(pend) && /معلّق/.test(pend))
  const mid = await counts(page)
  const none = mid.tree.find((s) => s.t === 'بلا مجال')
  pf('tree: a last «بلا مجال» group with O4, still 12', mid.tree.at(-1)?.t === 'بلا مجال' && none?.nodes === 1 && mid.tree.reduce((a, s) => a + s.nodes, 0) === 12, JSON.stringify(mid.tree))
  pf('home: «بلا مجال» row, the counts add to 12', mid.home?.at(-1)?.t === 'بلا مجال' && mid.home.reduce((a, r) => a + num(r.n), 0) === 12, JSON.stringify(mid.home))
  pf('review: a «بلا مجال» row with O4 late', mid.review.rows.at(-1)?.includes('بلا مجال') && /O4/.test(mid.review.rows.at(-1)), JSON.stringify(mid.review.rows))
  const homeCareer = mid.home.find((r) => r.t === 'المهني')
  pf('home and tree agree on المهني (3 after the move)', num(homeCareer.n) === 3 && mid.tree.find((s) => s.t === 'المهني').nodes === 3)
  // undo: «إلغاء التعديل» on the outcome's log
  await go(page, 'goals/O4')
  await page.click('button[aria-label^="إلغاء التعديل"][aria-label*="المجال"]')
  await page.waitForTimeout(300)
  const after = await counts(page)
  pf('after «إلغاء التعديل»: back to the four domains, same counts as before', JSON.stringify(after) === JSON.stringify(before), JSON.stringify(after.tree))
  // the toast's «تراجع» undoes it too
  await go(page, 'goals/O4')
  await page.click('button[aria-label^="تعديل المجال"]')
  await page.locator('.gl-ev-open .chip, .gl-ev-open button', { hasText: 'بلا مجال' }).first().click()
  await page.waitForTimeout(200)
  await page.locator('.toast button', { hasText: 'تراجع' }).first().click()
  await page.waitForTimeout(300)
  const viaToast = await counts(page)
  pf('the toast «تراجع» puts the domain back too', JSON.stringify(viaToast) === JSON.stringify(before))

  // «إظهار المجالات» off and on
  await go(page, 'settings?section=display')
  const sw = page.getByRole('switch', { name: 'إظهار المجالات' })
  pf('settings: «إظهار المجالات» on by default', (await sw.getAttribute('aria-checked')) === 'true')
  await sw.click(); await page.waitForTimeout(200)
  const off = await counts(page)
  pf('off: tree is one list of 12, no domain heads', off.tree.length === 1 && off.tree[0].t === 'المخرجات' && off.tree[0].nodes === 12, JSON.stringify(off.tree))
  pf('off: the home «المجالات» card is gone', off.home === null)
  pf('off: the review lists all 12 outcomes without domains (late · on track · not started)', off.review.label === 'مسار المخرجات' && off.review.rows.reduce((a, r) => a + num(r), 0) === 12 && off.review.rows.some((r) => /لم يبدأ/.test(r) && /O12/.test(r)), JSON.stringify(off.review.rows))
  pf('off: the review verdict names no domain (verdictPlain)', /بعض المخرجات/.test(off.verdict) && !/المجال/.test(off.verdict), off.verdict)
  await go(page, 'ask')
  const asks = await page.evaluate(() => [...document.querySelectorAll('.as-rq')].map((b) => b.textContent.trim()))
  pf('off: the ready questions of «اسأل» name no domain', asks.length === 4 && !asks.some((q) => /المجال/.test(q)) && asks.some((q) => /المخرجات المتأخرة/.test(q)), asks.join(' | '))
  await go(page, 'goals/O4')
  pf('off: the outcome page has no «المجال» field (review m-8)', (await page.locator('button[aria-label^="تعديل المجال"]').count()) === 0)
  // the last VISIBLE column stays when «المجال» is hidden (review m-3)
  await go(page, 'goals?view=table&table=outcomes')
  await page.locator('.gl-table-ctl summary, .gl-table-ctl [aria-expanded]').first().click(); await page.waitForTimeout(200)
  for (let i = 0; i < 20; i++) {
    const chip = page.locator('.gl-table-ctl .chip[aria-pressed="true"]:not([disabled])').first()
    if (!(await chip.count())) break
    await chip.click(); await page.waitForTimeout(80)
  }
  pf('off: the outcomes table keeps one visible column', (await page.evaluate(() => document.querySelectorAll('.gl-table th').length)) >= 1)
  await go(page, 'goals?view=table&table=outcomes')
  pf('off: the outcomes table offers no «المجال» column', !(await page.evaluate(() => [...document.querySelectorAll('th')].some((t) => t.textContent.trim() === 'المجال'))))
  await go(page, 'settings?section=display')
  await page.getByRole('switch', { name: 'إظهار المجالات' }).click(); await page.waitForTimeout(200)
  const on = await counts(page)
  pf('on again: as before', JSON.stringify(on) === JSON.stringify(before))
  await go(page, 'goals/O4')
  const field = await page.locator('.gl-ev', { has: page.locator('button[aria-label^="تعديل المجال"]') }).first().textContent().catch(() => '')
  pf('on again: the outcome page shows «المجال» with its saved value', /المجال/.test(field) && /المهني/.test(field), field)
  pf('on: the review verdict names its domain again', /المجال المهني/.test(on.verdict), on.verdict)
  pf('domains: no errors', errs.length === 0, errs.slice(0, 2).join(' | '))
  await ctx.close()
}

/* ---------- fix round: a complete session of each method adds 5 minutes to the week (review M-1) ---------- */
{
  const { ctx, page, errs } = await open('breath')
  const total = () => page.evaluate(() => +(/آخر 7 أيام: (\d+)/.exec(document.querySelector('.meta, header p')?.textContent ?? document.body.innerText)?.[1] ?? NaN))
  const adds = []
  for (const id of ['calm', 'cyclic-sigh', 'long-exhale', 'box', 'four-seven-eight']) {
    await go(page, `breath?method=${id}`)
    const before = await total()
    await go(page, 'breath/session?demo=checkin')
    await page.locator('.ss-answers button').first().click(); await page.waitForTimeout(350)
    adds.push(`${id}:${(await total()) - before}`)
  }
  pf('a complete session adds 5 minutes, for each of the five methods', adds.every((a) => a.endsWith(':5')), adds.join(' '))
  pf('weekly minutes: no errors', errs.length === 0, errs.slice(0, 2).join(' | '))
  await ctx.close()
}

/* ---------- fix round: a domain left empty says «لا مخرجات», never a pace word (review m-1) ---------- */
{
  const { ctx, page, errs } = await open('goals/O1')
  await page.click('button[aria-label^="تعديل المجال"]')
  await page.locator('.gl-ev-open .chip, .gl-ev-open button', { hasText: 'بلا مجال' }).first().click()
  await page.waitForTimeout(250)
  const c = await counts(page)
  const homeHealth = c.home.find((r) => r.t === 'الصحي')
  const treeHealth = await (async () => { await go(page, 'goals?view=tree'); return page.evaluate(() => document.querySelector('#gl-dom-health .t-small')?.textContent) })()
  const reviewHealth = c.review.rows.find((r) => r.startsWith('الصحي'))
  pf('empty «الصحي»: home, tree and review say «لا مخرجات», no pace word', homeHealth?.n === 'لا مخرجات' && treeHealth === 'لا مخرجات' && /لا مخرجات/.test(reviewHealth) && !/على/.test(homeHealth.n + treeHealth + reviewHealth), JSON.stringify({ homeHealth, treeHealth, reviewHealth }))
  pf('empty domain: home counts still add to 12', c.home.reduce((a, r) => a + num(r.n), 0) === 12)
  pf('empty domain: no errors', errs.length === 0, errs.slice(0, 2).join(' | '))
  await ctx.close()
}

/* ---------- 3 the day summary ---------- */
{
  const { ctx, page } = await open('home')
  await page.evaluate(() => window.__mock.set({ time: 'day' }))
  await page.waitForTimeout(300)
  const t = await page.evaluate(() => document.querySelector('.sum-ai')?.innerText ?? '')
  pf('before the close: the summary says when the evening lines appear', /رؤية المساء/.test(t) && /بعد إغلاق اليوم/.test(t), t.replace(/\n/g, ' / '))
  await page.evaluate(() => window.__mock.set({ time: 'evening' }))
  await page.waitForTimeout(300)
  const n = await page.evaluate(() => document.querySelectorAll('.sum-ai .btn, .sum-ai button').length)
  pf('no new button (only the consent one, before consent)', n <= 1, String(n))
  await ctx.close()
}

/* ---------- 4 the round button ---------- */
{
  const { ctx, page, errs } = await open('home', 390, 844)
  pf('default round button is «+»', (await page.getAttribute('.roundbtn', 'aria-label')) === 'تسجيل سريع')
  await page.click('.roundbtn'); await page.waitForTimeout(300)
  pf('«+» opens the quick-log sheet', await page.evaluate(() => /تسجيل سريع/.test(document.querySelector('.ov-sheet')?.textContent ?? '') && !document.querySelector('.ov-sheet.full')))
  await page.keyboard.press('Escape'); await page.waitForTimeout(250)
  await page.click('.conn-ask'); await page.waitForTimeout(300)
  pf('«اسأل» opens from the header', await page.evaluate(() => !!document.querySelector('.ov-sheet.full')))
  await page.keyboard.press('Escape'); await page.waitForTimeout(250)
  await page.keyboard.press('Control+k'); await page.waitForTimeout(300)
  pf('«اسأل» opens from Ctrl+K', await page.evaluate(() => !!document.querySelector('.ov-sheet.full')))
  await page.keyboard.press('Escape'); await page.waitForTimeout(250)
  const r = await page.evaluate(() => document.querySelector('.roundbtn').getBoundingClientRect())
  const a = await page.evaluate(() => document.querySelector('.conn-ask').getBoundingClientRect())
  pf('touch targets: round 66, header «اسأل» ≥ 44', r.width >= 44 && a.width >= 44 && a.height >= 44, `${r.width}×${r.height}, ${a.width}×${a.height}`)
  pf('round: no errors', errs.length === 0, errs.slice(0, 2).join(' | '))
  await ctx.close()
}
{
  // an old saved state (v1) held «اسأل»: the new default shows once
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const page = await ctx.newPage()
  await page.goto(pathToFileURL(file).href + '#home')
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('yawmi-mock-v1', JSON.stringify({ theme: 'light', round: 'ask', toolbar: 'off', size: 'auto' })) })
  await page.reload(); await page.waitForFunction(() => !!window.__mock)
  const s = await page.evaluate(() => window.__mock.get())
  pf('saved v1 state: theme kept, round back to «+»', s.theme === 'light' && s.round === 'plus', JSON.stringify({ theme: s.theme, round: s.round }))
  await ctx.close()
}

await browser.close()
const failed = R.filter((r) => !r.ok)
console.log(`\n${R.length - failed.length}/${R.length} passed`)
process.exit(failed.length ? 1 : 0)
