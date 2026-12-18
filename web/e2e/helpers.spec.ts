import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

import { expectFocusRing, expectNoSeriousA11y, expectRingAtEveryTabStop } from './a11y';
import { expectNoGlobalShortcut, expectNoHijriOrEmoji, expectScheme, expectStillUnderReducedMotion } from './probes';
import { expectTargets44 } from './shots';

// The checks of a11y.ts and shots.ts, run against small static pages, to prove that each of them can
// fail (R-handover M-20: the old ones passed on a ring that was transparent and on links 24 px tall).
// No server and no pairing: the page is the content of the test. A check that cannot fail is not a check.

/** Opens `html` and focuses the first control with the keyboard, so that `:focus-visible` applies. */
async function open(page: import('@playwright/test').Page, html: string): Promise<void> {
  await page.setContent(`<!doctype html><html lang="ar" dir="rtl"><body style="margin:0;background:#fff">${html}</body></html>`);
  await page.keyboard.press('Tab');
}

const RING = 'outline: 3px solid #266595; outline-offset: 2px;';

test.describe('expectFocusRing', () => {
  test('passes on an opaque ring that stands out from its surface', async ({ page }) => {
    await open(page, `<style>button:focus-visible { ${RING} }</style><div style="padding:8px"><button>حفظ</button></div>`);
    await expectFocusRing(page);
  });

  test('fails on a transparent ring', async ({ page }) => {
    await open(page, '<style>button:focus-visible { outline: 3px solid transparent; box-shadow: 0 0 0 3px #266595; }</style><button>حفظ</button>');
    await expect(expectFocusRing(page)).rejects.toThrow(/transparent|ring/);
  });

  test('fails on no outline, even with a shadow', async ({ page }) => {
    await open(page, '<style>button:focus-visible { outline: none; box-shadow: 0 0 0 3px #266595; }</style><button>حفظ</button>');
    await expect(expectFocusRing(page)).rejects.toThrow(/no outline/);
  });

  test('fails on a ring that is the colour of its surface', async ({ page }) => {
    await open(page, '<style>button:focus-visible { outline: 3px solid #FFFFFF; outline-offset: 2px; }</style><div style="padding:8px"><button>حفظ</button></div>');
    await expect(expectFocusRing(page)).rejects.toThrow(/3:1/);
  });

  test('fails on a ring that is too thin', async ({ page }) => {
    await open(page, '<style>button:focus-visible { outline: 1px solid #266595; }</style><button>حفظ</button>');
    await expect(expectFocusRing(page)).rejects.toThrow(/thinner/);
  });

  test('fails when nothing has the focus', async ({ page }) => {
    await page.setContent('<p>لا شيء قابل للتركيز</p>');
    await expect(expectFocusRing(page)).rejects.toThrow(/nothing/);
  });
});

test.describe('expectTargets44', () => {
  const box = (css: string, tag = 'button', text = 'س'): string => `<${tag} ${tag === 'a' ? 'href="#x"' : ''} style="${css}">${text}</${tag}>`;

  test('passes on 44 by 44 controls and on a link inside a sentence', async ({ page }) => {
    await page.setContent(
      `<main>${box('display:inline-block;inline-size:44px;block-size:44px;padding:0')}` +
        `<p>اقرأ التفاصيل في <a href="#x">هذه الصفحة</a> قبل المتابعة.</p></main>`,
    );
    await expectTargets44(page);
  });

  test('fails on a control 44 tall and 41 wide (a digit chip)', async ({ page }) => {
    await page.setContent(`<main>${box('display:inline-block;inline-size:41px;block-size:44px;padding:0', 'button', '5')}</main>`);
    await expect(expectTargets44(page)).rejects.toThrow(/41x44/);
  });

  test('fails on a control 44 wide and 24 tall', async ({ page }) => {
    await page.setContent(`<main>${box('display:inline-block;inline-size:44px;block-size:24px;padding:0')}</main>`);
    await expect(expectTargets44(page)).rejects.toThrow(/44x24/);
  });

  test('fails on an inline link alone in a table cell (the goal links of M-3)', async ({ page }) => {
    await page.setContent('<table><tr><td><a href="#x">تفاصيل المخرج</a></td></tr></table>');
    await expect(expectTargets44(page)).rejects.toThrow(/تفاصيل المخرج/);
  });

  test('fails on an inline link alone in a list item', async ({ page }) => {
    await page.setContent('<ul><li><span>G-00000001</span><a href="#x">تفاصيل المخرج</a></li></ul>');
    await expect(expectTargets44(page)).rejects.toThrow(/تفاصيل المخرج/);
  });

  test('measures a checkbox by its label', async ({ page }) => {
    await page.setContent('<label style="display:flex;block-size:44px;inline-size:200px;align-items:center"><input type="checkbox" style="inline-size:24px;block-size:24px"> تذكير</label>');
    await expectTargets44(page);
  });
});

// W18: the two checks the release gate runs on every route, proved able to fail.
test.describe('expectNoSeriousA11y', () => {
  // a page of its own needs a title to be a whole document; the content sits in a landmark
  const page5 = (inner: string): string => `<title>اختبار</title><main><h1>عنوان</h1>${inner}</main>`;

  test('passes on text with enough contrast', async ({ page }) => {
    await open(page, page5('<p style="color:#1a1a1a">نص واضح</p>'));
    await expectNoSeriousA11y(page);
  });

  test('fails on text under 4.5:1 (contrast has zero allowed, at any impact)', async ({ page }) => {
    await open(page, page5('<p style="color:#b0b0b0">نص باهت</p>'));
    await expect(expectNoSeriousA11y(page)).rejects.toThrow(/color-contrast/);
  });

  // PR 146 e2e: axe takes a word whose joined glyphs are narrower than its letters drawn one by one
  // for an icon ligature and drops it from color-contrast, in no list at all. In the app's own font
  // that is about half the Arabic words («اليوم» among them). The font is the bundled one, so this
  // case is the same on every runner, unlike the system font of the case above.
  test('fails on dim Arabic text in the app font that axe would take for an icon ligature', async ({ page }) => {
    const woff2 = readFileSync(new URL('../node_modules/@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-400-normal.woff2', import.meta.url)).toString('base64');
    const face = `<style>@font-face { font-family: 'Plex'; src: url(data:font/woff2;base64,${woff2}) format('woff2'); }</style>`;
    await open(page, page5(`${face}<p style="font-family:'Plex';color:#b0b0b0">اليوم</p>`));
    await page.evaluate(() => document.fonts.ready);
    await expect(expectNoSeriousA11y(page)).rejects.toThrow(/color-contrast/);
  });
});

test.describe('expectRingAtEveryTabStop', () => {
  test('counts every stop and passes when all of them show a ring', async ({ page }) => {
    await open(page, `<style>button:focus-visible { ${RING} }</style><div style="padding:8px"><button>أول</button><button>ثان</button></div>`);
    // `open` already stands on the first button: one stop is left, then the focus leaves the page
    expect(await expectRingAtEveryTabStop(page, 10)).toBe(1);
  });

  // PR 146 e2e: a focus that falls to the body because its control left the page is not the end of the
  // tab order. Here focusing the third button takes the second and third out.
  test('fails when the focused control is taken out of the page, not ends the walk', async ({ page }) => {
    await open(
      page,
      `<style>button:focus-visible { ${RING} }</style><div style="padding:8px"><button>أول</button>` +
        `<div id="gone"><button>ثان</button><button onfocus="document.getElementById('gone').remove()">ثالث</button></div><button>رابع</button></div>`,
    );
    await expect(expectRingAtEveryTabStop(page, 10)).rejects.toThrow(/taken out of the page/);
  });

  test('fails at the stop that shows no ring', async ({ page }) => {
    await open(page, `<style>button:focus-visible { ${RING} } .bare:focus-visible { outline: none; }</style><div style="padding:8px"><button>أول</button><button class="bare">بلا حلقة</button></div>`);
    await expect(expectRingAtEveryTabStop(page, 10)).rejects.toThrow(/no outline|ring/);
  });
});

// V3-11: the probes of the matrix (probes.ts), each proved able to fail on a planted defect.
test.describe('expectNoGlobalShortcut (D-171)', () => {
  const body = '<main><h1>عنوان</h1><button>زر</button></main>';

  test('passes on a page that answers no key', async ({ page }) => {
    await page.setContent(body);
    await expectNoGlobalShortcut(page);
  });

  test('passes on a page whose only document listener is Escape', async ({ page }) => {
    await page.setContent(`${body}<script>document.addEventListener('keydown', (e) => { if (e.key === 'Escape') e.preventDefault(); });</script>`);
    await expectNoGlobalShortcut(page);
  });

  test('fails on a key that is taken (preventDefault) without doing anything visible', async ({ page }) => {
    await page.setContent(`${body}<script>document.addEventListener('keydown', (e) => { if (e.key === 'j') e.preventDefault(); });</script>`);
    await expect(expectNoGlobalShortcut(page)).rejects.toThrow(/«j»/);
  });

  test('fails on Ctrl+K that opens a dialog', async ({ page }) => {
    await page.setContent(
      `${body}<script>window.addEventListener('keydown', (e) => { if (e.ctrlKey && e.code === 'KeyK') { const d = document.createElement('div'); d.setAttribute('role', 'dialog'); d.textContent = 'بحث'; document.body.append(d); } });</script>`,
    );
    await expect(expectNoGlobalShortcut(page)).rejects.toThrow(/dialog/);
  });

  test('fails on a legacy handler that reads keyCode (75, the K key)', async ({ page }) => {
    await page.setContent(`${body}<script>document.addEventListener('keydown', (e) => { if (e.keyCode === 75) e.preventDefault(); });</script>`);
    await expect(expectNoGlobalShortcut(page)).rejects.toThrow(/«k»/);
  });

  test('fails on a legacy handler that reads which (191, the slash key)', async ({ page }) => {
    await page.setContent(`${body}<script>document.addEventListener('keydown', (e) => { if (e.which === 191) e.preventDefault(); });</script>`);
    await expect(expectNoGlobalShortcut(page)).rejects.toThrow(/«\/»/);
  });

  test('fails on the Arabic layout: «ظ» (the slash key) that moves the focus', async ({ page }) => {
    await page.setContent(`${body}<script>document.addEventListener('keydown', (e) => { if (e.key === 'ظ') document.querySelector('button').focus(); });</script>`);
    await expect(expectNoGlobalShortcut(page)).rejects.toThrow(/focus/);
  });

  test('fails on a key that changes the address', async ({ page }) => {
    await page.goto('about:blank');
    await page.setContent(`${body}<script>document.addEventListener('keydown', (e) => { if (e.key === 'g') history.pushState({}, '', '#goals'); });</script>`);
    await expect(expectNoGlobalShortcut(page)).rejects.toThrow(/address/);
  });
});

test.describe('expectStillUnderReducedMotion', () => {
  test('passes on a page whose animation stops under reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setContent(
      '<style>@keyframes spin { to { transform: rotate(1turn); } } .s { animation: spin 1s infinite; } @media (prefers-reduced-motion: reduce) { .s { animation: none; } }</style><main><div class="s">س</div></main>',
    );
    await expectStillUnderReducedMotion(page);
  });

  test('fails on a CSS animation that ignores reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setContent('<style>@keyframes spin { to { transform: rotate(1turn); } } .s { animation: spin 1s infinite; }</style><main><div class="s">س</div></main>');
    await expect(expectStillUnderReducedMotion(page)).rejects.toThrow(/spin/);
  });

  test('fails with the fake clock installed too (the meditation session runs on page.clock)', async ({ page }) => {
    await page.clock.install();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setContent('<style>@keyframes spin { to { transform: rotate(1turn); } } .s { animation: spin 1s infinite; }</style><main><div class="s">س</div></main>');
    await page.clock.fastForward(10_000);
    await expect(expectStillUnderReducedMotion(page)).rejects.toThrow(/spin/);
  });

  test('fails on a script animation that ignores reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setContent('<main><div id="x">س</div></main>');
    await page.evaluate(() => document.getElementById('x')?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 5000 }));
    await expect(expectStillUnderReducedMotion(page)).rejects.toThrow(/div#x/);
  });
});

test.describe('expectNoHijriOrEmoji', () => {
  test('passes on Gregorian dates and plain text', async ({ page }) => {
    await page.setContent('<main><p>الخميس 17 ديسمبر 2026</p><button aria-label="التالي">←</button></main>');
    await expectNoHijriOrEmoji(page);
  });

  test('fails on a Hijri month in the text', async ({ page }) => {
    await page.setContent('<main><p>6 رجب 1448 هـ</p></main>');
    await expect(expectNoHijriOrEmoji(page)).rejects.toThrow(/Hijri/);
  });

  test('fails on an emoji that only a screen reader hears (aria-label)', async ({ page }) => {
    await page.setContent('<main><button aria-label="🔔 التنبيهات">ت</button></main>');
    await expect(expectNoHijriOrEmoji(page)).rejects.toThrow(/🔔/);
  });

  test('fails on an emoji drawn by CSS content', async ({ page }) => {
    await page.setContent('<style>.b::before { content: "✅"; }</style><main><p class="b">تم</p></main>');
    await expect(expectNoHijriOrEmoji(page)).rejects.toThrow(/✅/);
  });
});

test.describe('expectScheme', () => {
  test('passes on a dark page at the width it claims', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setContent('<style>body { background: #0d2a33; } @media (prefers-color-scheme: light) { body { background: #fff; } }</style><main>س</main>');
    await expectScheme(page, { width: 390, scheme: 'dark' });
  });

  test('fails on a page pinned light while the cell asks for dark', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setContent('<style>body { background: #fff; }</style><main>س</main>');
    await expect(expectScheme(page, { width: 390, scheme: 'dark' })).rejects.toThrow(/brightness/);
  });

  test('fails on a window that is not the width of the cell', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.setContent('<main>س</main>');
    await expect(expectScheme(page, { width: 1440, scheme: 'light' })).rejects.toThrow(/width/);
  });
});
