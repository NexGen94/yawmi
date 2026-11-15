// Design review (phase 6): read the rendered text of every route (390 and 1440, three times of day for home)
// and flag Arabic counted-noun mistakes, Latin words, second-person or gendered address, and prayer words.
// node design/mock/tools/review/copyscan.mjs → shots/review-design/copyscan.json
import { createRequire } from 'node:module'
import { pathToFileURL, fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium } = require('playwright-core')
const here = path.dirname(fileURLToPath(import.meta.url))
const file = pathToFileURL(path.join(here, '../../dist/mock.html')).href
const b = await chromium.launch({ executablePath: process.env.PW_CHROME || 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe' })
const p0 = await b.newPage(); await p0.goto(file + '#index'); await p0.waitForFunction(() => !!window.__mock)
const routes = await p0.evaluate(() => { const n = (s) => String(s || '').replace(/^#?\/?/, ''); const o = []; for (const r of window.__mock.routes()) { const i = (r.index || []).map((x) => n(x.to)); o.push(...(i.length ? i : (r.path && !/[:*]/.test(r.path) ? [n(r.path)] : []))) } return [...new Set(o)].filter((r) => r !== 'gallery') })
await p0.close()
const plural = '(أيام|دقائق|عادات|جلسات|ساعات|محطات|أهداف|مخرجات|أسابيع|مرات|أنفاس|إدخالات|أولويات|مهام|نقاط|تذكيرات|أسطر|خانات|أشهر)'
const single = '(يوماً|يوم|دقيقة|عادة|جلسة|ساعة|محطة|هدفاً|هدف|مخرجاً|أسبوعاً|مرة|نفساً|إدخالاً|أولوية|مهمة|نقطة|تذكيراً|سطراً|شهراً)'
const RULES = [
  ['عدد 1 أو 2 مع جمع', new RegExp(`(?<![\\d.])(1|2)\\s+${plural}(?![\\u0600-\\u06FF])`, 'g')],
  ['عدد 11 فما فوق مع جمع', new RegExp(`(?<![\\d.:/])(1[1-9]|[2-9]\\d|\\d{3,})\\s+${plural}(?![\\u0600-\\u06FF])`, 'g')],
  ['عدد 3 إلى 10 مع مفرد', new RegExp(`(?<![\\d.:/])([3-9]|10)\\s+(يوماً|دقيقة|عادة|جلسة|ساعة|محطة|هدفاً|مخرجاً|أسبوعاً|مرة|نفساً|إدخالاً|مهمة|نقطة|سطراً|شهراً)(?![\\u0600-\\u06FF])`, 'g')],
  ['لاتيني', /\b(?!O\d{1,2}\b|Ctrl\b|K\b|N\b|G\b|H\b|D\b|A\b|O\b)[A-Za-z]{2,}\b/g],
  ['مخاطبة', /(لديك|يمكنك|\bأنت\b|تستطيع|اضغط|ابدأ |اختر |أدخل |اكتب |عليك|نفسك|أحسنت|عزيزي|حاول |جرّب )/g],
  ['صلاة', /(صلاة|الفجر|العصر|المغرب|العشاء|أذان)/g],
  ['نبرة علاج أو مال', /(تشخيص|علاج|اكتئاب|اضطراب|استثمار|ادخار|يجب عليك|ينبغي)/g],
]
const hits = []
const job = async (route, size, time) => {
  const p = await b.newPage({ viewport: { width: size, height: size === 390 ? 844 : 900 } })
  await p.goto(file + '#' + route); await p.waitForFunction(() => !!window.__mock)
  await p.evaluate((t) => window.__mock.set({ size: 'auto', toolbar: 'off', time: t, tall: true }), time)
  await p.evaluate((r) => { location.hash = '#' + r }, route); await p.waitForTimeout(350)
  const text = await p.evaluate(() => { const a = document.querySelector('.app'); return a ? a.innerText : document.body.innerText })
  for (const [name, re] of RULES) for (const m of text.matchAll(re)) {
    const i = m.index; const ctx = text.slice(Math.max(0, i - 25), i + m[0].length + 25).replace(/\s+/g, ' ')
    hits.push({ rule: name, route, size, time, match: m[0], ctx })
  }
  await p.close()
}
const jobs = []
for (const r of routes) for (const s of [390, 1440]) jobs.push([r, s, 'day'])
for (const t of ['morning', 'evening']) for (const r of ['home', 'day', 'focus', 'breath', 'habits', 'review']) jobs.push([r, 390, t])
let k = 0; await Promise.all(Array.from({ length: 6 }, async () => { while (k < jobs.length) { const j = jobs[k++]; await job(...j) } }))
await b.close()
const uniq = []; for (const h of hits) if (!uniq.some((u) => u.rule === h.rule && u.ctx === h.ctx)) uniq.push(h)
fs.writeFileSync(path.join(here, '../../shots/review-design/copyscan.json'), JSON.stringify(uniq, null, 1))
for (const h of uniq) console.log(`${h.rule}\t${h.route}\t${h.size}\t${h.time}\t«${h.match}»\t…${h.ctx}…`)
