import type { Locator, Page } from '@playwright/test';

import { expectFocusRing, expectNoSeriousA11y, expectRingAtEveryTabStop, settleAnimations } from './a11y';
import { expect, PROJECT_DATA, test } from './fixtures';
import { expectNoGlobalShortcut, expectNoHijriOrEmoji, expectScheme, expectStillUnderReducedMotion } from './probes';
import { expectLayerFits, expectNoHorizontalScroll, expectTargets44 } from './shots';
import { CASES, type PageCase, settle, settleLayout } from './sweep';

// V3-11 (plan section 7, wave 5): every route and every state that has no address of its own, at the two widths
// of the design (390, a phone, and 1440, a wide desktop) in both colour schemes. The projects of the config only
// give 1280 light, 390 light and 390 dark, so nothing else checked axe or the keyboard at 1440, or the dark scheme
// on a desktop. Each cell checks: the cell is what it claims (width, layout, scheme), no serious or critical axe
// violation and no contrast one (minor and moderate findings go to `YAWMI_A11Y_REPORT` when it is set), no
// sideways scroll, every control 44 by 44, no Hijri date and no colour emoji as drawn, and a focus ring at every
// stop of the Tab order. Each route then gets two passes more: no key is a shortcut (D-171), at both widths, and
// nothing moves under reduced motion. A cell that fails does not stop the others: the test reports them all.
//
// One project runs it (desktop): the cells set their own width and scheme, so another project would only repeat
// them. The habit pages use the desktop project's own habit.

type Scheme = 'light' | 'dark';
interface Cell {
  width: number;
  scheme: Scheme;
}

const CELLS: readonly Cell[] = [
  { width: 1440, scheme: 'light' },
  { width: 1440, scheme: 'dark' },
  { width: 390, scheme: 'light' },
  { width: 390, scheme: 'dark' },
];

/** Pages and views that `CASES` does not list: the template library of the habits page, and the settings
 *  opened at each of their sections (`?section=`, src/pages/settings/sections.ts). */
const EXTRA: readonly PageCase[] = [{ slug: 'habits-library', path: '/habits?library=1', heading: 'مكتبة القوالب' }];

const SETTINGS_SECTIONS = [
  'profile',
  'notifications',
  'nudges',
  'day-reminders',
  'rest-day',
  'weekly-review',
  'display',
  'calendar',
  'targets',
  'ai',
  'ai-style',
  'session',
  'privacy',
] as const;

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the cells set their own width and scheme: one project runs them');
  // 4 cells and 2 passes of a whole page each
  test.setTimeout(4 * 60_000);
});

/** The window of `cell`, in its scheme, with motion as the person has it by default. */
async function enterCell(page: Page, cell: Cell): Promise<void> {
  await page.setViewportSize({ width: cell.width, height: cell.width >= 1200 ? 900 : 844 });
  await page.emulateMedia({ colorScheme: cell.scheme, reducedMotion: 'no-preference' });
}

/** The checks of one cell on the page as it is now. `layer`: a layer is open (a dialog, a drawer, a sheet or the
 *  quick log's panel): it must be whole in the window, and a dialog or a drawer must fit as expectLayerFits says. */
async function inspectCell(page: Page, cell: Cell, layer?: Locator): Promise<void> {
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

/** Runs `step` in every cell, and keeps going when one fails: the failures are reported together at the end. */
async function eachCell(page: Page, step: (cell: Cell) => Promise<void>): Promise<void> {
  const failures: string[] = [];
  for (const cell of CELLS) {
    try {
      await enterCell(page, cell);
      await step(cell);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`[${cell.width} ${cell.scheme}] ${message.split('\n').slice(0, 14).join('\n')}`);
    }
  }
  expect(failures, 'cells that failed').toEqual([]);
}

/** The two passes after the cells: with the focus on the page no key does anything (at the width the cells
 *  ended on, 390, then at 1440), and under reduced motion nothing moves. `close`: the state is ended after each
 *  pass (a running session), so it is opened again for the first. */
async function keysAndMotion(page: Page, open: () => Promise<void>, close?: () => Promise<void>): Promise<void> {
  if (close) await open();
  await expectNoGlobalShortcut(page);
  await close?.();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await open();
  await settleLayout(page);
  await settleAnimations(page);
  await expectStillUnderReducedMotion(page);
  await expectNoGlobalShortcut(page);
  await close?.();
}

for (const c of [...CASES, ...EXTRA]) {
  test(`${c.slug}: 390 and 1440, light and dark; no shortcut; still under reduced motion`, async ({ paired: page, projectName }) => {
    const path = typeof c.path === 'string' ? c.path : c.path(PROJECT_DATA[projectName].tickCode);
    const open = async (): Promise<void> => {
      await page.goto(path);
      await settle(page, c.heading);
    };
    await eachCell(page, async (cell) => {
      await open();
      await inspectCell(page, cell);
    });
    await keysAndMotion(page, open);
  });
}

// The pages shown without a session: a fresh browser, no pairing.
for (const { route, path, ready } of [
  { route: '/pair', path: '/pair', ready: (page: Page) => settle(page, 'الإقران') },
  { route: '/login', path: '/login', ready: (page: Page) => settle(page, 'الدخول') },
  { route: '/login/callback', path: '/login/callback', ready: (page: Page) => expect(page.locator('.login-error')).toBeVisible() },
]) {
  test(`${route} (no session): 390 and 1440, light and dark; no shortcut; still under reduced motion`, async ({ page }) => {
    const open = async (): Promise<void> => {
      await page.goto(path);
      await ready(page);
    };
    await eachCell(page, async (cell) => {
      await open();
      await inspectCell(page, cell);
    });
    await keysAndMotion(page, open);
  });
}
// route: /pair
// route: /login
// route: /login/callback
// (the three pages above, by the list of the loop)

// The meditation session has an address but is reached by its start button (a cold visit goes back to /meditate).
// Its three views: the settle, the minutes running, the question. Nothing is written: the session is left on the
// question, and the browser is closed with it.
// route: /meditate/session
test('meditate-session: the settle, the minutes and the question at 390 and 1440, light and dark', async ({ paired: page }) => {
  await page.clock.install();
  await eachCell(page, async (cell) => {
    await page.goto('/meditate');
    await settle(page, 'التأمل');
    await page.getByRole('button', { name: 'بدء التأمل' }).click();
    await expect(page.getByText(/تبدأ الجلسة بعد/)).toBeVisible();
    await inspectCell(page, cell);
    await page.clock.fastForward(10_000);
    await expect(page.getByRole('timer')).toBeVisible();
    await inspectCell(page, cell);
    await expectNoGlobalShortcut(page);
    await page.clock.fastForward(60_000);
    await page.getByRole('button', { name: 'إنهاء' }).click();
    await expect(page.getByText('كيف كان الذهن في هذه الجلسة؟')).toBeVisible();
    await inspectCell(page, cell);
  });
});

// The focus and the breathing sessions have their own routes (V3-09, D-171 #15), reached by «بدء» on the start
// page (a cold visit goes back to it). Each cell starts one and ends it as pages.spec.ts does: the focus is
// discarded (no record), and the breath, which has run more than a second by then, has its question skipped.
// route: /focus/session
// route: /breath/session
const SESSIONS = [
  {
    slug: 'focus-session',
    start: '/focus',
    heading: 'التركيز',
    running: (page: Page) => expect(page.getByRole('timer')).toBeVisible(),
    end: async (page: Page) => {
      await page.getByRole('button', { name: 'إنهاء', exact: true }).click();
      await page.getByRole('button', { name: 'تجاهل الجلسة' }).click();
      await expect(page).toHaveURL(/\/focus$/, { timeout: 15_000 });
    },
  },
  {
    slug: 'breath-session',
    start: '/breath',
    heading: 'التنفّس',
    running: (page: Page) => expect(page.getByRole('img', { name: /فقاعة التنفّس/ })).toBeVisible(),
    end: async (page: Page) => {
      // a time left that is not a whole minute: more than a second has run, so ending it asks the question
      await expect(page.getByText(/^المتبقي \d+:(?!00)\d\d$/)).toBeVisible();
      await page.getByRole('button', { name: 'إنهاء', exact: true }).click();
      await expect(page.getByRole('group', { name: 'الشعور بعد الجلسة' })).toBeVisible();
      await page.getByRole('button', { name: 'تجاوز' }).click();
      await expect(page).toHaveURL(/\/breath$/);
    },
  },
] as const;

for (const { slug, start, heading, running, end } of SESSIONS) {
  test(`${slug}: running at 390 and 1440, light and dark; no shortcut; still under reduced motion`, async ({ paired: page }) => {
    const open = async (): Promise<void> => {
      await page.goto(start);
      await settle(page, heading);
      await page.getByRole('button', { name: 'بدء', exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${start}/session$`));
      await running(page);
    };
    const close = (): Promise<void> => end(page);
    await eachCell(page, async (cell) => {
      await open();
      try {
        await inspectCell(page, cell);
      } finally {
        await close();
      }
    });
    await keysAndMotion(page, open, close);
  });
}

/** «جديد» in the top bar (640 px and up) or the round «+» of the bottom bar, then `item` of its menu. */
async function openNew(page: Page, cell: Cell, item: 'مهمة' | 'موعد' | 'تسجيل عادة'): Promise<void> {
  const opener =
    cell.width >= 640 ? page.getByRole('banner').getByRole('button', { name: 'جديد' }) : page.getByRole('navigation', { name: 'التنقل الرئيسي' }).getByRole('button', { name: 'إضافة سريعة' });
  await opener.click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

// The layers over a page: the assistant's side panel (the header's «سؤال», the pill at 1440 and the capsule at
// 390), and the three quick adds of «جديد» / «+». Each must fit the window, keep Tab inside, and give the focus
// back to its opener on Escape.
test('the assistant panel at 390 and 1440, light and dark: fits, rings, Escape returns the focus', async ({ paired: page }) => {
  await eachCell(page, async (cell) => {
    await page.goto('/day');
    await settle(page, 'اليوم');
    const opener = page.getByRole('banner').getByRole('button', { name: 'سؤال' });
    await opener.click();
    const panel = page.getByRole('dialog', { name: 'مساعد يومي' });
    await expect(panel).toBeVisible();
    await expect(panel.getByLabel('السؤال')).toBeFocused();
    await inspectCell(page, cell, panel);
    expect(await panel.evaluate((el) => el.contains(document.activeElement)), 'Tab stays inside the panel').toBe(true);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(opener).toBeFocused();
    await expectFocusRing(page);
  });
});

test('the quick adds (task, appointment, habit log) at 390 and 1440, light and dark', async ({ paired: page }) => {
  const layers = [
    { item: 'مهمة', dialog: 'مهمة جديدة' },
    { item: 'موعد', dialog: 'جديد' },
    { item: 'تسجيل عادة', dialog: 'تسجيل عادة' },
  ] as const;
  await eachCell(page, async (cell) => {
    for (const { item, dialog } of layers) {
      await page.goto('/');
      await settle(page, 'الرئيسية');
      await openNew(page, cell, item);
      // the quick log is a sheet (a dialog) on a phone and a panel beside its opener (a region) from 640 px
      const role = item === 'تسجيل عادة' && cell.width >= 640 ? 'region' : 'dialog';
      const layer = page.getByRole(role, { name: dialog, exact: true });
      await expect(layer).toBeVisible();
      await inspectCell(page, cell, layer);
      await page.keyboard.press('Escape');
      await expect(layer).toBeHidden();
    }
  });
});

// The settings opened at each section: the section's heading takes the focus, shows the ring, and is not hidden
// under the sticky bars of the window.
test('settings at each ?section=, at 390 and 1440, light and dark: the heading has the focus, in view', async ({ paired: page }) => {
  await eachCell(page, async () => {
    for (const section of SETTINGS_SECTIONS) {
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
      const hidden = (): Promise<string | null> => page.evaluate(() => {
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
    }
  });
});
