// axe on the mock's own chrome: the yellow toolbar and the device frame (NOT the app). Reported apart.
import fs from 'node:fs'; import path from 'node:path'
import { chromium, EXE, OUT, open, runAxe } from './lib.mjs'
const b = await chromium.launch({ executablePath: EXE })
const out = []
for (const [size, vw] of [[390, 1440], [1440, 1440]]) for (const scheme of ['dark', 'light']) {
  const { ctx, page } = await open(b, 'home', { width: vw, scheme, mock: { toolbar: 'open', size } })
  const a = await runAxe(page)
  const v = a.violations.map((x) => ({ id: x.id, impact: x.impact, nodes: x.nodes.filter((n) => n.where !== 'app').map((n) => ({ where: n.where, target: n.target, html: n.html.slice(0, 120), data: n.data })) })).filter((x) => x.nodes.length)
  out.push({ size, scheme, v })
  await page.screenshot({ path: path.join(OUT, `toolbar-${size}-${scheme}.png`) })
  await ctx.close()
}
await b.close()
fs.writeFileSync(path.join(OUT, 'axe-toolbar.json'), JSON.stringify(out, null, 1))
for (const o of out) { console.log('==', o.size, o.scheme); for (const x of o.v) console.log(` ${x.impact} ${x.id} ×${x.nodes.length}`, x.nodes.slice(0, 3).map((n) => `${n.where} ${n.target} ${n.data ? JSON.stringify(n.data).slice(0, 90) : ''}`).join(' || ')) }
