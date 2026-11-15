// Phase 6 fix round: heading order (no level skipped after the h1) and duplicate landmark names, every
// route at 390 and 1440, in the normal state. Fast; axe-sweep.mjs is the full check.
import { chromium, EXE, open, routes, pool } from './lib.mjs'
const browser = await chromium.launch({ executablePath: EXE })
let list = await routes(browser)
if (!list.find((e) => e.route === 'mission')) list.push({ route: 'mission', chrome: 'full' })
const jobs = []
for (const e of list) for (const width of [390, 1440]) jobs.push({ ...e, width })
const res = await pool(jobs, 6, async (j) => {
  const { ctx, page } = await open(browser, j.route, { width: j.width })
  try {
    return { route: j.route, width: j.width, ...(await page.evaluate(() => {
      const app = document.querySelector('.app')
      const hs = [...app.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]')].filter((h) => h.getClientRects().length || h.closest('.sr') || h.classList.contains('sr'))
      const skips = []
      let prev = 0
      for (const h of hs) {
        const l = h.getAttribute('aria-level') ? +h.getAttribute('aria-level') : +h.tagName[1]
        if (prev && l > prev + 1) skips.push(`h${prev}→h${l} «${h.textContent.trim().slice(0, 24)}»`)
        prev = l
      }
      const lm = [...app.querySelectorAll('main,nav,aside,section[aria-label],section[aria-labelledby],[role="region"],[role="navigation"],[role="complementary"],form[aria-label]')]
      const names = {}
      for (const e of lm) {
        const role = e.getAttribute('role') || ({ MAIN: 'main', NAV: 'navigation', ASIDE: 'complementary', SECTION: 'region', FORM: 'form' })[e.tagName]
        const n = e.getAttribute('aria-label') || (e.getAttribute('aria-labelledby') || '').split(' ').map((id) => document.getElementById(id)?.textContent?.trim() || '').join(' ')
        const k = role + '|' + n
        names[k] = (names[k] || 0) + 1
      }
      const dup = Object.entries(names).filter(([, v]) => v > 1).map(([k, v]) => `${k}×${v}`)
      return { skips, dup, h1: hs.filter((h) => h.tagName === 'H1').length }
    })) }
  } finally { await ctx.close() }
})
await browser.close()
let s = 0, d = 0
for (const r of res) { if (r.skips.length || r.dup.length || r.h1 !== 1) console.log(`${r.route}@${r.width} h1=${r.h1} skips=${r.skips.join(' ; ')} dup=${r.dup.join(' ; ')}`); s += r.skips.length; d += r.dup.length }
console.log(`routes×widths=${res.length} heading skips=${s} duplicate landmark names=${d}`)
