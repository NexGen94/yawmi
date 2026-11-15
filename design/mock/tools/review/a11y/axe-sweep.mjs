// axe-core 4.10.2 on every registered route × 390/1440 × dark/light (toolbar off, size auto = the app only).
import fs from 'node:fs'; import path from 'node:path'
import { chromium, EXE, OUT, open, routes, runAxe, pool } from './lib.mjs'
const browser = await chromium.launch({ executablePath: EXE })
const list = await routes(browser)
if (!list.find((e) => e.route === 'mission')) list.push({ route: 'mission', chrome: 'full', id: 'mission' })
const jobs = []
for (const e of list) for (const width of [390, 1440]) for (const scheme of ['dark', 'light']) jobs.push({ ...e, width, scheme })
console.error(jobs.length, 'runs')
let done = 0
const res = await pool(jobs, 6, async (j) => {
  const { ctx, page, errs } = await open(browser, j.route, { width: j.width, scheme: j.scheme })
  try { const a = await runAxe(page); return { ...j, ...a, errs } }
  catch (e) { return { ...j, error: String(e).slice(0, 200) } }
  finally { await ctx.close(); if (++done % 40 === 0) console.error(done) }
})
await browser.close()
fs.writeFileSync(path.join(OUT, 'axe-routes.json'), JSON.stringify(res, null, 1))
console.log('written', res.length, 'errors', res.filter((r) => r.error).length)
