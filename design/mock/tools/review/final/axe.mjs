// Final review · step 4: axe-core 4.10.2 on the new routes and layers, 390 and 1440, dark and light.
// node axe.mjs → shots/review-final/axe.json (+ totals)
import { launch, open, runAxe, pool, save } from './lib.mjs'
const ROUTES = [
  ['tasks'], ['tasks?scope=done'], ['tasks?group=goal'], ['tasks?new=1'], ['tasks?task=t-2'],
  ['meditate'], ['meditate?howto=1'], ['meditate?demo=fresh'], ['meditate/session?demo=settle'], ['meditate/session?demo=run'], ['meditate/session?demo=checkin'], ['meditate/session?demo=checkin-hard'],
  ['breath'], ['breath?method=box'], ['breath/session?demo=run'], ['breath/session?demo=hold'], ['breath/session?demo=checkin'],
  ['habits/english-min'], ['habits/english-min?tab=log'], ['habits/english-min?tab=plan'], ['habits/english-min?tab=log&entry=pick'], ['habits/english-min?tab=plan&goal=pick'], ['habits/no-soda?tab=log'],
  ['goals/g-o3-1'], ['goals/g-o3-1?add=menu'], ['goals/g-o3-1?add=link'], ['goals/g-o3-1?add=task'], ['goals/g-o3-1?edit=1'], ['goals?active=1'], ['goals?view=table&table=goals'], ['goals?view=late'],
  ['home', 'morning'], ['home', 'day'], ['home', 'evening'], ['home?ai=morning', 'day'],
  ['settings?section=reminders&push=on'], ['day/evening?closed=1&consent=1', 'evening'],
]
const b = await launch()
const jobs = []
for (const [route, time] of ROUTES) for (const width of [390, 1440]) for (const scheme of ['dark', 'light']) jobs.push({ route, time: time || (/evening/.test(route) ? 'evening' : 'day'), width, scheme })
const res = await pool(jobs, 2, async (j) => {
  const { ctx, page, errs } = await open(b, j.route, { width: j.width, scheme: j.scheme, mock: { time: j.time } })
  await page.waitForTimeout(300)
  let v = []
  try { v = await runAxe(page) } catch (e) { v = [{ id: 'axe-error', impact: 'n/a', help: String(e).slice(0, 120), nodes: [{ target: '', html: '', summary: '' }] }] }
  await ctx.close()
  return { ...j, violations: v, errs }
})
await b.close()
save('axe.json', res)
const tot = {}; let nodes = 0
for (const r of res) for (const v of r.violations) { const k = `${v.id} (${v.impact})`; tot[k] = tot[k] || { n: 0, where: new Set(), sample: v.nodes[0] }; tot[k].n += v.nodes.length; nodes += v.nodes.length; tot[k].where.add(`${r.route}@${r.width}${r.scheme[0]}`) }
console.log(`runs: ${res.length}; violation nodes: ${nodes}; rules: ${Object.keys(tot).length}`)
for (const [k, x] of Object.entries(tot)) console.log(`- ${k}: ${x.n} nodes · ${[...x.where].slice(0, 8).join(', ')}${x.where.size > 8 ? ` +${x.where.size - 8}` : ''}\n    ${x.sample.target} · ${x.sample.html.replace(/\s+/g, ' ').slice(0, 140)}\n    ${x.sample.summary.replace(/\s+/g, ' ').slice(0, 200)}`)
const er = res.filter((r) => r.errs.length); if (er.length) console.log('page errors:', er.map((r) => `${r.route}: ${r.errs[0]}`).join(' | '))
