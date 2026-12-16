import { expectNoSeriousA11y } from './a11y';
import { expect, openEveningForm, PROJECT_DATA, riyadhToday, SYNC_TIMEOUT, test } from './fixtures';
import { showHomeCard } from './home-cards';
import { expectNoHorizontalScroll, shot } from './shots';

/** The words of the five mood faces, from 1 to 5 (V3-05). */
const MOOD_WORDS = ['صعب', 'منخفض', 'متوسط', 'جيد', 'جيد جداً'] as const;

interface MoodList {
  logs: { day: string; score: number }[];
}

interface JournalList {
  entries: { part: string; answers: { win?: string | null } }[];
}

interface TaskList {
  items: { id: string; title: string; due_day: string | null }[];
}

/** The ISO day after `day`. */
const nextDay = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

test('the evening logs the mood of the project and closes the day', async ({ paired: page, api, projectName }) => {
  const { mood } = PROJECT_DATA[projectName];
  const today = riyadhToday();
  // Different in every run (see morning.spec.ts): proves this close reached the server.
  const marker = `إنجاز ${projectName} ${Date.now()}`;
  // V2-P5 (2أ): an open task of today, moved to tomorrow with the closing.
  const taskTitle = `مهمة مفتوحة ${projectName} ${Date.now()}`;
  await api.send('POST', '/v1/tasks', { title: taskTitle, due_day: today });

  // The day's entries start off on the board; before 15:00 the quiet «إغلاق اليوم» link is in them: turn them on.
  await showHomeCard(page, /إدخالات اليوم/);
  // Open day: «إغلاق اليوم». A day that is already closed (the e2e day may be) offers «تعديل الإغلاق» once, in the card above the habits.
  await page.getByRole('link', { name: /إغلاق اليوم|تعديل الإغلاق/ }).click();
  await expect(page).toHaveURL(/\/day\/evening$/);
  await expect(page.getByRole('heading', { level: 1, name: 'يومية المساء' })).toBeVisible();
  await openEveningForm(page);

  // The mood is one radio group of five faces; V3-05 names a face by its word (was: by its numeral).
  const face = page.getByRole('radiogroup', { name: 'المزاج' }).getByRole('radio', { name: MOOD_WORDS[mood - 1] ?? String(mood), exact: true });
  await face.check();
  await expect(face).toBeChecked();

  await page.getByLabel('إنجاز اليوم').fill(marker);

  const move = page.getByRole('button', { name: `نقل للغد: ${taskTitle}` });
  await move.click();
  await expect(move).toHaveAttribute('aria-pressed', 'true');

  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await shot(page, 'evening-form');

  await page.getByRole('button', { name: 'إغلاق اليوم' }).click();

  await expect
    .poll(
      async () => {
        const { entries } = await api.get<JournalList>(`/v1/journal?from=${today}&to=${today}`);
        return entries.find((e) => e.part === 'evening')?.answers.win;
      },
      { timeout: SYNC_TIMEOUT },
    )
    .toBe(marker);
  await expect
    .poll(
      async () => {
        const { logs } = await api.get<MoodList>(`/v1/mood?from=${today}&to=${today}`);
        return logs.find((l) => l.day === today)?.score;
      },
      { timeout: SYNC_TIMEOUT },
    )
    .toBe(mood);
  await expect
    .poll(
      async () => {
        const { items } = await api.get<TaskList>('/v1/tasks?status=all');
        return items.find((t) => t.title === taskTitle)?.due_day;
      },
      { timeout: SYNC_TIMEOUT },
    )
    .toBe(nextDay(today));

  // The evening card of the home page says the day is closed.
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible();
  await expect(page.locator('.day-card-status').nth(1)).toHaveText('أُغلق اليوم');

  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await shot(page, 'evening-home');
});
