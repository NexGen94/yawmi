import { chromium, EXE, open } from './lib.mjs'
const b = await chromium.launch({ executablePath: EXE })
for (const r of ['day/morning?ai=morning', 'day/morning?consent=0', 'ask?q=2', 'ask?q=2&consent=1', 'habits/english-min?ind=open', 'review', 'settings?section=ai', 'goals?view=due', 'goals?view=tree', 'goals/O4', 'gallery']) {
  const { ctx, page } = await open(b, r, { width: 390 })
  const info = await page.evaluate(() => ({
    dialog: [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].map((d) => d.getAttribute('aria-labelledby') && document.getElementById(d.getAttribute('aria-labelledby'))?.textContent),
    buttons: [...document.querySelectorAll('.app button, .app a')].map((b) => (b.getAttribute('aria-label') || b.textContent.trim()).slice(0, 30)).filter((t) => /موافق|تفعيل|ضبط|نقل|تخصيص|بانتظار|تعديل|اقتراح|ملخص|توليد|المزاج|ذكاء/.test(t)).slice(0, 12),
  }))
  console.log(r, JSON.stringify(info))
  await ctx.close()
}
await b.close()
