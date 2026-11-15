// Motion and transparency: reduced motion stops the orb, tickers, sheet transitions and the rolling timer
// digits while the meaning (numbers, time) remains; nothing flashes (>3 per second); reduced transparency
// (emulated through CDP) and more contrast make glass solid; forced colours keep focus and controls.
import fs from 'node:fs'; import path from 'node:path'
import { chromium, EXE, OUT, open } from './lib.mjs'
const browser = await chromium.launch({ executablePath: EXE })
const out = {}
const ANIMS = () => (document.getAnimations ? document.getAnimations() : []).filter((a) => a.playState === 'running').map((a) => {
  const t = a.effect?.getTiming?.() || {}; const tg = a.effect?.target
  const kf = a.effect?.getKeyframes?.() || []
  const props = [...new Set(kf.flatMap((k) => Object.keys(k).filter((p) => !['offset', 'easing', 'composite', 'computedOffset'].includes(p))))]
  return { name: a.animationName || a.transitionProperty || a.constructor.name, dur: Number(t.duration) || 0, iter: t.iterations, props, el: tg ? (tg.tagName.toLowerCase() + '.' + String(tg.className?.baseVal ?? tg.className).split(' ').slice(0, 2).join('.')) : '?' }
})
for (const reduced of [true, false]) {
  const key = reduced ? 'reduce' : 'no-preference'
  out[key] = {}
  for (const r of ['home', 'breath', 'breath/session?demo=run', 'focus/session?demo=run', 'ask?q=2&consent=1', 'review', 'day/evening']) {
    const { ctx, page } = await open(browser, r, { width: 390, reduced })
    await page.waitForTimeout(400)
    const a = await page.evaluate(ANIMS)
    const s1 = await page.screenshot(); const t1 = await page.evaluate(() => document.querySelector('[role="timer"]')?.textContent.trim() || document.querySelector('.ss-clock')?.getAttribute('aria-label') || null)
    await page.waitForTimeout(1300)
    const s2 = await page.screenshot(); const t2 = await page.evaluate(() => document.querySelector('[role="timer"]')?.textContent.trim() || null)
    const timerLabel = await page.evaluate(() => { const t = document.querySelector('[role="timer"]'); return t ? (t.getAttribute('aria-label') || t.innerText) : null })
    const same = Buffer.compare(s1, s2) === 0
    out[key][r] = { running: a.length, infinite: a.filter((x) => x.iter === Infinity).map((x) => `${x.el} ${x.name} ${x.dur}ms [${x.props.join(',')}]`).slice(0, 8), fast: a.filter((x) => x.dur > 0 && x.dur < 340 && x.iter === Infinity), screenIdentical: same, timer: t1 !== null ? { t1, t2, timerLabel } : null }
    if (r === 'breath/session?demo=run') fs.writeFileSync(path.join(OUT, `motion-breath-run-${key}.png`), s2)
    await ctx.close()
  }
  // sheet transition: open the ask sheet and read its animation
  const { ctx, page } = await open(browser, 'home', { width: 390, reduced })
  await page.click('.roundbtn'); await page.waitForTimeout(30)
  out[key].sheetOpen = await page.evaluate(() => { const s = document.querySelector('.ov-sheet'); const cs = s ? getComputedStyle(s) : null; return s ? { anim: cs.animationName, dur: cs.animationDuration, trans: cs.transitionDuration } : null })
  await ctx.close()
}
// reduced transparency via CDP, and contrast: more, forced colours
for (const mode of ['reduced-transparency', 'contrast-more', 'forced-colors']) {
  for (const scheme of ['dark', 'light']) {
    const ctxOpt = mode === 'contrast-more' ? { contrast: 'more' } : mode === 'forced-colors' ? { forcedColors: 'active' } : {}
    const { ctx, page } = await open(browser, 'home', { width: 390, scheme, ctxOpt })
    if (mode === 'reduced-transparency') {
      const cdp = await ctx.newCDPSession(page)
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] })
      await page.waitForTimeout(200)
    }
    const g = await page.evaluate(() => {
      const m = matchMedia('(prefers-reduced-transparency: reduce)').matches
      return { mq: m, layers: [...document.querySelectorAll('.app .glass')].slice(0, 6).map((e) => { const cs = getComputedStyle(e); return { cls: String(e.className).split(' ').slice(0, 2).join('.'), bf: cs.backdropFilter, bg: cs.backgroundColor } }) }
    })
    // the tab bar
    const tb = await page.evaluate(() => { const e = document.querySelector('.y-tabs'); if (!e) return null; const cs = getComputedStyle(e); return { bf: cs.backdropFilter, bg: cs.backgroundColor, cls: e.className } })
    await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await page.keyboard.press('Tab')
    await page.screenshot({ path: path.join(OUT, `mode-${mode}-${scheme}.png`) })
    out[`${mode}-${scheme}`] = { ...g, tabbar: tb }
    await ctx.close()
  }
}
await browser.close()
fs.writeFileSync(path.join(OUT, 'motion.json'), JSON.stringify(out, null, 1))
console.log(JSON.stringify(out, null, 1).slice(0, 9000))
