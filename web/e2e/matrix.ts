import type { Locator, Page } from '@playwright/test';

import { expectNoSeriousA11y, expectRingAtEveryTabStop, settleAnimations } from './a11y';
import { expect } from './fixtures';
import { expectNoGlobalShortcut, expectScheme, expectNoHijriOrEmoji, expectStillUnderReducedMotion } from './probes';
import { expectLayerFits, expectNoHorizontalScroll, expectTargets44 } from './shots';
import { settleLayout } from './sweep';

// V3-11 (plan section 7, wave 5): the matrix runs every route and every state that has no address of its own at
// the two widths of the design (390, a phone, and 1440, a wide desktop) in both colour schemes. The projects of
// the config only give 1280 light, 390 light and 390 dark, so nothing else checked axe or the keyboard at 1440,
// or the dark scheme on a desktop. Each cell checks: the cell is what it claims (width, layout, scheme), no
// serious or critical axe violation and no contrast one (minor and moderate findings go to `YAWMI_A11Y_REPORT`
// when it is set), no sideways scroll, every control 44 by 44, no Hijri date and no colour emoji as drawn, and a
// focus ring at every stop of the Tab order. Each route then gets two passes more: no key is a shortcut (D-171),
// at both widths, and nothing moves under reduced motion.
//
// The matrix is split in files (matrix-*.spec.ts), and each test is one route in one cell or one pass, well
// under the 30 s limit of a test. Each file runs its tests in parallel mode, so `--shard` deals out tests, not
// files, and the matrix spreads over every shard of the CI job. Only the desktop project runs them (the config
// ignores them in the others): a cell sets its own width and scheme, so another project would only repeat it.
// The file names avoid the endings `pages.spec.ts` and `a11y.spec.ts`, which the dark and WebKit projects run.

export type Scheme = 'light' | 'dark';
export interface Cell {
  width: number;
  scheme: Scheme;
}

export const CELLS: readonly Cell[] = [
  { width: 1440, scheme: 'light' },
  { width: 1440, scheme: 'dark' },
  { width: 390, scheme: 'light' },
  { width: 390, scheme: 'dark' },
];

/** `[1440 dark]`, for the title of a test. */
export const cellName = (cell: Cell): string => `[${cell.width} ${cell.scheme}]`;

/** The window of `cell`, in its scheme, with motion as the person has it by default. */
export async function enterCell(page: Page, cell: Cell): Promise<void> {
  await page.setViewportSize({ width: cell.width, height: cell.width >= 1200 ? 900 : 844 });
  await page.emulateMedia({ colorScheme: cell.scheme, reducedMotion: 'no-preference' });
}

/** The checks of one cell on the page as it is now. `layer`: a layer is open (a dialog, a drawer, a sheet or the
 *  quick log's panel): it must be whole in the window, and a dialog or a drawer must fit as expectLayerFits says. */
export async function inspectCell(page: Page, cell: Cell, layer?: Locator): Promise<void> {
  await settleLayout(page);
  await expectScheme(page, cell);
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await expectTargets44(page);
  await expectNoHijriOrEmoji(page);
  if (layer) {
    await settleAnimations(page);
    await expect(layer, 'the layer is whole in the window').toBeInViewport({ ratio: 1 });
    if ((await page.locator('.dialog, .drawer').count()) > 0) await expectLayerFits(page);
  } else await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  expect(await expectRingAtEveryTabStop(page, 60), 'the page has a tab order').toBeGreaterThan(0);
}

/** With the focus on the page no key does anything, at 390 then at 1440. `close`: the state is ended after each
 *  width (a running session), so it is opened again for the next. */
export async function keysPass(page: Page, open: () => Promise<void>, close?: () => Promise<void>): Promise<void> {
  for (const width of [390, 1440]) {
    await enterCell(page, { width, scheme: 'light' });
    await open();
    await expectNoGlobalShortcut(page);
    await close?.();
  }
}

/** Under reduced motion nothing moves, at 1440. `close`: the state is ended after the check. */
export async function motionPass(page: Page, open: () => Promise<void>, close?: () => Promise<void>): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await open();
  await settleLayout(page);
  await settleAnimations(page);
  await expectStillUnderReducedMotion(page);
  await close?.();
}
