// Screen-reader semantics per route (390 and 1440, dark): headings, landmarks, names of icon-only
// controls, ambiguous names, graphics and their text alternatives, live regions, lang/dir, outcome codes.
// Also saves Playwright ARIA snapshots (390) to shots/review-a11y/aria/.
import fs from 'node:fs'; import path from 'node:path'
import { chromium, EXE, OUT, open, routes, pool } from './lib.mjs'
fs.mkdirSync(path.join(OUT, 'aria'), { recursive: true })
const browser = await chromium.launch({ executablePath: EXE })
const list = await routes(browser)
if (!list.find((e) => e.route === 'mission')) list.push({ route: 'mission', chrome: 'full' })
const SEM = () => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' }
  const hiddenAT = (el) => !!el.closest('[aria-hidden="true"], [hidden], [inert]')
  const name = (el) => {
    if (el.getAttribute('aria-label')) return el.getAttribute('aria-label').trim()
    const lb = el.getAttribute('aria-labelledby'); if (lb) return lb.split(/\s+/).map((id) => document.getElementById(id)?.textContent || '').join(' ').replace(/\s+/g, ' ').trim()
    if (el.id) { const l = document.querySelector(`label[for="${el.id}"]`); if (l) return l.textContent.replace(/\s+/g, ' ').trim() }
    const clone = el.cloneNode(true); clone.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove())
    return (clone.textContent || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim()
  }
  const root = [...document.querySelectorAll('[role="dialog"]')].pop() ? document : document
  const H = [...root.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]')].filter((h) => !hiddenAT(h) && (vis(h) || h.classList.contains('sr')))
  const heads = H.map((h) => ({ l: h.getAttribute('aria-level') ? +h.getAttribute('aria-level') : +h.tagName[1], t: h.textContent.replace(/\s+/g, ' ').trim().slice(0, 40), inDialog: !!h.closest('[role="dialog"]') }))
  const skips = []
  let prev = 0
  for (const h of heads.filter((x) => !x.inDialog)) { if (prev && h.l > prev + 1) skips.push(`h${prev}→h${h.l} «${h.t}»`); prev = h.l }
  const LM = [...document.querySelectorAll('header, nav, main, aside, footer, section[aria-label], section[aria-labelledby], form[aria-label], [role="banner"], [role="navigation"], [role="main"], [role="complementary"], [role="contentinfo"], [role="region"], [role="search"], [role="form"]')]
    .filter((e) => !hiddenAT(e) && !e.closest('.tool'))
    .map((e) => {
      const tag = e.tagName.toLowerCase()
      let role = e.getAttribute('role') || ({ header: 'banner', nav: 'navigation', main: 'main', aside: 'complementary', footer: 'contentinfo', section: 'region', form: 'form' })[tag]
      if ((tag === 'header' || tag === 'footer') && e.parentElement.closest('main, article, section, aside, nav')) role = 'generic'
      return { role, name: name(e).slice(0, 40), ownName: !!(e.getAttribute('aria-label') || e.getAttribute('aria-labelledby')) }
    }).filter((x) => x.role !== 'generic')
  const lmCount = {}; for (const l of LM) { const k = l.role + '|' + (l.ownName ? l.name : ''); lmCount[k] = (lmCount[k] || 0) + 1 }
  const lmDup = Object.entries(lmCount).filter(([k, n]) => n > 1 && /^(navigation|main|banner|complementary|contentinfo|region)/.test(k)).map(([k, n]) => `${k} ×${n}`)
  const lmUnnamed = LM.filter((l) => ['navigation', 'complementary', 'region', 'form'].includes(l.role) && !l.ownName).map((l) => l.role)
  // controls
  const ctrls = [...document.querySelectorAll('button, a[href], [role="button"], [role="link"], [role="switch"], [role="radio"], [role="tab"], [role="slider"], [role="checkbox"], input, select, textarea')].filter((e) => !hiddenAT(e) && vis(e) && !e.closest('.tool'))
  const iconOnly = [], noName = [], latinNames = []
  const names = {}
  for (const c of ctrls) {
    const n = name(c)
    const visible = (c.innerText || '').replace(/\s+/g, '').trim()
    if (!n) noName.push(`${c.tagName.toLowerCase()}.${String(c.className).slice(0, 30)}`)
    if (!visible && !['INPUT', 'SELECT', 'TEXTAREA'].includes(c.tagName)) iconOnly.push(n || '(none)')
    if (n && /[A-Za-z]{3,}/.test(n)) latinNames.push(n.slice(0, 40))
    if (n) (names[n] = names[n] || []).push(c.getAttribute('href') || c.getAttribute('aria-controls') || c.className)
  }
  const ambiguous = Object.entries(names).filter(([n, v]) => v.length > 1 && new Set(v.map(String)).size > 1).map(([n, v]) => `«${n.slice(0, 30)}» ×${v.length}`)
  // graphics
  const svgs = [...document.querySelectorAll('svg')].filter((s) => vis(s) && !hiddenAT(s) && !s.closest('.tool'))
  const svgNoAlt = svgs.filter((s) => {
    if (s.closest('button, a, [role="button"], [role="link"]')) return false
    const host = s.closest('[role="img"], [aria-label], figure')
    return !(s.getAttribute('role') === 'img' && name(s)) && !(host && name(host))
  }).map((s) => (s.parentElement.className.toString() || s.parentElement.tagName).slice(0, 40))
  const imgs = [...document.querySelectorAll('[role="img"]')].filter((e) => !hiddenAT(e) && vis(e)).map((e) => name(e).slice(0, 80))
  const canvas = [...document.querySelectorAll('canvas')].filter((e) => vis(e) && !hiddenAT(e)).map((e) => name(e) || '(no name)')
  // live regions
  const live = [...document.querySelectorAll('[aria-live], [role="status"], [role="alert"], [role="log"], [role="timer"], [role="progressbar"], output')].filter((e) => !e.closest('.tool'))
    .map((e) => ({ role: e.getAttribute('role') || e.tagName.toLowerCase(), live: e.getAttribute('aria-live') || '', atomic: e.getAttribute('aria-atomic') || '', text: e.textContent.replace(/\s+/g, ' ').trim().slice(0, 60), cls: String(e.className).slice(0, 30) }))
  const busy = [...document.querySelectorAll('[aria-busy="true"]')].length
  // outcome codes
  const codes = [...document.querySelectorAll('.code, [class*="code"]')].filter((e) => vis(e) && /^O\d+$/.test(e.textContent.trim())).slice(0, 3).map((e) => ({ html: e.outerHTML.slice(0, 120), dir: getComputedStyle(e).direction, lang: e.closest('[lang]')?.getAttribute('lang') }))
  return {
    lang: document.documentElement.lang, dir: document.documentElement.dir, title: document.title,
    h1: heads.filter((h) => h.l === 1 && !h.inDialog).map((h) => h.t), heads: heads.map((h) => `h${h.l} ${h.t}`), skips,
    landmarks: LM.map((l) => `${l.role}${l.ownName ? ' «' + l.name + '»' : ''}`), lmDup, lmUnnamed,
    iconOnly, noName, ambiguous, latinNames: [...new Set(latinNames)],
    svgCount: svgs.length, svgNoAlt, imgs, canvas, live, busy, codes,
  }
}
const jobs = []
for (const e of list) for (const width of [390, 1440]) jobs.push({ ...e, width })
const res = await pool(jobs, 6, async (j) => {
  const { ctx, page } = await open(browser, j.route, { width: j.width })
  try {
    const s = await page.evaluate(SEM)
    if (j.width === 390) { const snap = await page.locator('body').ariaSnapshot(); fs.writeFileSync(path.join(OUT, 'aria', `${j.route.replace(/[/?=&]/g, '_')}.yml`), snap) }
    return { route: j.route, width: j.width, ...s }
  } catch (e) { return { route: j.route, width: j.width, error: String(e).slice(0, 200) } } finally { await ctx.close() }
})
await browser.close()
fs.writeFileSync(path.join(OUT, 'semantics.json'), JSON.stringify(res, null, 1))
for (const r of res) console.log(`${r.route}@${r.width} lang=${r.lang} dir=${r.dir} h1=${r.h1?.length} skips=${r.skips?.length} lmDup=${r.lmDup?.join(';')} lmUnnamed=${r.lmUnnamed?.length} noName=${r.noName?.length} amb=${r.ambiguous?.length} svgNoAlt=${r.svgNoAlt?.length} live=${r.live?.length} ${r.error || ''}`)
