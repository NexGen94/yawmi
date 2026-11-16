// Final review · step 3: rendered constraint audit over every registered route.
// - prominent primaries: visible .btn.primary outside an open layer (and inside the top layer) at 390 and 1440
// - text under 12px (visible text nodes, computed size), at 390 and 1440
// - touch targets under 44px at 390 on the new pages (buttons, links, inputs, role=button/tab/radio/switch)
// node audit.mjs [--routes a,b]  → shots/review-final/audit.json
import { launch, open, routes, pool, save } from './lib.mjs'
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d }
const b = await launch()
let list = (await routes(b)).filter((r) => r.route !== 'gallery' && r.route !== 'index')
if (arg('--routes')) list = arg('--routes').split(',').map((r) => ({ route: r }))
const NEW = /^(tasks|meditate|breath|habits\/[^/]+(\?|$)|goals\/g-|home|settings\?section=reminders|day\/evening\?closed)/
const jobs = []
for (const r of list) for (const w of [390, 1440]) jobs.push({ ...r, w })
for (const t of ['morning', 'evening']) for (const w of [390, 1440]) jobs.push({ route: 'home', w, time: t })
const out = await pool(jobs, 2, async (j) => {
  const { ctx, page, errs } = await open(b, j.route, { width: j.w, mock: { time: j.time || (/^day\/evening|closed/.test(j.route) ? 'evening' : 'day') } })
  const r = await page.evaluate(({ measureTargets }) => {
    const vis = (e) => { const q = e.getBoundingClientRect(); const s = getComputedStyle(e); return q.width > 0 && q.height > 0 && s.visibility !== 'hidden' && s.opacity !== '0' && !e.closest('[aria-hidden="true"], [inert]') }
    const layers = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].filter(vis)
    const top = layers[layers.length - 1]
    const prim = [...document.querySelectorAll('.app .btn.primary')].filter(vis)
    const page = prim.filter((e) => !e.closest('[role="dialog"], [role="alertdialog"]')).map((e) => (e.innerText || e.getAttribute('aria-label') || '').trim().slice(0, 40))
    const inTop = top ? prim.filter((e) => top.contains(e)).map((e) => (e.innerText || '').trim().slice(0, 40)) : []
    // text under 12px
    const small = []
    const walker = document.createTreeWalker(document.querySelector('.app') || document.body, NodeFilter.SHOW_TEXT)
    let n; while ((n = walker.nextNode())) {
      if (!n.textContent.trim()) continue
      const el = n.parentElement; if (!el || !vis(el) || el.closest('.sr, .sr-only, svg, .tool')) continue
      const fs = parseFloat(getComputedStyle(el).fontSize)
      if (fs < 11.95) small.push(`${fs}px «${n.textContent.trim().slice(0, 24)}» ${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : el.tagName}`)
    }
    const targets = []
    if (measureTargets) {
      const sel = '.app button, .app a[href], .app input:not([type="hidden"]), .app select, .app textarea, .app [role="button"], .app [role="tab"], .app [role="radio"], .app [role="switch"], .app [role="checkbox"], .app summary'
      for (const e of document.querySelectorAll(sel)) {
        if (!vis(e) || e.closest('.tool, .skip')) continue
        if (e.matches('input.sr, input[class~="sr"]')) continue
        const q = e.getBoundingClientRect()
        // the effective target: an element inside a larger clickable label/row counts as that row
        const host = e.closest('label') || e
        const h = host.getBoundingClientRect()
        const w = Math.max(q.width, h.width), hh = Math.max(q.height, h.height)
        const inline = e.tagName === 'A' && getComputedStyle(e).display === 'inline' && e.closest('p')
        if ((w < 43.5 || hh < 43.5) && !inline) targets.push(`${Math.round(w)}×${Math.round(hh)} ${e.tagName.toLowerCase()}${typeof e.className === 'string' && e.className ? '.' + e.className.split(' ').slice(0, 2).join('.') : ''} «${(e.getAttribute('aria-label') || e.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 30)}»`)
      }
    }
    return { page, inTop, small: [...new Set(small)].slice(0, 12), targets: [...new Set(targets)].slice(0, 30) }
  }, { measureTargets: j.w === 390 && NEW.test(j.route) })
  await ctx.close()
  return { route: j.route, w: j.w, time: j.time, primaries: r.page.length, primaryNames: r.page, layerPrimaries: r.inTop, small: r.small, targets: r.targets, errs }
})
await b.close()
save('audit.json', out)
const many = out.filter((o) => o.primaries > 1)
console.log(`routes×sizes: ${out.length}; >1 primary: ${many.length}`)
for (const o of many) console.log(`  ${o.route} @${o.w}${o.time ? ' ' + o.time : ''}: ${o.primaryNames.join(' | ')}`)
const none = out.filter((o) => o.primaries === 0 && !o.layerPrimaries.length)
console.log(`0 primary: ${none.length}: ${none.map((o) => o.route + '@' + o.w).join(', ')}`)
const sm = out.filter((o) => o.small.length); console.log(`text <12: ${sm.length}`); for (const o of sm) console.log(`  ${o.route} @${o.w}: ${o.small.join(' ; ')}`)
const tg = out.filter((o) => o.targets.length); console.log(`targets <44 @390 on new pages: ${tg.length}`); for (const o of tg) console.log(`  ${o.route}: ${o.targets.join(' ; ')}`)
const er = out.filter((o) => o.errs.length); console.log(`errors: ${er.length}`); for (const o of er) console.log(`  ${o.route} @${o.w}: ${o.errs.slice(0, 2).join(' | ')}`)
