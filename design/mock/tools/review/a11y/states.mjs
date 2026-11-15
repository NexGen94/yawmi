// Page states on every full-chrome route (390, dark): loading announces busy, error is announced
// (role=alert) and says how to recover, offline says what still works. The state is switched AFTER the
// page renders (as it would happen live), and a MutationObserver records what text appears inside
// live regions (what a screen reader would announce).
import fs from 'node:fs'; import path from 'node:path'
import { chromium, EXE, OUT, open, routes, pool } from './lib.mjs'
const browser = await chromium.launch({ executablePath: EXE })
let list = (await routes(browser)).filter((e) => e.chrome === 'full' && !['gallery', 'not-found'].includes(e.route.split('?')[0]))
if (!list.find((e) => e.route === 'mission')) list.push({ route: 'mission', chrome: 'full' })
const res = await pool(list, 5, async (e) => {
  const { ctx, page } = await open(browser, e.route, { width: 390 })
  const out = { route: e.route }
  try {
    for (const st of ['loading', 'error', 'offline', 'empty']) {
      await page.evaluate(() => {
        window.__ann = []
        const isLive = (n) => n && n.nodeType === 1 && n.closest('[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"]')
        window.__mo?.disconnect()
        window.__mo = new MutationObserver((ms) => { for (const m of ms) { const t = m.target.nodeType === 3 ? m.target.parentElement : m.target; const L = isLive(t) || [...m.addedNodes].map((n) => n.nodeType === 1 && (n.matches('[role="alert"],[role="status"],[aria-live]') ? n : null)).find(Boolean); if (L) window.__ann.push(((L.getAttribute('role') || 'live') + ': ' + L.textContent.replace(/\s+/g, ' ').trim()).slice(0, 120)) } })
        window.__mo.observe(document.body, { subtree: true, childList: true, characterData: true })
      })
      await page.evaluate((s) => window.__mock.set({ pageState: s }), st)
      await page.waitForTimeout(350)
      out[st] = await page.evaluate(() => {
        const busy = [...document.querySelectorAll('.app [aria-busy="true"]')]
        const alerts = [...document.querySelectorAll('.app [role="alert"]')].map((a) => ({ text: a.textContent.replace(/\s+/g, ' ').trim().slice(0, 110), action: [...a.querySelectorAll('button, a')].map((b) => b.textContent.trim()).join(' / ') }))
        const errNoRole = [...document.querySelectorAll('.app .banner.err')].filter((b) => !b.matches('[role="alert"]') && !b.closest('[role="alert"]')).length
        const off = [...document.querySelectorAll('.app .banner.off')].map((b) => ({ role: b.getAttribute('role'), text: b.textContent.replace(/\s+/g, ' ').trim().slice(0, 140) }))
        const empty = [...document.querySelectorAll('.app .state-msg')].map((b) => b.textContent.replace(/\s+/g, ' ').trim().slice(0, 100))
        const skel = document.querySelectorAll('.app .skel').length
        const skelHidden = [...document.querySelectorAll('.app .skel')].every((s) => s.closest('[aria-hidden="true"]') || s.getAttribute('aria-hidden') === 'true')
        const busyText = busy.map((b) => (b.getAttribute('aria-label') || '') + '|' + [...b.querySelectorAll('.sr')].map((s) => s.textContent).join(' ')).slice(0, 3)
        return { busy: busy.length, busyText, skel, skelHidden, alerts, errNoRole, off, empty, ann: [...new Set(window.__ann)].slice(0, 6) }
      })
      await page.evaluate(() => window.__mock.set({ pageState: 'normal' }))
      await page.waitForTimeout(200)
    }
  } catch (err) { out.error = String(err).slice(0, 160) } finally { await ctx.close() }
  return out
})
await browser.close()
fs.writeFileSync(path.join(OUT, 'states.json'), JSON.stringify(res, null, 1))
for (const r of res) console.log(`${r.route} | load busy=${r.loading?.busy} skel=${r.loading?.skel} ann=${JSON.stringify(r.loading?.ann)} | err alerts=${r.error?.alerts.length} noRole=${r.error?.errNoRole} act=${r.error?.alerts.map((a) => a.action).join(',')} ann=${JSON.stringify(r.error?.ann)} | off=${JSON.stringify(r.offline?.off?.map((o) => o.role + ':' + o.text.slice(0, 70)))} ann=${JSON.stringify(r.offline?.ann)} | empty=${JSON.stringify(r.empty?.empty)} ${r.error && r.error.length ? '' : ''}`)
