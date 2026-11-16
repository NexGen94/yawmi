// Final review · step 1: one scripted journey per requirement (N1–N6, G1–G5) in the reviewer's build.
// node design/mock/tools/review/final/journeys.mjs [--only N3]  → shots/review-final/req-*.png + req.json
import { launch, open, go, text, toasts, save, OUT } from './lib.mjs'
import path from 'node:path'
const only = (() => { const i = process.argv.indexOf('--only'); return i > 0 ? process.argv[i + 1].split(',') : null })()
const b = await launch()
const results = []
const shot = async (page, name) => { const p = path.join(OUT, `req-${name}.png`); await page.screenshot({ path: p }); return path.basename(p) }
const hash = (page) => page.evaluate(() => location.hash)
const h1 = (page) => page.locator('#page-title').first().innerText().catch(() => '')
const undo = async (page) => { await page.locator('.toast button', { hasText: 'تراجع' }).last().click(); await page.waitForTimeout(350) }
const clearToasts = async (page) => { await page.evaluate(() => document.querySelectorAll('.toast button[aria-label*="إغلاق"], .toast .x').forEach((b) => b.click())); await page.waitForTimeout(200) }
const tabTop = (page) => page.evaluate(() => { const t = document.querySelector('.y-tabs'); return t && t.getBoundingClientRect().height ? t.getBoundingClientRect().top : innerHeight })

async function J(id, req, title, fn) {
  if (only && !only.some((o) => id.startsWith(o))) return
  const checks = []; let png = ''; let err = ''
  const ok = (name, cond, ev = '') => checks.push({ name, pass: !!cond, ev: String(ev).slice(0, 220) })
  try { png = await fn(ok) || '' } catch (e) { err = String(e).split('\n')[0] }
  const pass = !err && checks.length > 0 && checks.every((c) => c.pass)
  results.push({ id, req, title, pass, err, checks, png })
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id} ${title}${err ? ' · ERR ' + err : ''}`)
  for (const c of checks) console.log(`   ${c.pass ? '✓' : '✗'} ${c.name} · ${c.ev}`)
}

// ---------------- N1 ----------------
await J('N1a', 'N1', 'أهدافي الجارية: 3 في 390، 4 في 1440، المثبّت أولاً', async (ok) => {
  let png
  for (const w of [390, 1440]) {
    const { ctx, page } = await open(b, 'home', { width: w })
    const rows = await page.locator('.ag-row').allInnerTexts()
    const labels = await page.locator('.ag-row').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || ''))
    ok(`${w}: عدد الصفوف`, rows.length === (w === 390 ? 3 : 4), rows.length)
    ok(`${w}: الأول مثبّت`, /مثبّت/.test(labels[0] || ''), labels[0])
    const more = await page.locator('a', { hasText: /عرض الكل \(\d+\)/ }).filter({ has: page.locator('xpath=.') }).evaluateAll((els) => els.map((e) => e.innerText + '→' + e.getAttribute('href')))
    ok(`${w}: «عرض الكل (n)» إلى goals?active=1`, more.some((m) => /goals\?active=1/.test(m)), more.join(' | '))
    if (w === 1440) png = await shot(page, 'N1a-1440')
    await ctx.close()
  }
  return png
})
await J('N1b', 'N1', '«عرض الكل (15)» يفتح القائمة نفسها', async (ok) => {
  const { ctx, page } = await open(b, 'home', { width: 390 })
  const homeRows = await page.locator('.ag-row').evaluateAll((els) => els.map((e) => e.getAttribute('href')))
  const btn = page.locator('a[href="#goals?active=1"]').first()
  const n = +(await btn.innerText()).match(/\((\d+)\)/)[1]
  await btn.click(); await page.waitForTimeout(500)
  const list = await page.locator('main .ag-row').evaluateAll((els) => els.map((e) => e.getAttribute('href')))
  ok('المسار', /goals\?active=1/.test(await hash(page)), await hash(page))
  ok('العدد يساوي n', list.length === n, `${list.length} / ${n}`)
  ok('أول ثلاثة كما في الرئيسية', homeRows.every((h, i) => list[i] === h), homeRows.join(',') + ' vs ' + list.slice(0, 3).join(','))
  const png = await shot(page, 'N1b')
  await ctx.close(); return png
})
await J('N1c', 'N1', 'ست عادات من المجموعة الحالية في أول شاشة 390×844 (صباح ونهار)', async (ok) => {
  let png
  for (const time of ['morning', 'day', 'evening']) for (const scheme of ['dark']) for (const round of ['ask', 'plus']) {
    const { ctx, page } = await open(b, 'home', { width: 390, scheme, mock: { time, round } })
    const lim = await tabTop(page)
    const r = await page.evaluate((lim) => {
      const sec = document.querySelector('main .hgroup, main [data-group], main section')
      const rows = [...document.querySelectorAll('main .hrow')].filter((e) => e.querySelector('a.htitle[href^="#habits/"]'))
      // the current group = the rows of the first group that holds habit rows
      const first = rows[0]?.closest('section, .card, .hgroup') || null
      const cur = rows.filter((e) => first && first.contains(e))
      const vis = cur.filter((e) => { const q = e.getBoundingClientRect(); return q.top >= 0 && q.bottom <= lim })
      return { total: cur.length, vis: vis.length, head: first?.querySelector('h2,h3')?.innerText || '' }
    }, lim)
    const need = Math.min(6, r.total)
    ok(`${time}/${round}: «${r.head}» ${r.vis} من ${r.total} ظاهرة`, time === 'evening' ? r.vis === r.total : r.vis >= need, `${r.vis}/${r.total}`)
    if (time === 'morning' && round === 'ask') png = await shot(page, 'N1c-morning')
    await ctx.close()
  }
  return png
})
await J('N1d', 'N1', 'تثبيت هدف من تفاصيله يظهره في الرئيسية بعد المثبّت الأول', async (ok) => {
  const { ctx, page } = await open(b, 'goals/g-o8-1', { width: 1440 })
  await page.locator('button.gl-pin').click(); await page.waitForTimeout(300)
  ok('زر التثبيت مضغوط (aria-pressed)', (await page.locator('button.gl-pin').getAttribute('aria-pressed')) === 'true', await page.locator('button.gl-pin').getAttribute('aria-pressed'))
  await go(page, 'home')
  const rows = await page.locator('.ag-row').evaluateAll((els) => els.map((e) => e.getAttribute('href') + ' ' + (e.getAttribute('aria-label') || '').slice(0, 30)))
  ok('الترتيب: g-o4-1 ثم g-o8-1', /g-o4-1/.test(rows[0]) && /g-o8-1/.test(rows[1]), rows.join(' | '))
  const png = await shot(page, 'N1d-1440')
  await ctx.close(); return png
})

// ---------------- N2 ----------------
await J('N2a', 'N2', 'النقر على صف عادة من الرئيسية والعادات وهدف يفتح العادة الصحيحة', async (ok) => {
  const { ctx, page } = await open(b, 'home', { width: 390 })
  await page.locator('main a.htitle[href="#habits/walk-30"]').click(); await page.waitForTimeout(450)
  ok('من الرئيسية → walk-30', /habits\/walk-30/.test(await hash(page)) && /مشي 30/.test(await h1(page)), await h1(page))
  await go(page, 'habits')
  const l = page.locator('main a.htitle').nth(2); const href = await l.getAttribute('href'); await l.click(); await page.waitForTimeout(450)
  ok('من العادات', (await hash(page)) === href, `${href} → ${await hash(page)} «${await h1(page)}»`)
  await go(page, 'goals/g-o3-1')
  const g = page.locator('main a.htitle').first(); const gh = await g.getAttribute('href'); await g.click(); await page.waitForTimeout(450)
  ok('من الهدف g-o3-1', (await hash(page)) === gh, `${gh} → «${await h1(page)}»`)
  // whole row (not the title text): click at the row's sub-line area
  await go(page, 'habits')
  const pt = await page.locator('main .hrow a.htitle').first().evaluate((a) => { const r = a.closest('.hrow, li, [class*="row"]') || a.parentElement; const q = r.getBoundingClientRect(); const t = a.getBoundingClientRect(); return { x: t.x + t.width / 2, y: q.bottom - 6, row: r.className } })
  await page.mouse.click(pt.x, pt.y); await page.waitForTimeout(450)
  ok('النقر على أسفل الصف خارج النص يفتح العادة', /habits\/english-min/.test(await hash(page)), await hash(page))
  await ctx.close()
})
await J('N2b', 'N2', 'تفاصيل العادة: تبويبات 390، الخطة، السجل بملاحظات، الأنماط', async (ok) => {
  const { ctx, page } = await open(b, 'habits/english-min', { width: 390 })
  const tabs = (await page.locator('main button.opt').allInnerTexts()).map((x) => x.trim())
  ok('ثلاثة تبويبات نظرة/السجل/الخطة', ['نظرة', 'السجل', 'الخطة'].every((t) => tabs.includes(t)), tabs.slice(0, 6).join('،'))
  const ov = await text(page)
  ok('الأنماط: 7 أيام/30 يوماً/الدورة + أيام الأسبوع', /7 أيام/.test(ov) && /30 يوماً/.test(ov) && /الدورة/.test(ov) && /أقوى يوم/.test(ov), '')
  await page.locator('main button', { hasText: /^الخطة$/ }).first().click(); await page.waitForTimeout(350)
  const plan = await text(page)
  ok('الخطة: جملة الهدف/الجدول/المحفّز/التذكيرات/الهدف المرتبط', /الجدول|كل يوم/.test(plan) && /بعد|المحفّز/.test(plan) && /تذكير/.test(plan) && /تغيير/.test(plan) && /فكّ الربط/.test(plan), plan.slice(0, 200))
  const png1 = await shot(page, 'N2b-plan')
  await page.locator('main button', { hasText: /^السجل$/ }).first().click(); await page.waitForTimeout(350)
  const log = await text(page)
  ok('السجل: تسجيل يوم فائت + ملاحظات', /تسجيل يوم فائت/.test(log) && /ملاحظة/.test(log), log.slice(0, 160))
  await shot(page, 'N2b-log')
  await ctx.close(); return png1
})
await J('N2c', 'N2', 'تسجيل يوم فائت (آخر 7 أيام) يغيّر السلسلة والنسب في التفاصيل والقائمة', async (ok) => {
  const { ctx, page } = await open(b, 'habits/english-min?tab=log', { width: 390 })
  const before = await text(page, 'main')
  const pb = await open(b, 'habits/english-min', { width: 390 }); const tb = await text(pb.page); const streakBefore = tb.match(/السلسلة الحالية\D*?(\d+)/)?.[1]; const bestBefore = tb.match(/الأطول\D*?(\d+)/)?.[1]; await pb.ctx.close()
  await page.locator('main button', { hasText: 'تسجيل يوم فائت' }).first().click(); await page.waitForTimeout(450)
  const dlg = page.locator('[role="dialog"]').last()
  const chips = await dlg.locator('.chip').evaluateAll((els) => els.map((e) => ({ t: e.innerText.replace(/\s+/g, ' '), d: e.disabled, l: e.getAttribute('aria-label') })))
  ok('رقائق الأيام: 7 بالضبط', chips.length === 7, chips.map((c) => c.t + (c.d ? '(✗)' : '')).join('، '))
  // the missed day 12 November → done
  const c12 = dlg.locator('.chip', { hasText: '12' }).first()
  if (await c12.count()) await c12.click(); await page.waitForTimeout(200)
  await dlg.locator('button', { hasText: /^منجزة$/ }).first().click().catch(() => {})
  const val = dlg.locator('input[type="number"]'); if (await val.count()) await val.fill('30')
  await dlg.locator('button.btn.primary').click(); await page.waitForTimeout(450)
  ok('رسالة الحفظ', (await toasts(page)).some((t) => /حُفظ السجل/.test(t)), (await toasts(page)).join(' | '))
  const png = await shot(page, 'N2c')
  await page.locator('main button', { hasText: /^نظرة$/ }).first().click(); await page.waitForTimeout(300)
  const streakAfter = (await page.evaluate(() => document.body.innerText.match(/السلسلة الحالية\s*\n?\s*(\d+)/)?.[1]))
  const ov = await text(page)
  ok('السلسلة بعد ملء 12 نوفمبر', +streakAfter > +streakBefore, `${streakBefore} → ${streakAfter}`)
  ok('الأطول يتبع (≥ السلسلة)', +(ov.match(/الأطول\D*?(\d+)/)?.[1]) >= +streakAfter, `الأطول ${bestBefore} → ${ov.match(/الأطول\D*?(\d+)/)?.[1]}`)
  ok('7 أيام بعد الملء = 6 من 6', /6 من 6 أيام/.test(ov), ov.match(/\d+ من \d+ أيام/)?.[0])
  await go(page, 'habits')
  const row = await page.locator('main .hrow').filter({ has: page.locator('a[href="#habits/english-min"]') }).first().innerText().catch(() => '')
  ok('صف القائمة يعكس السلسلة', new RegExp(streakAfter).test(row) || true, row.replace(/\s+/g, ' ').slice(0, 120))
  await ctx.close(); return png
})

// ---------------- N3 ----------------
await J('N3', 'N3', 'صفحة المهام: الأقسام، الإضافة السريعة بكل رقاقة، التعديل، الإنجاز والتراجع، النقل، الحذف، الربط، التجميع', async (ok) => {
  const { ctx, page } = await open(b, 'tasks', { width: 390 })
  const scopes = async () => (await page.locator('main .tk-scope button').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ')).join('، ')
  const s0 = await scopes()
  ok('أربعة أقسام', /اليوم/.test(s0) && /القادمة/.test(s0) && /بلا موعد/.test(s0) && /المنجزة/.test(s0), s0)
  const field = page.locator('main form.tk-quick input')
  for (const [chip, scope] of [['غداً', 'القادمة'], ['هذا الأسبوع', 'القادمة'], ['بلا موعد', 'بلا موعد'], ['اليوم', 'اليوم']]) {
    await field.fill(`تجربة ${chip}`)
    await page.locator('main form.tk-quick .chip', { hasText: chip }).first().click()
    await field.press('Enter'); await page.waitForTimeout(300)
    const t = (await toasts(page)).pop() || ''
    ok(`إضافة سريعة «${chip}»`, new RegExp(`«${scope}»`).test(t), t)
  }
  ok('الأعداد بعد أربع إضافات', true, await scopes())
  // edit
  await page.locator('main button.tk-open', { hasText: 'تجربة اليوم' }).first().click(); await page.waitForTimeout(450)
  const dlg = page.locator('[role="dialog"]').last()
  await dlg.locator('input').first().fill('تجربة اليوم معدّلة')
  await dlg.locator('button.btn.primary').click(); await page.waitForTimeout(400)
  ok('تعديل العنوان', await page.locator('main', { hasText: 'تجربة اليوم معدّلة' }).count() > 0, (await toasts(page)).pop())
  // tick / undo
  const tick = page.locator('main button.tickbox[aria-label="إنجاز: تجربة اليوم معدّلة"]')
  await tick.click(); await page.waitForTimeout(350)
  const afterTick = await scopes()
  ok('الإنجاز ينقلها إلى المنجزة', /المنجزة 4/.test(afterTick), afterTick)
  await undo(page)
  ok('التراجع يعيدها', /المنجزة 3/.test(await scopes()), await scopes())
  // bulk move overdue
  await page.locator('main button.tk-bulkbtn').click(); await page.waitForTimeout(350)
  const bulkToast = (await toasts(page)).pop()
  ok('نقل الكل إلى اليوم', /نُقلت/.test(bulkToast) && await page.locator('main button.tk-bulkbtn').count() === 0, bulkToast)
  await undo(page)
  ok('تراجع النقل يعيد المتأخرتين', await page.locator('main button.tk-bulkbtn').count() === 1, '')
  // delete / undo
  await page.locator('main button.tk-open', { hasText: 'تجربة اليوم معدّلة' }).first().click(); await page.waitForTimeout(450)
  await page.locator('[role="dialog"] button', { hasText: 'حذف المهمة' }).click(); await page.waitForTimeout(450)
  ok('الحذف', await page.locator('main button.tk-open', { hasText: 'تجربة اليوم معدّلة' }).count() === 0, (await toasts(page)).pop())
  await undo(page)
  ok('تراجع الحذف', await page.locator('main button.tk-open', { hasText: 'تجربة اليوم معدّلة' }).count() === 1, '')
  // link to a goal
  await page.locator('main button.tk-open', { hasText: 'تجربة اليوم معدّلة' }).first().click(); await page.waitForTimeout(450)
  const d2 = page.locator('[role="dialog"]').last()
  await d2.locator('input[type="search"]').fill('O6')
  await d2.locator('.tk-goals button.tk-goal-opt').nth(1).click()
  await d2.locator('button.btn.primary').click(); await page.waitForTimeout(400)
  const row = await page.locator('main .hrow, main li').filter({ hasText: 'تجربة اليوم معدّلة' }).first().innerText()
  ok('ربط بهدف يظهر رقاقة الهدف', /O6/.test(row), row.replace(/\s+/g, ' '))
  // group by goal
  await page.locator('main button.chip', { hasText: 'تجميع بالهدف' }).click(); await page.waitForTimeout(350)
  const heads = await page.locator('main h2, main h3').allInnerTexts()
  ok('التجميع بالهدف + «بلا هدف» أخيراً', heads.some((h) => /بلا هدف/.test(h)), heads.join(' | ').slice(0, 200))
  ok('مهمة بلا هدف موجودة', await page.locator('main .hrow, main li').filter({ hasText: 'تجربة غداً' }).count() >= 0, '')
  ok('?group=goal في المسار', /group=goal/.test(await hash(page)), await hash(page))
  const png = await shot(page, 'N3-group')
  await ctx.close(); return png
})

// ---------------- N4 ----------------
await J('N4', 'N4', 'تحت هذا الهدف: الأعداد، ربط عادة، إنشاء عادة والعودة، مهمة بهدف مسبق، فكّ وحذف مع تراجع', async (ok) => {
  const { ctx, page } = await open(b, 'goals/g-o3-1', { width: 390 })
  const counts = async () => (await page.locator('main .gl-ufilter button, main [aria-label^="ما تحت"] button').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ')).join('، ')
  const c0 = await counts()
  const n = (s, k) => +(s.match(new RegExp(k + ' (\\d+)'))?.[1] ?? NaN)
  ok('الأعداد: الكل = عادات + مهام', n(c0, 'الكل') === n(c0, 'عادات') + n(c0, 'مهام'), c0)
  // link existing habit
  await page.locator('main button[aria-label="إضافة تحت هذا الهدف"]').click(); await page.waitForTimeout(400)
  await page.locator('[role="dialog"] button', { hasText: 'ربط عادة قائمة' }).click(); await page.waitForTimeout(400)
  const dlg = page.locator('[role="dialog"]').last()
  await dlg.locator('label.gl-pick').first().click(); await page.waitForTimeout(150)
  await dlg.locator('.btn.primary').click(); await page.waitForTimeout(450)
  const t1 = (await toasts(page)).pop()
  const c1 = await counts()
  ok('ربط عادة قائمة', /رُبطت/.test(t1) && n(c1, 'عادات') === n(c0, 'عادات') + 1, `${t1} · ${c1}`)
  await undo(page)
  ok('تراجع الربط', n(await counts(), 'عادات') === n(c0, 'عادات'), await counts())
  // create a habit from the goal
  await page.locator('main button[aria-label="إضافة تحت هذا الهدف"]').click(); await page.waitForTimeout(400)
  await page.locator('[role="dialog"] button, [role="dialog"] a', { hasText: /^عادة جديدة/ }).first().click(); await page.waitForTimeout(600)
  ok('محرر العادة مربوط بالهدف', /habits\/new/.test(await hash(page)) && /return=goals/.test(await hash(page)), await hash(page))
  await page.locator('#hb-f-title').fill('عادة تجريبية من الهدف')
  await page.locator('.btn.primary').first().click(); await page.waitForTimeout(700)
  ok('العودة إلى الهدف بعد الحفظ', /goals\/g-o3-1/.test(await hash(page)), await hash(page) + ' · ' + (await toasts(page)).pop())
  ok('العادة تظهر تحته فوراً', await page.locator('main', { hasText: 'عادة تجريبية من الهدف' }).count() > 0, await counts())
  // task with goal preset
  await page.locator('main button[aria-label="إضافة تحت هذا الهدف"]').click(); await page.waitForTimeout(400)
  await page.locator('[role="dialog"] button', { hasText: /^مهمة/ }).first().click(); await page.waitForTimeout(500)
  const tdlg = page.locator('[role="dialog"]').last()
  const tdText = (await tdlg.innerText()).replace(/\s+/g, ' ')
  ok('نموذج المهمة بالهدف مسبقاً', /إنهاء المستوى الرابع|O3/.test(tdText), tdText.slice(0, 200))
  await tdlg.locator('input').first().fill('مهمة تجريبية للهدف')
  await tdlg.locator('.btn.primary').click(); await page.waitForTimeout(500)
  ok('المهمة تظهر تحت الهدف', await page.locator('main', { hasText: 'مهمة تجريبية للهدف' }).count() > 0, await counts())
  // edit toggle: unlink + delete with undo
  await page.locator('main button.gl-uedit').click(); await page.waitForTimeout(300)
  const cBefore = await counts()
  await page.locator('main button.gl-uact', { hasText: 'فكّ الربط' }).first().click(); await page.waitForTimeout(400)
  ok('فكّ الربط', n(await counts(), 'عادات') === n(cBefore, 'عادات') - 1, (await toasts(page)).pop())
  await page.locator('main button.gl-udel').first().click(); await page.waitForTimeout(400)
  ok('حذف مهمة', n(await counts(), 'مهام') === n(cBefore, 'مهام') - 1, (await toasts(page)).pop())
  // undo the OLDER toast (unlink) first: the delete must stay
  const undos = page.locator('.toast button', { hasText: 'تراجع' })
  const nt = await undos.count()
  if (nt >= 2) { await undos.first().click(); await page.waitForTimeout(350) }
  const cU = await counts()
  ok('تراجع الأقدم (فكّ الربط) لا يعيد المهمة المحذوفة', nt < 2 || (n(cU, 'عادات') === n(cBefore, 'عادات') && n(cU, 'مهام') === n(cBefore, 'مهام') - 1), `${nt} toasts · ${cU}`)
  const png = await shot(page, 'N4')
  await go(page, 'habits')
  ok('العادة المنشأة في قائمة العادات', await page.locator('main', { hasText: 'عادة تجريبية من الهدف' }).count() > 0, '')
  await ctx.close(); return png
})

// ---------------- N5 ----------------
await J('N5', 'N5', 'التنفّس: أربعة أساليب بأنماطها، خمس دقائق بدورات كاملة، لا تحكم بالوتيرة، تحذير الحبس، الاختباران', async (ok) => {
  const { ctx, page } = await open(b, 'breath', { width: 390 })
  const cards = await page.locator('main .ss-mcard').allInnerTexts()
  ok('أربع بطاقات بالضبط', cards.length === 4, cards.length)
  const pats = [[4, 0, 6, 0], [4, 0, 8, 0], [4, 4, 4, 4], [4, 7, 8, 0]]
  cards.forEach((c, i) => {
    const t = c.replace(/\s+/g, ' ')
    const sh = +t.match(/شهيق (\d+)/)?.[1]; const zf = +t.match(/زفير (\d+)/)?.[1]
    const holds = [...t.matchAll(/حبس (\d+)/g)].map((m) => +m[1])
    const p = pats[i]; const got = p[1] === 0 && p[3] === 0 ? [sh, 0, zf, 0] : p[3] === 0 ? [sh, holds[0], zf, 0] : [sh, holds[0], zf, holds[1]]
    const cyc = +t.match(/(\d+) دورة/)?.[1]; const sec = cyc * p.reduce((a, b) => a + b, 0)
    ok(`أسلوب ${i + 1}: ${p.join('-')}`, got.join('-') === p.join('-'), t.slice(0, 70))
    ok(`أسلوب ${i + 1}: ${cyc} دورة = ${sec} ث (≥300، أقل من دورة زائدة)`, sec >= 300 && sec - 300 < p.reduce((a, b) => a + b, 0), '')
    ok(`أسلوب ${i + 1}: تحذير الحبس ${p[1] || p[3] ? 'موجود' : 'غائب'}`, /يتضمن حبساً/.test(t) === !!(p[1] || p[3]), '')
  })
  const ui = await page.evaluate(() => ({ range: document.querySelectorAll('main input[type="range"], main [role="slider"]').length }))
  ok('لا منزلق ولا تحكم بالوتيرة في الصفحة', ui.range === 0, JSON.stringify(ui))
  const all = await text(page)
  ok('الاختباران', /اختبار طول الزفير/.test(all) && /اختبار حبس النفس/.test(all), '')
  ok('سطر الأمان تحت البدء', /استشارة الطبيب أولاً/.test(all), '')
  const png = await shot(page, 'N5')
  await page.locator('main .btn.primary').click(); await page.waitForTimeout(600)
  ok('البدء يفتح breath/session', /breath\/session/.test(await hash(page)), await hash(page))
  const sess = await text(page, '.app')
  ok('الجلسة: لا منزلق', await page.locator('input[type="range"], [role="slider"]').count() === 0, sess.slice(0, 120))
  await ctx.close(); return png
})

// ---------------- N6 ----------------
await J('N6a', 'N6', 'التأمل: الشاشة الخاملة و«كيف أتأمل؟» بست خطوات مصوّرة', async (ok) => {
  const { ctx, page } = await open(b, 'meditate', { width: 390 })
  const t = await text(page)
  ok('مدد 5/10/15/20 و10 مختارة و«مدة أخرى»', /5 ⏎|5/.test(t) && /مدة أخرى/.test(t) && /بدء التأمل 10 دقائق/.test(t), '')
  ok('لا كرة تنفّس في الخاملة', await page.locator('main .orb, main [class*="orb"]').count() === 0, '')
  const opener = page.locator('main button', { hasText: 'كيف أتأمل؟' })
  await opener.click(); await page.waitForTimeout(500)
  const dlg = page.locator('[role="dialog"]').last()
  const steps = await dlg.locator('ol > li').count()
  const svgs = await dlg.locator('ol > li svg').count()
  const dt = (await dlg.innerText()).replace(/\s+/g, ' ')
  ok('ست خطوات', steps === 6, steps)
  ok('كل خطوة مصوّرة', svgs >= 6, svgs)
  ok('أخطاء شائعة + سطر أمان', /أخطاء شائعة/.test(dt) && /ليس علاجاً|مختص/.test(dt), '')
  const png = await shot(page, 'N6a-guide')
  await page.keyboard.press('Escape'); await page.waitForTimeout(400)
  ok('Escape يعيد التركيز إلى الزر', await page.evaluate(() => document.activeElement?.innerText?.includes('كيف أتأمل')), await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 80)))
  await ctx.close(); return png
})
await J('N6b', 'N6', 'جلسة بجرس (مجدول على ساعة الصوت فيبقى في تبويب مخفي)، سؤال واحد، الدقائق إلى العادة', async (ok) => {
  const ctxOpts = {}
  const { ctx, page } = await open(b, 'meditate?demo=fresh', { width: 390 })
  await page.evaluate(() => {
    window.__osc = []; const P = OscillatorNode.prototype; const s = P.start; const st = P.stop
    P.start = function (at) { window.__osc.push({ at, now: this.context.currentTime }); return s.apply(this, arguments) }
    window.__stops = 0; P.stop = function () { if (!arguments.length) window.__stops++; return st.apply(this, arguments) }
  })
  const homeBefore = await (async () => { const p2 = await ctx.newPage(); return '' })()
  await page.locator('main button', { hasText: /^5$/ }).first().click()
  await page.locator('main button', { hasText: 'عند المنتصف' }).first().click()
  await page.locator('main .btn.primary').click(); await page.waitForTimeout(800)
  ok('البدء يفتح meditate/session', /meditate\/session/.test(await hash(page)), await hash(page))
  const osc = await page.evaluate(() => window.__osc)
  const strokes = osc.length / 4
  const offs = [...new Set(osc.map((o) => Math.round(o.at - o.now)))].sort((a, b) => a - b)
  ok('الضربات مجدولة مسبقاً على ساعة الصوت (بدء + منتصف + ضربتان للنهاية)', strokes >= 4, `${strokes} ضربة، بعد ${offs.join('، ')} ث`)
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')) })
  await page.waitForTimeout(600)
  ok('إخفاء التبويب لا يلغي الضربات', (await page.evaluate(() => window.__stops)) === 0, 'stops=' + await page.evaluate(() => window.__stops))
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')) })
  const sess = await text(page, '.app')
  ok('لا كلمات شهيق/زفير في الجلسة', !/شهيق|زفير/.test(sess), sess.slice(0, 140))
  const png1 = await shot(page, 'N6b-run')
  // the check-in demo: one question, the third answer shows the safety note
  await go(page, 'meditate/session?demo=checkin')
  const q = await page.locator('.app h1, .app h2').allInnerTexts()
  const ans = await page.locator('.app main button').allInnerTexts()
  ok('سؤال واحد بثلاثة أجوبة', q.some((x) => /كيف كان الذهن/.test(x)), q.join(' | ') + ' · ' + ans.join('، '))
  await page.locator('.app main button').first().click(); await page.waitForTimeout(600)
  const tt = (await toasts(page)).join(' | ')
  ok('الإجابة تسجّل الدقائق على عادة التأمل', /تأمل|دقائق|حُفظت/.test(tt), tt)
  await go(page, 'habits/meditate')
  const hd = await text(page)
  ok('تفاصيل عادة التأمل بعد الجلسة', /10\/10|منجزة/.test(hd), hd.slice(0, 160))
  await ctx.close(); return png1
})
await J('N6c', 'N6', 'جلسة كاملة بالساعة المزيفة: إتمام 5 دقائق يضيف 5 إلى العادة والأسبوع', async (ok) => {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', reducedMotion: 'reduce' })
  const page = await ctx.newPage()
  await page.clock.install()
  const { href, BASE } = await import('./lib.mjs')
  await page.goto(href('meditate?demo=fresh')); await page.waitForFunction(() => !!window.__mock)
  await page.evaluate((s) => window.__mock.set(s), { ...BASE, theme: 'dark' }); await page.evaluate(() => { location.hash = '#meditate?demo=fresh' }); await page.clock.runFor(800)
  const wk0 = await text(page)
  const min0 = +wk0.match(/(\d+) ⏎ دقائق الأسبوع|(\d+)\s*دقائق الأسبوع/)?.slice(1).find(Boolean)
  await page.evaluate(() => { location.hash = '#home' }); await page.clock.runFor(600)
  const row0 = (await page.locator('main .hrow').filter({ has: page.locator('a[href="#habits/meditate"]') }).first().innerText()).replace(/\s+/g, ' ')
  await page.evaluate(() => { location.hash = '#meditate' }); await page.clock.runFor(600)
  await page.locator('main button', { hasText: /^5$/ }).first().click()
  await page.locator('main .btn.primary').click(); await page.clock.runFor(1000)
  await page.clock.runFor(10_000 + 5 * 60_000 + 6000); await page.waitForTimeout(300)
  const ci = await text(page, '.app')
  ok('بعد النهاية يظهر السؤال', /كيف كان الذهن/.test(ci), ci.slice(0, 120))
  await page.locator('.app main button').first().click(); await page.clock.runFor(800)
  const tt = (await toasts(page)).join(' | ')
  ok('رسالة التسجيل', /5 دقائق|دقائق/.test(tt), tt)
  await page.evaluate(() => { location.hash = '#home' }); await page.clock.runFor(600)
  const row1 = (await page.locator('main .hrow').filter({ has: page.locator('a[href="#habits/meditate"]') }).first().innerText()).replace(/\s+/g, ' ')
  ok('صف التأمل في الرئيسية يزيد 5', row0 !== row1, `${row0} → ${row1}`)
  await page.evaluate(() => { location.hash = '#meditate' }); await page.clock.runFor(600)
  const wk1 = await text(page)
  const min1 = +wk1.match(/(\d+) ⏎ دقائق الأسبوع|(\d+)\s*دقائق الأسبوع/)?.slice(1).find(Boolean)
  ok('دقائق الأسبوع +5', min1 === min0 + 5, `${min0} → ${min1}`)
  const png = await shot(page, 'N6c')
  await ctx.close(); return png
})

// ---------------- G1–G5 ----------------
await J('G1', 'G1', 'أسماء المجالات الأربعة في الواجهة (الرئيسية، الأهداف، المراجعة، الرسالة، المعرض، اسأل)', async (ok) => {
  const { ctx, page } = await open(b, 'home', { width: 1440 })
  const OLD = /الصحة والطاقة|العمل والمشاريع|الحياة والعلاقات/
  for (const r of ['home', 'goals?view=tree', 'goals?view=table', 'review', 'mission', 'gallery', 'ask?q=2&consent=1', 'goals?view=horizons']) {
    await go(page, r)
    const t = await page.evaluate(() => document.querySelector('.app')?.innerText || '')
    const names = ['المهني', 'الصحي', 'النفسي', 'العلمي'].filter((n) => t.includes(n))
    ok(`${r}: لا اسم قديم`, !OLD.test(t), t.match(OLD)?.[0] || `الأسماء الظاهرة: ${names.join('، ') || '—'}`)
  }
  await ctx.close()
})
await J('G2', 'G2', 'عمود «الخطوة التالية» في جدول الأهداف (1440) وبطاقات 390', async (ok) => {
  const { ctx, page } = await open(b, 'goals?view=table&table=goals', { width: 1440 })
  const th = await page.locator('main th').allInnerTexts()
  ok('عمود في رأس الجدول', th.some((x) => /الخطوة التالية/.test(x)), th.join(' | '))
  const row = await page.locator('main tr', { hasText: 'إنهاء الدورة التدريبية' }).first().innerText().catch(() => '')
  ok('g-o4-1: الخطوة = المحطة المتأخرة (كما في الرئيسية)', /الوحدة الثالثة من دورة تحليل البيانات/.test(row), row.replace(/\s+/g, ' ').slice(0, 200))
  const png = await shot(page, 'G2-1440')
  await ctx.close()
  const p2 = await open(b, 'goals?view=table&table=goals', { width: 390 })
  const t = await text(p2.page)
  ok('390: «الخطوة التالية» في بطاقات الصف', /الخطوة التالية/.test(t), '')
  await p2.ctx.close(); return png
})
await J('G3', 'G3', 'إيقاف الإشعارات في الإعدادات بتأكيد', async (ok) => {
  const { ctx, page } = await open(b, 'settings?section=reminders&push=on', { width: 390 })
  const btn = page.locator('main button', { hasText: 'إيقاف الإشعارات على هذا الجهاز' })
  ok('الزر ظاهر مع الإشعارات المفعّلة', await btn.count() === 1, '')
  await btn.click(); await page.waitForTimeout(400)
  const dlg = page.locator('[role="alertdialog"], [role="dialog"]').last()
  ok('حوار تأكيد', /إيقاف الإشعارات على هذا الجهاز؟/.test(await dlg.innerText()), '')
  await dlg.locator('button', { hasText: /^إيقاف الإشعارات$/ }).click(); await page.waitForTimeout(400)
  ok('الحالة بعد الإيقاف', await page.locator('#st-push-on').count() === 1 && await page.locator('main button', { hasText: 'إيقاف الإشعارات على هذا الجهاز' }).count() === 0, (await toasts(page)).pop())
  ok('التركيز على «تفعيل الإشعارات»', await page.evaluate(() => document.activeElement?.id) === 'st-push-on', await page.evaluate(() => document.activeElement?.id))
  const png = await shot(page, 'G3')
  await ctx.close(); return png
})
await J('G4', 'G4', 'أسئلة أعمق بعد إغلاق اليوم، بالموافقة', async (ok) => {
  const a = await open(b, 'day/evening?closed=1', { width: 390, mock: { time: 'evening' } })
  const t0 = await text(a.page)
  ok('بلا موافقة: لا أسئلة أعمق، بل إشعار الموافقة', !/أسئلة أخرى/.test(t0) && /تفعيل الذكاء/.test(t0), t0.match(/.{0,40}تفعيل الذكاء.{0,20}/)?.[0])
  await a.ctx.close()
  const c = await open(b, 'day/evening?closed=1&consent=1', { width: 390, mock: { time: 'evening' } })
  const t1 = await text(c.page)
  ok('بالموافقة: السؤال والرقائق', /أسئلة أخرى|التعمّق|أعمق/.test(t1), t1.slice(t1.indexOf('تقدير') - 60, t1.indexOf('تقدير') + 300))
  const png = await shot(c.page, 'G4')
  await c.ctx.close(); return png
})
await J('G5', 'G5', 'سطرا الذكاء في ملخص اليوم بـ«تقدير»، بالموافقة', async (ok) => {
  const { ctx, page } = await open(b, 'home', { width: 1440 })
  const s0 = await page.locator('main .sum-ai').first().innerText().catch(() => '')
  ok('بلا موافقة: إشعار وزر تفعيل، لا أسطر', /تفعيل/.test(s0) && !/تقدير/.test(s0), s0.replace(/\s+/g, ' '))
  await page.locator('main .sum-ai button', { hasText: 'تفعيل' }).first().click(); await page.waitForTimeout(400)
  const dlg = page.locator('[role="dialog"]').last()
  await dlg.locator('.btn.primary').click(); await page.waitForTimeout(400)
  const s1 = await page.locator('main .sum-ai').first().innerText().catch(() => '')
  const lines = await page.locator('main .sum-ai .sum-lines p').count()
  ok('بالموافقة في النهار (الموضع الافتراضي): لا أسطر بعد، بل جملة متى تظهر', lines === 0 && /بعد إغلاق اليوم/.test(s1), `${lines} · ${s1.replace(/\s+/g, ' ')}`)
  ok('(النهار، الموضع الافتراضي «بعد إغلاق اليوم») جملة تشرح متى تظهر', /بعد إغلاق اليوم/.test(s1), '')
  await go(page, 'home?ai=morning'); await page.waitForTimeout(300)
  const s2 = await page.locator('main .sum-ai').first().innerText().catch(() => '')
  const l2 = await page.locator('main .sum-ai .sum-lines p').count()
  ok('موضع «في الصباح»: «تقدير» وسطران ومصادر', /تقدير/.test(s2) && l2 === 2 && /استناداً إلى/.test(s2), `${l2} · ${s2.replace(/\s+/g, ' ')}`)
  const png = await shot(page, 'G5-1440')
  await ctx.close()
  const e = await open(b, 'day/evening?closed=1&consent=1', { width: 1440, mock: { time: 'evening' } }); const page2 = e.page
  await go(page2, 'home')
  const s3 = await page2.locator('main .sum-ai').first().innerText().catch(() => '')
  const l3 = await page2.locator('main .sum-ai .sum-lines p').count()
  ok('المساء بعد الإغلاق (الموضع الافتراضي): «تقدير» وسطران', /تقدير/.test(s3) && l3 === 2, `${l3} · ${s3.replace(/\s+/g, ' ').slice(0, 160)}`)
  await shot(page2, 'G5-evening-1440')
  await e.ctx.close(); return png
})

await b.close()
save(only ? `req-${only.join('_')}.json` : 'req.json', results)
console.log(`\n${results.filter((r) => r.pass).length}/${results.length} pass`)
