import type { Page, Route } from '@playwright/test';

import { expectNoSeriousA11y, expectRingAtEveryTabStop, settleAnimations } from './a11y';
import { expect, PROJECT_DATA, test } from './fixtures';
import { seededDay } from './seeded-day';
import { expectActiveChoiceVisible, expectNoDefaultLinks, expectNoHorizontalScroll, expectTargets44, shot } from './shots';

// Every route of design section 3, in its three states: as loaded, with the server failing, and
// offline from the saved copy. Each state gets the same three checks: no serious or critical axe
// violation, no sideways scroll (the 390 project is the one that can fail it), and a screenshot
// that the design review reads. The screens' own journeys live in the other specs; this one is the
// sweep that visits them all.

interface PageCase {
  /** The name of the screenshots. */
  slug: string;
  /** The path to visit; a function when the project's own habit is in it. */
  path: string | ((habit: string) => string);
  /** The page heading (`h1`). */
  heading: string | RegExp;
}

const CASES: readonly PageCase[] = [
  { slug: 'home', path: '/', heading: 'الرئيسية' },
  { slug: 'day-morning', path: '/day/morning', heading: 'يومية الصباح' },
  { slug: 'day-evening', path: '/day/evening', heading: 'يومية المساء' },
  { slug: 'day', path: '/day', heading: 'اليوم' },
  { slug: 'day-log', path: '/day/log', heading: 'الحماس والامتنان' },
  { slug: 'habits', path: '/habits', heading: 'العادات' },
  { slug: 'habit-new', path: '/habits/new', heading: /عادة جديدة/ },
  // V3-08: the first-habit wizard
  { slug: 'habit-first', path: '/habits/first', heading: 'العادة الأولى' },
  { slug: 'achievements', path: '/habits/achievements', heading: 'إنجازاتي' },
  { slug: 'habit-detail', path: (habit) => `/habits/${habit}`, heading: /./ },
  { slug: 'habit-edit', path: (habit) => `/habits/${habit}/edit`, heading: /./ },
  { slug: 'calendar-week', path: `/calendar?view=week&day=${seededDay()}`, heading: 'التقويم' },
  { slug: 'calendar-month', path: `/calendar?view=month&day=${seededDay()}`, heading: 'التقويم' },
  { slug: 'calendar-agenda', path: `/calendar?view=agenda&day=${seededDay()}`, heading: 'التقويم' },
  { slug: 'week', path: `/week?start=${seededDay()}`, heading: 'هذا الأسبوع' },
  { slug: 'tasks', path: '/tasks', heading: 'المهام' },
  { slug: 'tasks-done', path: '/tasks?scope=done', heading: 'المهام' },
  { slug: 'goals-tree', path: '/goals?view=tree', heading: 'الأهداف' },
  { slug: 'goals-table', path: '/goals?view=table', heading: 'الأهداف' },
  { slug: 'goals-due', path: '/goals?view=due', heading: 'الأهداف' },
  { slug: 'goals-timeline', path: '/goals?view=timeline', heading: 'الأهداف' },
  { slug: 'goals-horizons', path: '/goals?view=horizons', heading: 'الأهداف' },
  { slug: 'goal-detail', path: '/goals/G-00000001', heading: /الهدف التجريبي الأول/ },
  { slug: 'review-week', path: '/review?tab=week', heading: 'المراجعة' },
  { slug: 'review-journal', path: '/review?tab=journal', heading: 'المراجعة' },
  { slug: 'review-mood', path: '/review?tab=mood', heading: 'المراجعة' },
  { slug: 'focus', path: '/focus', heading: 'التركيز' },
  { slug: 'breath', path: '/breath', heading: 'التنفّس' },
  { slug: 'meditate', path: '/meditate', heading: 'التأمل' },
  { slug: 'ask', path: '/ask', heading: 'مساعد يومي' },
  { slug: 'mission', path: '/mission', heading: 'رسالتي ورؤيتي' },
  { slug: 'settings', path: '/settings', heading: 'الإعدادات' },
  // W15: the public documents and the page a deleted account lands on
  { slug: 'privacy', path: '/privacy', heading: 'سياسة الخصوصية' },
  { slug: 'terms', path: '/terms', heading: 'شروط الاستخدام' },
  { slug: 'account-deleted', path: '/account-deleted?s=done', heading: 'تم حذف الحساب' },
  // W18: the fallback route (`<Route default>`) for a path the app does not know
  { slug: 'not-found', path: '/no-such-page', heading: 'الصفحة غير موجودة' },
];

/** The page has drawn what it will draw: its heading is there and no placeholder is left. */
async function settle(page: Page, heading: string | RegExp): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name: heading }).first()).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

/** The three checks and the screenshot of the page as it is now. */
async function inspect(page: Page, slug: string): Promise<void> {
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await expectNoDefaultLinks(page);
  await expectActiveChoiceVisible(page);
  await expectTargets44(page);
  await shot(page, slug);
}

/** W18: the loaded page at the two widths the projects do not have (768, a tablet, and 1440, a wide
 *  desktop): no sideways scroll and every control at least 44 px, then the window goes back to the
 *  project's own size. */
async function inspectWidths(page: Page): Promise<void> {
  const original = page.viewportSize();
  try {
    for (const width of [768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await settleLayout(page);
      await expectNoHorizontalScroll(page);
      await expectTargets44(page);
    }
  } finally {
    if (original) {
      await page.setViewportSize(original);
      await settleLayout(page);
    }
  }
}

/** After a change of width: two frames, so the layout of the new width is drawn, then the shell's own
 *  layout for that width, then the animations it started. PR 146 e2e: a width across 640 px (mobile's
 *  390 and 768) makes the shell swap its sidebar for the top and bottom bars, and that swap may land a
 *  frame after the resize; what follows (the measures at 768, the keyboard walk at 390) must see the page
 *  as it is at that width, not controls about to be taken out. */
async function settleLayout(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await page.waitForFunction(() => {
    const shell = document.querySelector('.shell');
    return shell === null || shell.getAttribute('data-layout') === (matchMedia('(min-width: 640px)').matches ? 'wide' : 'narrow');
  });
  await settleAnimations(page);
}

/** W18: the keyboard user's path through the page as it is now, from its start: every stop shows a
 *  focus ring, and there is at least one stop. */
async function inspectKeyboard(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  expect(await expectRingAtEveryTabStop(page, 60), 'the page has a tab order').toBeGreaterThan(0);
}

/** The server fails every call but the session's own (pairing and refresh), as a 500 does. */
async function failServer(page: Page): Promise<void> {
  await page.route('**/v1/**', (route: Route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.startsWith('/v1/auth/') || pathname.startsWith('/v1/devices/')) return route.fallback();
    return route.fulfill({ status: 500, contentType: 'application/json', body: '{"detail":"e2e"}' });
  });
}

/** The server answers nothing until `release()` is called (the session's own calls pass): the page
 *  shows its loading state meanwhile. */
async function holdServer(page: Page): Promise<() => void> {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/v1/**', async (route: Route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.startsWith('/v1/auth/') || pathname.startsWith('/v1/devices/')) return route.fallback();
    await gate;
    return route.fallback();
  });
  return () => {
    release();
  };
}

/** The page is controlled by the service worker, so a navigation while offline is served from it. */
async function waitForServiceWorker(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (await page.evaluate(() => navigator.serviceWorker.controller !== null)) return;
    await page.reload();
  }
  throw new Error('the service worker never took control of the page');
}

for (const c of CASES) {
  test(`${c.slug}: loaded, server failing, and offline`, async ({ paired: page, context, projectName }) => {
    const path = typeof c.path === 'string' ? c.path : c.path(PROJECT_DATA[projectName].tickCode);

    // Loading: the server holds its answers, the page shows what it shows meanwhile (skeletons).
    const release = await holdServer(page);
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await expectNoSeriousA11y(page);
    await expectNoHorizontalScroll(page);
    await shot(page, `${c.slug}-loading`);
    release();
    // The held answers come: the page finishes drawing before the route is taken away.
    await settle(page, c.heading);
    await page.unroute('**/v1/**');

    // As loaded.
    await page.goto(path);
    await settle(page, c.heading);
    await inspect(page, c.slug);
    await inspectWidths(page);
    await inspectKeyboard(page);

    // The server fails: the page says so and offers a retry, and still passes the three checks.
    await failServer(page);
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await expect(page.locator('main .skeleton')).toHaveCount(0);
    await inspect(page, `${c.slug}-error`);
    await page.unroute('**/v1/**');

    // Offline: the saved copy of what was loaded above.
    await page.goto(path);
    await settle(page, c.heading);
    await waitForServiceWorker(page);
    await context.setOffline(true);
    try {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await expect(page.locator('main .skeleton')).toHaveCount(0);
      await inspect(page, `${c.slug}-offline`);
    } finally {
      await context.setOffline(false);
    }
  });
}

// route: /pair
test('pair: as loaded, a refused code, and offline', async ({ page, context }) => {
  await page.goto('/pair');
  await settle(page, 'الإقران');
  await inspect(page, 'pair');
  await inspectWidths(page);
  await inspectKeyboard(page);

  // A refused code, answered by the test itself: a real failed pairing would count against the
  // server's limit of 20 failures in ten minutes, which the suite never touches.
  await page.route('**/v1/auth/pair', (route) =>
    route.fulfill({ status: 401, contentType: 'application/json', body: '{"detail":"الكود غير صالح أو منتهٍ"}' }),
  );
  await page.getByLabel('كود الإقران').fill('XXXXXXXX');
  await page.getByRole('button', { name: 'إقران هذا الجهاز' }).click();
  await expect(page.getByText('الكود غير صالح أو منتهٍ').first()).toBeVisible();
  await inspect(page, 'pair-error');
  await page.unroute('**/v1/auth/pair');

  await waitForServiceWorker(page);
  await context.setOffline(true);
  try {
    await page.goto('/pair');
    await expect(page.getByText('يحتاج اتصالاً')).toBeVisible();
    await inspect(page, 'pair-offline');
  } finally {
    await context.setOffline(false);
  }
});

// Review of #72, M3 (WCAG 2.2 Focus Not Obscured): tabbing down a page taller than the window at 390,
// every control that takes the focus is above the fixed bottom bar.
test('focus: no control the keyboard reaches is hidden behind the bottom bar at 390', async ({ paired: page, projectName }) => {
  test.skip(projectName !== 'mobile', 'the bottom bar exists under 640 px only');
  await page.goto('/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'الإعدادات' })).toBeVisible();
  const barTop = await page.getByRole('navigation', { name: 'التنقل الرئيسي' }).evaluate((el) => el.getBoundingClientRect().top);
  let checked = 0;
  for (let i = 0; i < 60; i += 1) {
    await page.keyboard.press('Tab');
    const box = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body || el.closest('.bottom-bar')) return null;
      const r = el.getBoundingClientRect();
      return { bottom: r.bottom, name: el.textContent?.trim().slice(0, 30) ?? el.tagName };
    });
    if (!box) continue;
    checked += 1;
    expect(box.bottom, box.name).toBeLessThanOrEqual(barTop);
  }
  expect(checked).toBeGreaterThan(10);
});

// D-106 (W9): under 640px the bar holds four tabs and the round «+»; the pages of «التقدّم» open with a switch.
test('bottom bar: four tabs and «+» at 390, and the section switch on the review', async ({ paired: page, projectName }) => {
  test.skip(projectName !== 'mobile', 'the bottom bar exists under 640 px only');
  const bar = page.getByRole('navigation', { name: 'التنقل الرئيسي' });
  await expect(bar.getByRole('link')).toHaveText(['الرئيسية', 'اليوم', 'التقدّم', 'الجلسات']);
  await expect(bar.getByRole('button', { name: 'إضافة سريعة' })).toBeVisible();
  await page.goto('/review');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const section = page.getByRole('navigation', { name: 'أقسام التقدّم' });
  await expect(section.getByRole('link')).toHaveText(['المهام', 'العادات', 'الأهداف', 'المراجعة']);
  await expect(section.getByRole('link', { name: 'المراجعة' })).toHaveAttribute('aria-current', 'page');
  await inspect(page, 'section-switch');
});

// D-106 (W9), the replacement of the «المزيد» sheet: «+» offers the quick adds, «تسجيل عادة» opens the quick log as a
// sheet, Escape closes it, and the focus goes back to «+».
test('quick log: «+» opens the sheet at 390, Escape closes it and returns the focus', async ({ paired: page, projectName }) => {
  test.skip(projectName !== 'mobile', 'the round «+» exists under 640 px only');
  const plus = page.getByRole('button', { name: 'إضافة سريعة' });
  await plus.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'تسجيل عادة' }).click();
  await expect(page.getByRole('dialog', { name: 'تسجيل عادة' })).toBeVisible();
  await inspect(page, 'quick-log-open');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'تسجيل عادة' })).toBeHidden();
  await expect(plus).toBeFocused();
});

// D-171: no shortcut opens anything; the key ? (the same key as ؟ on the Arabic layout) does nothing at 1440.
test('shortcuts: ? opens nothing at 1440 and there is no shortcuts dialog', async ({ paired: page, projectName }) => {
  test.skip(projectName !== 'desktop', 'a keyboard layout: the desktop project');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible();
  await page.keyboard.press('Shift+Slash');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await inspect(page, 'no-shortcuts-1440');
});

// W14: the meditation session is reached by clicking «بدء التأمل» (a cold visit goes back to /meditate), so its
// views get the same checks on the way: the settle, the minutes, the question and the calm line of the third answer.
// route: /meditate/session
test('meditate-session: the settle, the minutes and the question pass the checks', async ({ paired: page }) => {
  await page.clock.install();
  await page.goto('/meditate');
  await settle(page, 'التأمل');
  await page.getByRole('button', { name: 'بدء التأمل' }).click();
  await expect(page.getByText(/تبدأ الجلسة بعد/)).toBeVisible();
  await inspect(page, 'meditate-settle');
  await page.clock.fastForward(10_000);
  await expect(page.getByRole('timer')).toBeVisible();
  await inspect(page, 'meditate-running');
  await page.clock.fastForward(60_000);
  await page.getByRole('button', { name: 'إنهاء' }).click();
  await expect(page.getByText('كيف كان الذهن في هذه الجلسة؟')).toBeVisible();
  await inspect(page, 'meditate-question');
  await page.getByRole('button', { name: 'صعب أو مزعج' }).click();
  await expect(page.getByText(/قد يحدث ذلك أحياناً/)).toBeVisible();
  await inspect(page, 'meditate-hard');
  await page.getByRole('button', { name: 'تغيير الجواب' }).click();
  await page.getByRole('button', { name: 'تجاوز السؤال' }).click();
  await expect(page.getByRole('button', { name: 'بدء التأمل' })).toBeVisible();
});

// D-171 #15: a running focus session and a running breath have their own routes, reached by «بدء» on the start page
// (a cold visit goes back to the start page), so their views get the checks on the way. The focus ends without a
// record (it is discarded); the breath ends after the checks, so its question is answered with «تجاوز».
// route: /focus/session
test('focus-session: the running session and its wrap-up pass the checks', async ({ paired: page }) => {
  await page.goto('/focus');
  await settle(page, 'التركيز');
  await page.getByRole('button', { name: 'بدء', exact: true }).click();
  await expect(page).toHaveURL(/\/focus\/session$/);
  await expect(page.getByRole('timer')).toBeVisible();
  await inspect(page, 'focus-session-running');
  await page.getByRole('button', { name: 'إنهاء', exact: true }).click();
  await expect(page.getByRole('button', { name: 'حفظ الجلسة' })).toBeVisible();
  await inspect(page, 'focus-session-wrapup');
  await page.getByRole('button', { name: 'تجاهل الجلسة' }).click();
  await expect(page).toHaveURL(/\/focus$/, { timeout: 15_000 });
});

// route: /breath/session
test('breath-session: the running breath passes the checks, and its start page is where it ends', async ({ paired: page }) => {
  await page.goto('/breath');
  await settle(page, 'التنفّس');
  await page.getByRole('button', { name: 'بدء', exact: true }).click();
  await expect(page).toHaveURL(/\/breath\/session$/);
  await inspect(page, 'breath-session-running');
  // under a second nothing happened (no session, no question), and the checks may take less. The plan is whole minutes
  // (the saved one of this account, which another spec may have changed) and the clock rounds up, so a time left that
  // is not a whole minute means a second is gone: ending it then is a session, and its question is on its page too
  await expect(page.getByText(/^المتبقي \d+:(?!00)\d\d$/)).toBeVisible();
  await page.getByRole('button', { name: 'إنهاء', exact: true }).click();
  await expect(page.getByRole('group', { name: 'الشعور بعد الجلسة' })).toBeVisible();
  await expect(page).toHaveURL(/\/breath\/session$/);
  await inspect(page, 'breath-session-question');
  await page.getByRole('button', { name: 'تجاوز' }).click();
  await expect(page).toHaveURL(/\/breath$/);
});

// W18, the pages of sign-in. They are shown without a session, so they have a test of their own: a fresh
// browser, no pairing. The e2e build has no sign-in service (the key is a build variable), so the
// login page is in its «not set up» state here, and the callback fails at once; the form with the
// service is covered by the component tests of tests/pages/login*.test.tsx, and checked in a real
// browser by hand for the release gate (the report names the gap).
// route: /login
test('login: as loaded, and offline', async ({ page, context }) => {
  await page.goto('/login');
  await settle(page, 'الدخول');
  await inspect(page, 'login');
  await inspectWidths(page);
  await inspectKeyboard(page);

  await waitForServiceWorker(page);
  await context.setOffline(true);
  try {
    await page.goto('/login');
    await settle(page, 'الدخول');
    await inspect(page, 'login-offline');
  } finally {
    await context.setOffline(false);
  }
});

// route: /login/callback
test('login callback: a visit without a code, and a refused code', async ({ page }) => {
  await page.goto('/login/callback');
  await expect(page.locator('.login-error')).toBeVisible();
  await expect(page.getByRole('link', { name: 'العودة إلى الدخول' })).toBeVisible();
  await inspect(page, 'login-callback');
  await inspectWidths(page);
  await inspectKeyboard(page);

  await page.goto('/login/callback?code=refused&state=none');
  await expect(page.locator('.login-error')).toBeVisible();
  // W18 L2 (H9): a link opened in another browser (a mail app's own viewer) says what fixes it, and the way
  // back is a button
  await expect(page.locator('.login-error')).toHaveText(
    'يُفتح رابط البريد في المتصفح نفسه الذي طُلب منه الدخول، لا من داخل تطبيق البريد. ويمكن طلب رابط جديد من صفحة الدخول.',
  );
  await expect(page.getByRole('link', { name: 'العودة إلى الدخول' })).toHaveClass(/(?:^|\s)btn(?:\s|$)/);
  // the one-time code leaves the address bar at once
  await expect(page).toHaveURL((url) => url.pathname === '/login/callback' && url.search === '');
  await inspect(page, 'login-callback-refused');
});
