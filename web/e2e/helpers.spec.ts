import { expect, test } from '@playwright/test';

import { expectFocusRing } from './a11y';
import { expectTargets44 } from './shots';

// The checks of a11y.ts and shots.ts, run against small static pages, to prove that each of them can
// fail (R-handover M-20: the old ones passed on a ring that was transparent and on links 24 px tall).
// No server and no pairing: the page is the content of the test. A check that cannot fail is not a check.

/** Opens `html` and focuses the first control with the keyboard, so that `:focus-visible` applies. */
async function open(page: import('@playwright/test').Page, html: string): Promise<void> {
  await page.setContent(`<!doctype html><html lang="ar" dir="rtl"><body style="margin:0;background:#fff">${html}</body></html>`);
  await page.keyboard.press('Tab');
}

const RING = 'outline: 3px solid #197469; outline-offset: 2px;';

test.describe('expectFocusRing', () => {
  test('passes on an opaque ring that stands out from its surface', async ({ page }) => {
    await open(page, `<style>button:focus-visible { ${RING} }</style><div style="padding:8px"><button>حفظ</button></div>`);
    await expectFocusRing(page);
  });

  test('fails on a transparent ring', async ({ page }) => {
    await open(page, '<style>button:focus-visible { outline: 3px solid transparent; box-shadow: 0 0 0 3px #197469; }</style><button>حفظ</button>');
    await expect(expectFocusRing(page)).rejects.toThrow(/transparent|ring/);
  });

  test('fails on no outline, even with a shadow', async ({ page }) => {
    await open(page, '<style>button:focus-visible { outline: none; box-shadow: 0 0 0 3px #197469; }</style><button>حفظ</button>');
    await expect(expectFocusRing(page)).rejects.toThrow(/no outline/);
  });

  test('fails on a ring that is the colour of its surface', async ({ page }) => {
    await open(page, '<style>button:focus-visible { outline: 3px solid #ffffff; outline-offset: 2px; }</style><div style="padding:8px"><button>حفظ</button></div>');
    await expect(expectFocusRing(page)).rejects.toThrow(/3:1/);
  });

  test('fails on a ring that is too thin', async ({ page }) => {
    await open(page, '<style>button:focus-visible { outline: 1px solid #197469; }</style><button>حفظ</button>');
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
