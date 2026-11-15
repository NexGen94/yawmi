// Design review (phase 6): perform the ten frequent tasks of 02-ia.md §3 (and a few checks of §3.2)
// in the built mock with Playwright, count taps/clicks, and measure the scroll needed before each tap
// (how far the target sits outside the visible area, above the tab bar on a phone).
// Usage: node design/mock/tools/review/journeys.mjs  → shots/review-design/journeys/*.png + journeys.json
import { createRequire } from 'node:module'
import { pathToFileURL, fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium } = require('playwright-core')
const here = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.join(here, '../../shots/review-design/journeys')
fs.mkdirSync(OUT, { recursive: true })
const file = pathToFileURL(path.join(here, '../../dist/mock.html')).href
const browser = await chromium.launch({ executablePath: process.env.PW_CHROME || 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe' })
const H = { 390: 844, 768: 1024, 1440: 900 }
const results = []

async function open(size, route, time = 'day', extra = {}) {
  const ctx = await browser.newContext({ viewport: { width: size, height: H[size] }, colorScheme: 'dark', reducedMotion: 'reduce' })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(file + '#' + route); await page.waitForFunction(() => !!window.__mock)
  await page.evaluate((s) => window.__mock.set(s), { size: 'auto', toolbar: 'off', tall: false, time, round: 'ask', glass: 'live', session: false, update: false, pageState: 'normal', theme: 'dark', ...extra })
  await page.evaluate((r) => { location.hash = '#' + r }, route)
  await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(350)
  return { ctx, page, errors }
}

// visible area: the viewport minus the floating tab bar (and session bar) on a phone, minus sticky docks are fine to tap
async function scrollNeeded(loc) {
  return loc.evaluate((el) => {
    const r = el.getBoundingClientRect()
    let bottom = innerHeight
    const tabs = document.querySelector('.y-tabs')
    if (tabs && getComputedStyle(tabs).display !== 'none' && !tabs.contains(el)) {
      const t = tabs.getBoundingClientRect(); if (t.height) bottom = Math.min(bottom, t.top)
      const sb = document.querySelector('.sessbar'); if (sb && !sb.contains(el)) { const s = sb.getBoundingClientRect(); if (s.height && s.top < bottom) bottom = s.top }
    }
    if (r.top < 0) return Math.round(-r.top)
    return Math.max(0, Math.round(r.bottom - bottom))
  })
}

async function journey(id, title, size, route, time, steps, extra = {}) {
  const { ctx, page, errors } = await open(size, route, time, extra)
  const log = []; let clicks = 0; let scroll = 0; let ok = true; let note = ''
  try {
    for (const s of steps) {
      if (s.type) { await s.type(page); log.push('(كتابة)'); continue }
      if (s.check) { const r = await s.check(page); log.push('✓ ' + r); continue }
      const loc = typeof s.loc === 'function' ? s.loc(page) : page.locator(s.loc)
      await loc.first().waitFor({ state: 'visible', timeout: 4000 })
      const need = await scrollNeeded(loc.first())
      scroll += need
      if (need) await loc.first().scrollIntoViewIfNeeded()
      await loc.first().click(); clicks++
      log.push(`${s.name}${need ? ` (تمرير ${need}px)` : ''}`)
      await page.waitForTimeout(s.wait ?? 450)
    }
  } catch (e) { ok = false; note = String(e).split('\n')[0] }
  const png = path.join(OUT, `${id}-${size}.png`)
  await page.screenshot({ path: png })
  results.push({ id, title, size, start: route, time, clicks, scrollPx: scroll, ok, note, log, errors, png: path.basename(png) })
  await ctx.close()
}

const role = (r, name, exact = false) => (p) => p.getByRole(r, { name, exact })
const tab = (name) => (p) => p.locator('.y-tabs .tab', { hasText: name })
const side = (name) => (p) => p.locator('.y-side a, .y-side button', { hasText: name })
const sessionTab = (name) => (p) => p.locator('.segmented a, .seg a, [role="tablist"] a, nav a', { hasText: name })

// 1 · log a done habit (390): from home, and from another page
await journey('t1a', 'تسجيل عادة · 390 · من الرئيسية', 390, 'home', 'day', [
  { name: 'دائرة أول عادة في المجموعة الحالية', loc: (p) => p.locator('.hrow button.hcheck[aria-pressed="false"]').first() },
  { check: async (p) => (await p.locator('.toast, [role="status"]').allInnerTexts()).join(' | ').slice(0, 80) },
])
await journey('t1b', 'تسجيل عادة · 390 · من صفحة أخرى', 390, 'goals', 'day', [
  { name: 'تبويب «الرئيسية»', loc: tab('الرئيسية') },
  { name: 'دائرة أول عادة', loc: (p) => p.locator('.hrow button.hcheck[aria-pressed="false"]').first() },
])
// 2 · log a habit (1440) from another page: side «الرئيسية» → row; or «تسجيل عادة» → row in the panel
await journey('t2a', 'تسجيل عادة · 1440 · الشريط ثم السطر', 1440, 'goals', 'day', [
  { name: '«الرئيسية» في الشريط الجانبي', loc: side('الرئيسية') },
  { name: 'دائرة أول عادة', loc: (p) => p.locator('.hrow button.hcheck[aria-pressed="false"]').first() },
])
await journey('t2b', 'تسجيل عادة · 1440 · «تسجيل عادة»', 1440, 'goals', 'day', [
  { name: '«تسجيل عادة»', loc: side('تسجيل عادة') },
  { name: 'سطر في اللوحة', loc: (p) => p.locator('.qlog-pop button').filter({ hasNotText: /إغلاق/ }).nth(0) },
])
// 3 · start focus (390)
await journey('t3a', 'بدء تركيز · 390 · «الجلسات» ثم «بدء»', 390, 'goals', 'day', [
  { name: 'تبويب «الجلسات»', loc: tab('الجلسات') },
  { name: '«بدء تركيز»', loc: (p) => p.locator('.btn.primary', { hasText: 'بدء تركيز' }) },
  { check: async (p) => 'المسار ' + (await p.evaluate(() => location.hash)) },
])
await journey('t3b', 'بدء تركيز · 390 · المفضلة', 390, 'goals', 'day', [
  { name: 'تبويب «الجلسات»', loc: tab('الجلسات') },
  { name: 'رقاقة المفضلة الأولى', loc: (p) => p.locator('a, button', { hasText: 'كتابة عميقة · 50' }) },
  { check: async (p) => 'المسار ' + (await p.evaluate(() => location.hash)) },
])
await journey('t3c', 'بدء تركيز · 390 · من الرئيسية بعد حفظ الصباح', 390, 'home', 'day', [
  { name: 'الزر البارز', loc: (p) => p.locator('.btn.primary').first() },
  { check: async (p) => 'المسار ' + (await p.evaluate(() => location.hash)) },
])
// 4 · start breathing (390)
await journey('t4', 'بدء تنفّس · 390', 390, 'goals', 'day', [
  { name: 'تبويب «الجلسات»', loc: tab('الجلسات') },
  { name: '«التنفّس» في المبدّل', loc: (p) => p.locator('main a, main button', { hasText: /^\s*التنفّس\s*$/ }) },
  { name: '«بدء التنفّس»', loc: (p) => p.locator('.btn.primary', { hasText: 'بدء التنفّس' }) },
  { check: async (p) => 'المسار ' + (await p.evaluate(() => location.hash)) },
])
// 5 · return to a running focus session (390): start one, leave to home, tap the session bar
{
  const { ctx, page } = await open(390, 'focus', 'day')
  await page.locator('.btn.primary', { hasText: 'بدء تركيز' }).first().click(); await page.waitForTimeout(500)
  await page.evaluate(() => { location.hash = '#home' }); await page.waitForTimeout(500)
  const bar = page.locator('.sessbar')
  const visible = await bar.isVisible().catch(() => false)
  let need = 0, clicks = 0, hash = ''
  if (visible) { need = await scrollNeeded(bar.locator('a.open')); await bar.locator('a.open').click(); clicks = 1; await page.waitForTimeout(500); hash = await page.evaluate(() => location.hash) }
  await page.screenshot({ path: path.join(OUT, 't5-390.png') })
  results.push({ id: 't5', title: 'العودة إلى جلسة جارية · 390', size: 390, start: 'home (بعد بدء جلسة)', clicks, scrollPx: need, ok: visible && /focus/.test(hash), log: [`شريط الجلسة ظاهر: ${visible}`, `بعد اللمس: ${hash}`], png: 't5-390.png' })
  await ctx.close()
}
// 6 · morning journal (1440): home in the morning → primary → minutes chip → save
await journey('t6', 'يومية الصباح · 1440', 1440, 'home', 'morning', [
  { name: '«بدء يومية الصباح»', loc: (p) => p.locator('.btn.primary', { hasText: 'بدء يومية الصباح' }) },
  { type: async (p) => { const f = p.locator('main input[type="text"], main textarea').first(); if (await f.count()) await f.fill('أولوية تجريبية').catch(() => {}) } },
  { name: 'رقاقة الدقائق 90', loc: (p) => p.locator('main button', { hasText: /^\s*90 دقيقة\s*$/ }) },
  { name: '«حفظ الصباح»', loc: (p) => p.locator('.btn.primary', { hasText: 'حفظ الصباح' }) },
  { check: async (p) => 'الزر البارز بعد الحفظ: ' + (await p.locator('.btn.primary').first().innerText().catch(() => '—')) },
])
// 7 · evening close (1440): home in the evening → primary → a mood face → sticky close
await journey('t7', 'إغلاق اليوم · 1440', 1440, 'home', 'evening', [
  { name: '«إغلاق اليوم» في الرئيسية', loc: (p) => p.locator('.btn.primary', { hasText: 'إغلاق اليوم' }) },
  { name: 'وجه المزاج 4', loc: (p) => p.getByRole('radio', { name: /4/ }) },
  { name: '«إغلاق اليوم» اللاصق', loc: (p) => p.locator('.btn.primary', { hasText: 'إغلاق اليوم' }) },
  { check: async (p) => (await p.locator('main h2, main h3').first().innerText().catch(() => '')).slice(0, 40) },
])
// 8 · act on a late item (1440 home)
await journey('t8', 'بند متأخر · 1440', 1440, 'home', 'day', [
  { name: 'أول فعل في «المتأخر وغير المنجز»', loc: (p) => p.locator('.late-list a, .late-list button, [class*="late"] a, [class*="late"] button').first() },
  { check: async (p) => 'المسار ' + (await p.evaluate(() => location.hash)) },
])
// 9 · ask with a ready question (390 and 1440)
await journey('t9a', 'اسأل · 390 · سؤال جاهز', 390, 'habits', 'day', [
  { name: 'الزر الدائري «اسأل»', loc: (p) => p.locator('.roundbtn') },
  { name: 'أول سؤال جاهز', loc: (p) => p.locator('[role="dialog"] button, .sheet button, .drawer button').filter({ hasText: '؟' }).first() },
  { check: async (p) => (await p.locator('[role="dialog"]').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 120) },
])
await journey('t9b', 'اسأل · 1440 · سؤال جاهز', 1440, 'habits', 'day', [
  { name: 'زر «اسأل» في الترويسة', loc: (p) => p.locator('main a, main button, header a, header button', { hasText: 'اسأل' }).first() },
  { name: 'أول سؤال جاهز', loc: (p) => p.locator('[role="dialog"] button').filter({ hasText: '؟' }).first() },
  { check: async (p) => (await p.locator('[role="dialog"]').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 120) },
])
// 10 · generate the weekly review
await journey('t10a', 'توليد مراجعة الأسبوع · 1440', 1440, 'habits', 'day', [
  { name: '«المراجعة» في الشريط', loc: side('المراجعة') },
  { name: '«توليد مراجعة الأسبوع»', loc: (p) => p.locator('.btn.primary', { hasText: 'توليد' }) },
  { check: async (p) => (await p.locator('[role="dialog"], main').first().innerText()).replace(/\s+/g, ' ').slice(0, 140) },
])
await journey('t10b', 'توليد مراجعة الأسبوع · 390', 390, 'focus', 'day', [
  { name: 'تبويب «التقدّم»', loc: tab('التقدّم') },
  { name: '«المراجعة» في المبدّل', loc: (p) => p.locator('main a, main button', { hasText: /^\s*المراجعة\s*$/ }).first() },
  { name: '«توليد مراجعة الأسبوع»', loc: (p) => p.locator('.btn.primary', { hasText: 'توليد' }) },
])
await journey('t10c', 'توليد المراجعة · 390 · من بطاقة الرئيسية', 390, 'home', 'day', [
  { name: 'بطاقة «مراجعة الأسبوع» في الرئيسية', loc: (p) => p.locator('main a', { hasText: 'مراجعة الأسبوع' }).first() },
  { name: '«توليد مراجعة الأسبوع»', loc: (p) => p.locator('.btn.primary', { hasText: 'توليد' }) },
])
// §3.2 checks
await journey('x1', 'فتح تفاصيل عادة · 390', 390, 'focus', 'day', [
  { name: 'تبويب «التقدّم»', loc: tab('التقدّم') },
  { name: 'عنوان العادة', loc: (p) => p.locator('a.htitle').first() },
  { check: async (p) => 'المسار ' + (await p.evaluate(() => location.hash)) },
])
await journey('x2', 'فتح الإعدادات · 390', 390, 'habits', 'day', [
  { name: 'أيقونة الإعدادات في الرأس', loc: (p) => p.locator('main a[aria-label="الإعدادات"], header a[aria-label="الإعدادات"], a[aria-label="الإعدادات"]').first() },
  { check: async (p) => 'المسار ' + (await p.evaluate(() => location.hash)) },
])
await journey('x3', 'عادة جديدة · 390', 390, 'focus', 'day', [
  { name: 'تبويب «التقدّم»', loc: tab('التقدّم') },
  { name: '«عادة جديدة»', loc: (p) => p.locator('main a, main button', { hasText: 'عادة جديدة' }).first() },
])
await journey('x4', 'اليوم (المساء) · 390', 390, 'habits', 'evening', [
  { name: 'تبويب «اليوم»', loc: tab('اليوم') },
  { check: async (p) => 'المسار ' + (await p.evaluate(() => location.hash)) },
])
await journey('x5', 'تخطي عادة · 390 · الرئيسية', 390, 'home', 'day', [
  { name: '«تخطي» في أول صف', loc: (p) => p.locator('.hrow button.hact', { hasText: 'تخطي' }).first() },
])

await browser.close()
fs.writeFileSync(path.join(OUT, 'journeys.json'), JSON.stringify(results, null, 1))
for (const r of results) console.log(`${r.id}\t${r.size}\t${r.clicks} نقرات\tتمرير ${r.scrollPx}px\t${r.ok ? 'ok' : 'FAIL ' + r.note}\t${r.log.join(' ← ')}`)
