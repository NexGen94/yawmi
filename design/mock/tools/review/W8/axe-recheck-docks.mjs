// W8: a sticky dock (the save bar) sits over page content at the first scroll position, and axe measures the label
// behind it against the dock's button (a color-contrast false positive: the label is simply covered, not low-contrast).
// This re-checks every serious/critical run of design/mock/shots/W8/axe-routes.json: the same route, size and scheme, with the
// docks hidden (the page content alone), and says which findings survive. The docks' own text is already tested
// by the full sweep (with the docks shown): a finding INSIDE a dock is never dismissed here.
// Usage: node design/mock/tools/review/W8/axe-recheck-docks.mjs
import fs from 'node:fs'
import { chromium, EXE, open, runAxe } from '../a11y/lib.mjs'

const res = JSON.parse(fs.readFileSync('design/mock/shots/W8/axe-routes.json', 'utf8'))
const bad = res.filter((r) => (r.violations || []).some((v) => (v.impact === 'serious' || v.impact === 'critical') && v.nodes.some((n) => n.where === 'app')))
const b = await chromium.launch({ executablePath: EXE })
let surviving = 0, dismissed = 0
for (const r of bad) {
  const nodes = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').flatMap((v) => v.nodes.filter((n) => n.where === 'app').map((n) => ({ id: v.id, n })))
  const insideDock = nodes.filter((x) => /savedock|data-dock|savebar/.test(x.n.html + x.n.target))
  const { ctx, page } = await open(b, r.route, { width: r.width, scheme: r.scheme })
  await page.addStyleTag({ content: '[data-dock]{visibility:hidden !important}' })
  const again = await runAxe(page)
  const left = again.violations.filter((v) => (v.impact === 'serious' || v.impact === 'critical')).flatMap((v) => v.nodes.filter((n) => n.where === 'app').map((n) => `${v.id} ${n.target}`))
  surviving += left.length + insideDock.length
  dismissed += nodes.length - insideDock.length - Math.min(left.length, nodes.length - insideDock.length)
  console.log(`${left.length || insideDock.length ? 'FAIL' : 'ok  '} ${r.route} @${r.width} ${r.scheme}: first run ${nodes.length} node(s) (${insideDock.length} inside a dock), docks hidden: ${left.length} remain`)
  for (const l of left.slice(0, 4)) console.log('     -', l)
  await ctx.close()
}
console.log(`\nruns re-checked: ${bad.length} · findings that survive: ${surviving} · dismissed as dock overlap: ${dismissed}`)
await b.close()
process.exit(surviving ? 1 : 0)
