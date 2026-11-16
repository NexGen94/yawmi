// Gate B captures of the owner's decisions of 2026-11-16 that the sweep cannot reach, because they live in
// the app's stores and not in the mock's controls or a route:
//   · «إظهار المجالات» off: the switch itself, the goals tree and summary, home, the review (three rows and
//     the plain verdict), the outcomes table, goals/O4 without its «المجال» field, «رسالتي ورؤيتي» and the
//     «اسأل» sheet;
//   · the «سجل التعديلات» status badges on one line (gate B);
//   · «بلا مجال»: goals/O4 after the change (the field, and the edit pending in the drawer), the tree with
//     its last «بلا مجال» group, and a domain left empty («الصحي» after O1 leaves it: «لا مخرجات»);
//   · the cyclic-sighing session inside its short second inhale, the orb full (the page clock stopped and
//     the orb's animation set to 4.95 s of its 13-s cycle).
// 390 and 1440, dark and light, with the sweep's checks: horizontal overflow (document and .app-scroll),
// rendered text contrast and text under 12 px (CONTRAST is verbatim from mocksweep.mjs), page errors.
// Writes design/mock/shots/gateb/layers/<name>-<size>-<scheme>.png and domains-log.json; exits 1 on a failure.
// Usage (from the repo root): node design/mock/tools/gateb-domains.mjs [design/mock/dist/mock.html]
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium } = require('playwright-core')
const file = path.resolve(process.argv[2] || 'design/mock/dist/mock.html')
const out = 'design/mock/shots/gateb/layers'
fs.mkdirSync(out, { recursive: true })
const exe = process.env.PW_CHROME || 'C:/Users/Lenovo/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe'
const browser = await chromium.launch({ executablePath: exe })
const BASE = { size: 'auto', toolbar: 'off', tall: false, pageState: 'normal', time: 'day', round: 'plus', glass: 'live', session: false, update: false }

// verbatim from mocksweep.mjs
const CONTRAST = () => {
  const parse = (c) => { const m = (c.match(/[\d.]+/g) || [0, 0, 0, 0]).map(Number); return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 } }
  const lum = ({ r, g, b }) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0)
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 })
  const bgOf = (el) => {
    const stack = []
    for (let e = el; e; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor)
      if (c.a > 0) stack.push(c)
      if (c.a >= 0.999) break
    }
    let base = { r: 10, g: 16, b: 32, a: 1 }
    if (stack.length && stack[stack.length - 1].a >= 0.999) base = stack.pop()
    for (let i = stack.length - 1; i >= 0; i--) base = over(stack[i], base)
    return base
  }
  const fails = []
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (w.nextNode()) {
    const t = w.currentNode
    if (!t.textContent.trim()) continue
    const el = t.parentElement
    if (!el || el.closest('[aria-hidden="true"] .sr, .sr')) continue
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    if (cs.visibility === 'hidden' || cs.display === 'none' || !el.getClientRects().length || r.width < 2 || +cs.opacity === 0) continue
    if (r.bottom < 0 || r.top > innerHeight * 3) continue
    if (el.closest('button:disabled, [aria-disabled="true"]')) continue
    const fg = parse(cs.color)
    const bg = bgOf(el)
    const fgc = fg.a < 1 ? over(fg, bg) : fg
    const L1 = lum(fgc), L2 = lum(bg)
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05)
    const size = parseFloat(cs.fontSize)
    const large = size >= 24 || (size >= 18.66 && +cs.fontWeight >= 700)
    if (ratio < (large ? 3 : 4.5)) fails.push({ text: t.textContent.trim().slice(0, 40), ratio: +ratio.toFixed(2), size, fg: cs.color, bg: `rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)})` })
  }
  const small = []
  const w2 = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (w2.nextNode()) {
    const el = w2.currentNode.parentElement
    if (!w2.currentNode.textContent.trim() || !el || el.closest('.sr')) continue
    const fs = parseFloat(getComputedStyle(el).fontSize)
    if (fs < 12 && el.getClientRects().length) small.push({ text: w2.currentNode.textContent.trim().slice(0, 30), size: fs })
  }
  return { fails, small }
}

const log = []
const FULL_PAGE = new Set(['domains-off-home'])
const wait = (p, ms = 350) => p.waitForTimeout(ms)
const go = async (p, r) => { await p.evaluate((x) => window.__mock.go(x), r); await wait(p, 450) }
const editDomain = async (p, code, to) => {
  await go(p, `goals/${code}`)
  await p.click('button[aria-label^="تعديل المجال"]')
  await p.locator('.gl-ev-open .chip', { hasText: to }).first().click()
  await wait(p)
}

/** One context per size and scheme; `scenes` run in order on the same page (the stores carry over). */
async function run(size, scheme, scenes, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: size, height: size === 390 ? 844 : 900 }, colorScheme: scheme, deviceScaleFactor: 1, reducedMotion: opts.motion ? 'no-preference' : 'reduce' })
  const p = await ctx.newPage()
  const errs = []
  p.on('pageerror', (e) => errs.push(String(e).slice(0, 160)))
  p.on('console', (m) => { if (m.type() === 'error' && !/fonts\.(googleapis|gstatic)\.com/.test(m.location()?.url || '') && !/fonts\.(googleapis|gstatic)\.com/.test(m.text())) errs.push('console: ' + m.text().slice(0, 160)) })
  await p.goto(pathToFileURL(file).href + '#index', { waitUntil: 'load' })
  await p.waitForFunction(() => !!window.__mock)
  await p.evaluate((s) => window.__mock.set(s), { ...BASE, theme: scheme })
  for (const [name, act] of scenes) {
    const before = errs.length
    let note = 'ok'
    try { await act(p) } catch (e) { note = 'ACT FAILED: ' + String(e).split('\n')[0].slice(0, 160) }
    await p.evaluate(() => document.fonts && document.fonts.ready)
    const m = await p.evaluate(() => {
      const d = document.documentElement
      const sc = document.querySelector('.app-scroll')
      return { doc: d.scrollWidth - d.clientWidth, scroll: sc ? sc.scrollWidth - sc.clientWidth : 0 }
    })
    const f = `${out}/${name}-${size}-${scheme}.png`
    // a whole-page capture where the proof is below the fold (home without its «المجالات» card, gate B)
    const full = FULL_PAGE.has(name)
    if (full) { await p.evaluate(() => window.__mock.set({ tall: true })); await wait(p, 300) }
    await p.screenshot({ path: f, fullPage: full })
    if (full) await p.evaluate(() => window.__mock.set({ tall: false }))
    const c = await p.evaluate(CONTRAST)
    const rec = { name, size, scheme, note, overflow: m.doc, scrollOverflow: m.scroll, contrastFailures: c.fails.length, contrastSample: c.fails.slice(0, 4), textUnder12: c.small.length, errors: errs.slice(before) }
    rec.ok = note === 'ok' && m.doc <= 0 && m.scroll <= 0 && !c.fails.length && !c.small.length && !rec.errors.length
    log.push(rec)
  }
  await ctx.close()
}

const off = [
  ['domains-off-settings', async (p) => {
    await go(p, 'settings?section=display')
    const sw = p.getByRole('switch', { name: 'إظهار المجالات' })
    if ((await sw.getAttribute('aria-checked')) === 'true') await sw.click()
    await wait(p)
    await sw.scrollIntoViewIfNeeded()
    if ((await sw.getAttribute('aria-checked')) !== 'false') throw new Error('the switch did not turn off')
  }],
  ['domains-off-tree', async (p) => { await go(p, 'goals?view=tree') }],
  ['domains-off-goals-summary', async (p) => {
    await go(p, 'goals?view=tree')
    // the summary's «الدورة» disclosure (a phone: «وتيرة الدورة»), open
    const sum = p.locator('.gl-body details > summary, .gl-body [aria-expanded="false"]').first()
    if (await sum.count()) { await sum.click(); await wait(p) }
  }],
  ['domains-off-home', async (p) => {
    await go(p, 'home')
    if (await p.getByRole('heading', { name: 'المجالات', exact: true }).count()) throw new Error('the «المجالات» card is still on home')
  }],
  ['domains-off-review', async (p) => {
    await go(p, 'review')
    const v = await p.evaluate(() => document.querySelector('#rv-verdict')?.textContent ?? '')
    if (!/بعض المخرجات/.test(v)) throw new Error('verdict is not the plain one: ' + v)
    await p.locator('.rv-domains').scrollIntoViewIfNeeded()
    const rows = await p.locator('.rv-domains li').count()
    if (rows !== 3) throw new Error(`${rows} rows, 3 expected`)
  }],
  ['domains-off-table', async (p) => { await go(p, 'goals?view=table&table=outcomes') }],
  ['domains-off-outcome', async (p) => {
    await go(p, 'goals/O4')
    if (await p.locator('button[aria-label^="تعديل المجال"]').count()) throw new Error('the «المجال» field is shown with the domains off')
  }],
  ['domains-off-mission', async (p) => { await go(p, 'mission'); await p.locator('.gl-mis-doms').scrollIntoViewIfNeeded() }],
  ['domains-off-ask', async (p) => {
    await go(p, 'home')
    await p.keyboard.press('Control+k')
    await wait(p, 500)
    if (!(await p.locator('[role="dialog"]').count())) throw new Error('the ask layer did not open')
  }],
]
const none = [
  // the status badges of «سجل التعديلات» (gate B: their words and «Notion» had stacked in two rows and
  // overlapped the next line at 390): on one line now
  ['edit-log-badges', async (p) => {
    await go(p, 'goals/O4')
    await p.locator('.gl-log').scrollIntoViewIfNeeded()
    await wait(p)
    const tall = await p.evaluate(() => [...document.querySelectorAll('.gl-log-h .badge')].map((b) => Math.round(b.getBoundingClientRect().height)))
    if (!tall.length || tall.some((h) => h > 24)) throw new Error('badge heights ' + tall.join(','))
    const over = await p.evaluate(() => [...document.querySelectorAll('.gl-log-h .badge')].some((b) => b.scrollHeight > b.clientHeight + 1))
    if (over) throw new Error('a badge overflows its height')
  }],
  ['no-domain-outcome', async (p) => {
    await editDomain(p, 'O4', 'بلا مجال')
    if (!(await p.locator('.gl-ev', { hasText: 'بلا مجال' }).count())) throw new Error('the field does not say «بلا مجال»')
  }],
  ['no-domain-pending-drawer', async (p) => {
    await go(p, 'goals')
    await p.getByRole('button', { name: /مراجعة التعديلات المعلّقة/ }).click()
    await wait(p, 500)
    if (!(await p.locator('[role="dialog"]', { hasText: 'بلا مجال' }).count())) throw new Error('the drawer does not hold the domain edit')
  }],
  ['no-domain-tree-group', async (p) => {
    await p.keyboard.press('Escape')
    await go(p, 'goals?view=tree&domain=none')
    await wait(p)
    if (!(await p.locator('#gl-dom-none').count())) throw new Error('no «بلا مجال» group')
  }],
  ['empty-domain', async (p) => {
    await editDomain(p, 'O1', 'بلا مجال')
    await go(p, 'goals?view=tree&domain=health')
    await wait(p)
    const t = await p.locator('#gl-dom-health .t-small').textContent()
    if (t !== 'لا مخرجات') throw new Error('«الصحي» says ' + t)
  }],
]
const sigh = [
  ['sigh-short-inhale', async (p) => {
    await p.evaluate(() => window.__mock.go('breath/session?demo=sigh'))
    await p.waitForTimeout(150)
    await p.clock.setFixedTime(await p.evaluate(() => Date.now()))
    await wait(p, 300)
    // the orb's own animation, set to 4.95 s of its cycle (the end of the short inhale: full size)
    await p.evaluate(() => {
      for (const a of document.getAnimations()) {
        if (!String(a.animationName || '').startsWith('ss-breath')) continue
        a.pause()
        const t = a.effect.getComputedTiming()
        const period = t.duration
        const active = (t.localTime - t.delay) % period
        a.currentTime += (4950 - active + period) % period
      }
    })
    await wait(p, 100)
    const word = await p.locator('.ss-phase b').textContent()
    if (word?.trim() !== 'شهيق قصير') throw new Error('phase word is ' + word)
  }],
]

for (const size of [390, 1440]) for (const scheme of ['dark', 'light']) {
  await run(size, scheme, off)
  await run(size, scheme, none)
  await run(size, scheme, sigh, { motion: true })
}
await browser.close()
fs.writeFileSync(`${out}/domains-log.json`, JSON.stringify(log, null, 1))
for (const r of log) console.log(`${r.ok ? 'ok  ' : 'FAIL'}  ${r.name.padEnd(28)} ${r.size} ${r.scheme.padEnd(5)} overflow ${r.overflow}/${r.scrollOverflow} contrast ${r.contrastFailures} small ${r.textUnder12} errors ${r.errors.length}${r.note !== 'ok' ? '  · ' + r.note : ''}${r.contrastSample.length ? '  · ' + JSON.stringify(r.contrastSample[0]) : ''}`)
const bad = log.filter((r) => !r.ok).length
console.log(`\n${log.length - bad}/${log.length} captures passed → ${out}`)
process.exit(bad ? 1 : 0)
