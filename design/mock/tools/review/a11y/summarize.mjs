import fs from 'node:fs'
const f = process.argv[2]; const res = JSON.parse(fs.readFileSync(f, 'utf8'))
const tot = {}; const byRule = {}; const byWhere = {}
for (const r of res) for (const v of r.violations || []) for (const n of v.nodes) {
  byWhere[n.where] = (byWhere[n.where] || 0) + 1
  if (n.where !== 'app' && n.where !== 'unknown') continue
  tot[v.impact] = (tot[v.impact] || 0) + 1
  const k = v.impact + ' ' + v.id
  byRule[k] ??= { n: 0, routes: new Set(), samples: new Map() }
  byRule[k].n++; byRule[k].routes.add(`${r.route}@${r.width}${r.scheme[0]}`)
  const key = n.target.replace(/:nth-child\(\d+\)/g, '')
  if (!byRule[k].samples.has(key) && byRule[k].samples.size < 8) byRule[k].samples.set(key, { html: n.html.slice(0, 160), summary: n.summary.slice(0, 200), data: n.data, at: `${r.route}@${r.width}${r.scheme[0]}` })
}
console.log('where', byWhere, '\napp totals', tot)
for (const [k, v] of Object.entries(byRule).sort()) {
  console.log(`\n### ${k}  nodes=${v.n}  runs=${v.routes.size}`)
  console.log('  routes:', [...new Set([...v.routes].map((s) => s.split('@')[0]))].join(', ').slice(0, 900))
  for (const [t, s] of v.samples) console.log('  -', t.slice(0, 120), '|', s.at, '|', s.html, '|', s.summary.replace(/\n/g, ' '), s.data && v.n ? JSON.stringify(s.data).slice(0, 200) : '')
}
const inc = {}
for (const r of res) for (const v of r.incomplete || []) for (const n of v.nodes) if (n.where === 'app') inc[r.route] = (inc[r.route] || 0) + 1
console.log('\nincomplete color-contrast nodes (app), total', Object.values(inc).reduce((a, b) => a + b, 0))
