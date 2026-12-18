import { expectFocusRing, expectNoSeriousA11y, expectRingAtEveryTabStop, settleAnimations } from './a11y';
import { expect, test } from './fixtures';
import { seededDay } from './seeded-day';
import { expectTargets44 } from './shots';

// What the page-by-page sweep (pages.spec.ts) cannot see, in every colour scheme the suite runs in
// (the light projects and `mobile-dark`; WebKit too when it is installed). R-handover M-2, M-3, M-4
// and M-20: a focus ring erased by a component rule, targets short on width, a dark palette no test
// had opened. The helpers are in a11y.ts and shots.ts; helpers.spec.ts proves they can fail.

const PAGES: readonly { path: string; heading: string | RegExp }[] = [
  { path: '/', heading: 'الرئيسية' },
  { path: '/habits', heading: 'العادات' },
  { path: '/habits/new', heading: /عادة جديدة/ },
  { path: '/habits?library=1', heading: 'مكتبة القوالب' },
  { path: '/goals?view=table', heading: 'الأهداف' },
  { path: '/goals?view=tree', heading: 'الأهداف' },
  { path: '/day', heading: 'اليوم' },
  { path: '/day/morning', heading: 'يومية الصباح' },
  { path: '/day/evening', heading: 'يومية المساء' },
  { path: `/calendar?view=week&day=${seededDay()}`, heading: 'التقويم' },
  { path: `/calendar?view=month&day=${seededDay()}`, heading: 'التقويم' },
  { path: `/calendar?view=agenda&day=${seededDay()}`, heading: 'التقويم' },
  { path: '/review?tab=week', heading: 'المراجعة' },
  { path: '/review?tab=journal', heading: 'المراجعة' },
  { path: '/focus', heading: 'التركيز' },
  { path: '/breath', heading: 'التنفّس' },
  { path: '/meditate', heading: 'التأمل' },
  { path: '/goals/G-00000001', heading: /الهدف التجريبي الأول/ },
  { path: '/settings', heading: 'الإعدادات' },
  { path: '/privacy', heading: 'سياسة الخصوصية' },
  { path: '/terms', heading: 'شروط الاستخدام' },
];

test('the project draws the scheme it names', async ({ paired: page }, testInfo) => {
  const scheme = testInfo.project.use.colorScheme ?? 'light';
  const drawn = await page.evaluate(() => {
    const [r, g, b] = (getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g) ?? ['0', '0', '0']).map(Number) as [number, number, number];
    return { dark: matchMedia('(prefers-color-scheme: dark)').matches, brightness: (r + g + b) / 3 };
  });
  expect(drawn.dark, 'prefers-color-scheme').toBe(scheme === 'dark');
  // The page background is a pale tint in the light scheme and a deep petrol in the dark one.
  if (scheme === 'dark') expect(drawn.brightness).toBeLessThan(80);
  else expect(drawn.brightness).toBeGreaterThan(200);
});

for (const { path, heading } of PAGES) {
  test(`${path}: every stop of the Tab order shows a ring, and no serious violation`, async ({ paired: page }) => {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: heading }).first()).toBeVisible();
    await expect(page.locator('main .skeleton')).toHaveCount(0);
    await settleAnimations(page);
    await expectNoSeriousA11y(page);
    const stops = await expectRingAtEveryTabStop(page);
    expect(stops, 'the page has a tab order').toBeGreaterThan(2);
  });
}

test('the ring survives the rules that used to erase it: a primary button, a chosen segment, a link', async ({ paired: page }) => {
  await page.goto('/habits/new');
  await expect(page.getByRole('heading', { level: 1, name: /عادة جديدة/ }).first()).toBeVisible();
  await settleAnimations(page);
  // The three cases of M-2: a solid teal fill, a checked segment, a plain link.
  const cases = [
    page.locator('.btn-primary:visible:not(:disabled)').first(),
    page.locator('[role="radio"][aria-checked="true"]:visible').first(),
  ];
  for (const target of cases) {
    // Reached with the keyboard, as a keyboard user reaches it: `:focus-visible` follows the input.
    await page.keyboard.press('Tab');
    await target.focus();
    await expectFocusRing(page);
  }
  // A plain link inside `main`: the habit editor has none, the home page does.
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible();
  await settleAnimations(page);
  await page.keyboard.press('Tab');
  await page.locator('main a[href]:visible').first().focus();
  await expectFocusRing(page);
});

test('goal, tree and table links and the digit choices are 44 by 44', async ({ paired: page }) => {
  for (const path of ['/goals?view=tree', '/goals?view=table', '/goals/G-00000001', '/breath', '/focus']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await expect(page.locator('main .skeleton')).toHaveCount(0);
    await settleAnimations(page);
    await expectTargets44(page);
  }
});

// W14: the meditation session is reached by its start button, never by a cold visit (a cold visit goes back to
// /meditate), so its views are checked on the way: the settle, the minutes running, then the question.
test('/meditate/session and its question: every stop of the Tab order shows a ring, and no serious violation', async ({ paired: page }) => {
  await page.clock.install();
  await page.goto('/meditate');
  await expect(page.getByRole('heading', { level: 1, name: 'التأمل' })).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);
  await page.getByRole('button', { name: 'بدء التأمل' }).click();
  await expect(page.getByText(/تبدأ الجلسة بعد/)).toBeVisible();
  await settleAnimations(page);
  await expectNoSeriousA11y(page);
  expect(await expectRingAtEveryTabStop(page), 'the settle has a tab order').toBeGreaterThan(1);
  await page.clock.fastForward(10_000);
  await expect(page.getByRole('timer')).toBeVisible();
  await settleAnimations(page);
  await expectNoSeriousA11y(page);
  await page.clock.fastForward(60_000);
  await page.getByRole('button', { name: 'إنهاء' }).click();
  await expect(page.getByText('كيف كان الذهن في هذه الجلسة؟')).toBeVisible();
  await settleAnimations(page);
  await expectNoSeriousA11y(page);
  expect(await expectRingAtEveryTabStop(page), 'the question has a tab order').toBeGreaterThan(1);
  // answering is the way out
  await page.getByRole('button', { name: 'تجاوز السؤال' }).click();
  await expect(page.getByRole('button', { name: 'بدء التأمل' })).toBeVisible();
});
