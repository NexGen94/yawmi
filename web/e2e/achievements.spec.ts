import { randomUUID } from 'node:crypto';

import type { Page } from '@playwright/test';

import { expectNoSeriousA11y, settleAnimations } from './a11y';
import { type Api, clockStartInsideDay, expect, riyadhDay, sharedStateTest as test } from './fixtures';
import { expectNoHorizontalScroll, shot } from './shots';

// V2-P9 «إنجازاتي» against the real test server. A daily habit of this run is logged done on the seven days
// before today, so its first milestone («7 أيام متصلة») falls on yesterday: the page keeps it and celebrates
// it once on this device. The page's clock is fixed inside the server's day, so «today» is the same on both
// sides at any hour the suite runs. The rest day is shared by every device of the suite's one user, so the
// test holds the shared-state lock and puts Friday back before it ends.

function daysBefore(day: string, n: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - n);
  return date.toISOString().slice(0, 10);
}

/** A yes/no daily habit of this run, done on each of the seven days before `today`, and ended yesterday. */
async function seedWeek(api: Api, title: string, today: string): Promise<string> {
  const habit = await api.send<{ code: string }>('POST', '/v1/habits', {
    title_ar: title,
    kind: 'boolean',
    unit: '',
    period: 'day',
    target_per_period: 1,
    schedule_kind: 'every_day',
    anchor: 'free',
    polarity: 'build',
    start_day: daysBefore(today, 7),
    // ended yesterday: never due today, so no other spec on the shared database finds it among today's habits
    end_day: daysBefore(today, 1),
  });
  const events = [7, 6, 5, 4, 3, 2, 1].map((n) => {
    const day = daysBefore(today, n);
    return {
      id: randomUUID(),
      type: 'habit_logged',
      occurred_at: `${day}T20:00:00+03:00`,
      payload: { habit_code: habit.code, status: 'done', day },
    };
  });
  await api.send('POST', '/v1/events', { events });
  return habit.code;
}

async function settle(page: Page): Promise<void> {
  await expect(page.locator('main .skeleton')).toHaveCount(0);
  await settleAnimations(page);
}

test('«إنجازاتي»: a week reached yesterday is kept, listed and celebrated once on this device', async ({ paired: page, api, projectName }) => {
  const start = clockStartInsideDay();
  await page.clock.setFixedTime(start);
  const today = riyadhDay(start);
  const title = `إنجاز ${projectName} ${Date.now()}`;
  const code = await seedWeek(api, title, today);

  await page.goto('/habits/achievements');
  await expect(page.getByRole('heading', { level: 1, name: 'إنجازاتي' })).toBeVisible();
  // V3-08: «ما تحقق», one row per milestone: its name, then the habit and the day
  const earned = page.getByRole('region', { name: 'ما تحقق' });
  const mine = earned.getByRole('listitem').filter({ hasText: title });
  // the card lists the newest six; other projects of the suite's one user may have kept a week the same day
  const older = earned.getByRole('button', { name: /^عرض الأقدم/ });
  await expect(earned.getByRole('listitem').first()).toBeVisible();
  if (await older.isVisible()) await older.click();
  await expect(mine).toContainText('7 أيام متصلة');
  // One calm card for a milestone of yesterday, titled by the milestone (it may name another habit of the suite's
  // one user, so it is found by its place, not its title).
  const celebration = page.locator('.ach-celebration');
  await expect(celebration).toBeVisible();
  // and it is a region named by its milestone, whichever habit it is of
  const MILESTONE = /^(\d+ (أيام|يوماً|يوم|أسابيع|أسبوعاً) (متصلة|متصلاً|متصل)|عودة بعد انقطاع|هدف مكتمل)$/;
  await expect(celebration).toHaveRole('region');
  await expect(celebration).toHaveAccessibleName(MILESTONE);
  await expect(celebration).not.toContainText('!');
  await settle(page);
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await shot(page, 'achievements');

  // The server kept it: it is there for another device too.
  const kept = await api.send<{ habits: { code: string; earned: { kind: string; earned_on: string }[] }[] }>('POST', '/v1/achievements/keep');
  expect(kept.habits.find((h) => h.code === code)?.earned).toEqual([{ kind: 'week', earned_on: daysBefore(today, 1) }]);

  // Once a day on this device: the page again shows the milestone and no second celebration.
  await page.reload();
  await expect(earned.getByRole('listitem').first()).toBeVisible();
  if (await older.isVisible()) await older.click();
  await expect(mine).toContainText('7 أيام متصلة');
  await settle(page);
  // the celebration asks the device store after the page is drawn: give it the time to answer
  await page.waitForTimeout(500);
  await expect(celebration).toHaveCount(0);

  // The habit's own page: the kept streak with the rest day and this month's grace days.
  await page.goto(`/habits/${encodeURIComponent(code)}`);
  const card = page.getByRole('region', { name: 'الإنجاز' });
  await expect(card).toContainText('7 أيام متصلة');
  await expect(card).toContainText('يوم الراحة: الجمعة');
  await expect(card.getByRole('link', { name: 'إنجازاتي' })).toHaveAttribute('href', '/habits/achievements');
});

test('«يوم الراحة» in the settings: a change is in force from today, then Friday is put back', async ({ paired: page }) => {
  await page.clock.setFixedTime(clockStartInsideDay());
  await page.goto('/settings?section=rest-day');
  const card = page.getByRole('region', { name: 'يوم الراحة' });
  // V3-09: the rest day is a strip of the seven days and «بلا يوم راحة», not a select
  const strip = card.getByRole('radiogroup', { name: 'يوم الراحة الأسبوعي' });
  await expect(strip.getByRole('radio', { name: 'الجمعة' })).toHaveAttribute('aria-checked', 'true');
  await strip.getByRole('radio', { name: 'السبت' }).click();
  await card.getByRole('button', { name: 'حفظ يوم الراحة' }).click();
  await expect(card.getByText('تم الحفظ')).toBeVisible();
  await expect(card).toContainText('آخر تغيير يسري من');
  await expectNoSeriousA11y(page);
  await strip.getByRole('radio', { name: 'الجمعة' }).click();
  await card.getByRole('button', { name: 'حفظ يوم الراحة' }).click();
  await expect(card.getByText('تم الحفظ')).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('region', { name: 'يوم الراحة' }).getByRole('radiogroup', { name: 'يوم الراحة الأسبوعي' }).getByRole('radio', { name: 'الجمعة' }),
  ).toHaveAttribute('aria-checked', 'true');
});
