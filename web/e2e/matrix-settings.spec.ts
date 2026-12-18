import { SECTION_IDS } from '../src/pages/settings/sections';
import { expectFocusRing, settleAnimations } from './a11y';
import { expect, test } from './fixtures';
import { CELLS, cellName, enterCell } from './matrix';
import { settle } from './sweep';

// The settings opened at each section (`?section=`, every one of src/pages/settings/sections.ts), in each cell of
// the matrix (e2e/matrix.ts): the section's heading takes the focus, shows the ring, and is not hidden under the
// sticky bars of the window. One test per section and cell.

test.describe.configure({ mode: 'parallel' });

for (const section of SECTION_IDS) {
  for (const cell of CELLS) {
    test(`settings?section=${section} ${cellName(cell)}: the heading has the focus, in view`, async ({ paired: page }) => {
      await enterCell(page, cell);
      await page.goto(`/settings?section=${section}`);
      await settle(page, 'الإعدادات');
      await expect
        .poll(() => page.evaluate((id) => document.getElementById(id)?.contains(document.activeElement) ?? false, `settings-${section}`), {
          message: `the focus is in the card of ${section}`,
        })
        .toBe(true);
      await settleAnimations(page);
      await expectFocusRing(page);
      // the page scrolls to the section smoothly when motion is allowed: the place that counts is where it stops
      const hidden = (): Promise<string | null> =>
        page.evaluate(() => {
          const el = document.activeElement as HTMLElement;
          const box = el.getBoundingClientRect();
          const bars = [...document.querySelectorAll<HTMLElement>('header, .top-bar, .bottom-bar, nav')].filter((b) => ['fixed', 'sticky'].includes(getComputedStyle(b).position));
          const cover = bars.find((b) => {
            const r = b.getBoundingClientRect();
            return r.bottom > box.top + 1 && r.top < box.bottom - 1 && r.right > box.left && r.left < box.right;
          });
          return box.bottom > innerHeight || box.top < 0 ? 'outside the window' : cover ? `under ${cover.tagName.toLowerCase()}.${cover.className}` : null;
        });
      await expect.poll(hidden, { message: `the heading of ${section}`, timeout: 5_000 }).toBeNull();
    });
  }
}
