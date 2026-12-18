import { randomUUID } from 'node:crypto';

import type { Page } from '@playwright/test';

import { expectNoSeriousA11y, settleAnimations } from './a11y';
import { type Api, expect, riyadhToday, sharedStateTest as test } from './fixtures';
import { expectNoHorizontalScroll, shot } from './shots';

// The review page against the real test server and the fake provider (no network, no key). The
// journal and the mood are put in through the events route for days of their own, so nothing here
// depends on what the other specs wrote today; the checks name the marker of this run and the
// words of the page, never counts that another spec could change.

const FAKE_LINE = 'ملخص تجريبي لليوم.';

function daysBefore(day: string, n: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - n);
  return date.toISOString().slice(0, 10);
}

/** One journal event and one mood event for each of two past days, ids made here. */
async function seed(api: Api, offsets: [number, number], marker: string, mood: number): Promise<{ first: string; second: string }> {
  const today = riyadhToday();
  const [first, second] = [daysBefore(today, offsets[0]), daysBefore(today, offsets[1])];
  const at = (day: string, hour: string): string => `${day}T${hour}:00:00+03:00`;
  const events = [
    { type: 'journal_saved', day: first, hour: '08', payload: { part: 'morning', day: first, answers: { priorities: [], gratitude: [], note: `${marker} صباح` } } },
    { type: 'journal_saved', day: first, hour: '21', payload: { part: 'evening', day: first, answers: { one_minute: false, priorities: [], gratitude: [], win: `${marker} مساء` } } },
    { type: 'mood_logged', day: first, hour: '21', payload: { day: first, score: mood, feelings: ['calm', 'focused'], activities: [] } },
    { type: 'journal_saved', day: second, hour: '08', payload: { part: 'morning', day: second, answers: { priorities: [], gratitude: [], note: `${marker} صباح ثانٍ` } } },
    { type: 'mood_logged', day: second, hour: '21', payload: { day: second, score: 2, feelings: [], activities: [] } },
  ].map((e) => ({ id: randomUUID(), type: e.type, occurred_at: at(e.day, e.hour), payload: e.payload }));
  await api.send('POST', '/v1/events', { events });
  return { first, second };
}

async function tab(page: Page, name: 'الأسبوع' | 'اليوميات' | 'المزاج'): Promise<void> {
  await page.getByRole('radio', { name, exact: true }).click();
  await expect(page.getByRole('radio', { name, exact: true })).toBeChecked();
}

test('the review: the week with its insight, the journal timeline and the mood, then the saved copy offline', async ({
  paired: page,
  api,
  context,
  projectName,
}) => {
  const marker = `مراجعة ${projectName} ${Date.now()}`;
  // Each project has its own two days, so the two never write the same day's mood.
  const { first, second } = await seed(api, projectName === 'desktop' ? [2, 3] : [4, 5], marker, projectName === 'desktop' ? 4 : 5);
  // A daily habit of this run, due on its two days only. The suite's seeded habits start on the day
  // the server started, so in the first days of a month the month of the two days had none due and
  // its card rightly had no commitment line; the line then came only from the entries another spec
  // wrote this month (gone once the files were split into shards). Ended, it is never due today.
  await api.send('POST', '/v1/habits', {
    title_ar: `عادة ${marker}`,
    kind: 'boolean',
    unit: '',
    period: 'day',
    target_per_period: 1,
    schedule_kind: 'every_day',
    anchor: 'free',
    polarity: 'build',
    start_day: second,
    end_day: first,
  });
  await api.send('DELETE', '/v1/ai/consent');

  // ---- the week ----
  await page.goto('/review');
  await expect(page.getByRole('heading', { level: 1, name: 'المراجعة' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'الأسبوع', exact: true })).toBeChecked();
  const figures = page.getByRole('list', { name: 'أرقام الأسبوع' });
  await expect(figures).toBeVisible();
  await expect(figures.getByRole('listitem').filter({ hasText: 'يومية الصباح' })).toHaveCount(1);
  for (const name of ['تمّ', 'معطَّل', 'التالي']) await expect(page.getByRole('list', { name, exact: true })).toBeVisible();
  // «توليد مراجعة الأسبوع» until a review is shown; «إعادة التوليد» once one is (the other project may have made it)
  const generate = page.getByRole('button', { name: /^(توليد مراجعة الأسبوع|إعادة التوليد)$/ });
  await expect(generate).toBeVisible();
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await shot(page, 'review-week');

  // Nothing is asked by visiting. One press: the consent first (none yet), then the one request.
  const weeklyPosts: number[] = [];
  page.on('response', (r) => {
    if (r.request().method() === 'POST' && new URL(r.url()).pathname === '/v1/insights/weekly') weeklyPosts.push(r.status());
  });
  await generate.click();
  const consent = page.getByRole('dialog', { name: /Anthropic/ });
  await expect(consent).toBeVisible();
  await expectNoSeriousA11y(page);
  await consent.getByRole('button', { name: 'موافقة' }).click();
  await expect(page.getByText(FAKE_LINE)).toBeVisible();
  await expect(page.getByRole('button', { name: 'إعادة التوليد' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'توليد مراجعة الأسبوع' })).toHaveCount(0);
  // the first try was refused for want of the consent, the second answered
  await expect.poll(() => weeklyPosts.filter((s) => s !== 401)).toEqual([403, 200]);
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await shot(page, 'review-week-insight');
  await expect(page.getByRole('region', { name: 'المراجعات السابقة' })).toBeVisible();

  // ---- the journal ----
  await tab(page, 'اليوميات');
  await expect(page).toHaveURL(/\/review\?tab=journal$/);
  await expect(page.getByText(`${marker} مساء`)).toBeVisible();
  await expect(page.getByText(`${marker} صباح`, { exact: true })).toBeVisible();
  const entries = page.getByRole('list', { name: 'إدخالات اليوميات' });
  // the feelings of the day sit with its evening entry
  await expect(entries.getByRole('list', { name: 'المشاعر' }).first()).toContainText('هدوء');
  await expect(page.getByRole('list', { name: 'ملخص الأشهر' }).getByText(/للوعي الذاتي$/).first()).toBeVisible();
  // the commitment of the month: the habit days kept, as a percent
  await expect(page.getByRole('list', { name: 'ملخص الأشهر' }).getByText(/^الالتزام بالعادات اليومية: .\d+%. \(\d+ من \d+\)$/).first()).toBeVisible();
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await shot(page, 'review-journal');

  // ---- the mood ----
  await tab(page, 'المزاج');
  await expect(page).toHaveURL(/\/review\?tab=mood$/);
  const grid = page.getByRole('img', { name: /^المزاج في \d{4}/ });
  await expect(grid).toBeVisible();
  await expect(page.getByRole('list', { name: 'مفتاح درجات المزاج' }).getByRole('listitem')).toHaveCount(5);
  await expect(grid.locator(`[data-day="${first}"]`)).toHaveAttribute('data-score', /^[45]$/);
  await expect(page.getByText('لا بيانات كافية')).toBeVisible();
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await shot(page, 'review-mood');

  // ---- without a connection: the saved copy of a tab that was read, and the AI says it needs one ----
  await tab(page, 'اليوميات');
  await expect(page.getByText(`${marker} مساء`)).toBeVisible();
  await tab(page, 'الأسبوع');
  await expect(figures).toBeVisible();
  await context.setOffline(true);
  await tab(page, 'اليوميات');
  await expect(page.getByText('نسخة محفوظة · بلا اتصال')).toBeVisible();
  await expect(page.getByText(`${marker} مساء`)).toBeVisible();
  await expectNoSeriousA11y(page);
  await shot(page, 'review-journal-offline');
  await tab(page, 'الأسبوع');
  await expect(page.getByText('نسخة محفوظة · بلا اتصال')).toBeVisible();
  // Offline the button is off and says why: there is nothing to press (Task 24; it used to be pressed
  // to find out), and no second retry button.
  await expect(page.getByRole('button', { name: 'إعادة التوليد' })).toBeDisabled();
  await expect(page.getByText('يحتاج اتصالاً')).toBeVisible();
  await expectNoHorizontalScroll(page);
  await shot(page, 'review-week-offline');
  await context.setOffline(false);

  await api.send('DELETE', '/v1/ai/consent');
});

test('the journal tab by keyboard only: search, a mood chip, «عرض المزيد» and the action of today', async ({ paired: page, api, projectName }) => {
  const marker = `سجل ${projectName} ${Date.now()}`;
  await seed(api, projectName === 'desktop' ? [5, 6] : [7, 8], marker, 4);

  // the seed holds only a few entries, so the first page of an unfiltered log is given a cursor: the
  // button shows, and the second request is the real server's answer for what follows that entry
  await page.route('**/v1/journal/log**', async (route) => {
    const response = await route.fetch();
    const url = new URL(route.request().url());
    const body = (await response.json()) as { items: { day: string; part: string }[]; next_cursor: string | null };
    if (!url.searchParams.has('cursor') && !url.searchParams.has('q') && !url.searchParams.has('mood') && body.items.length > 0) {
      const last = body.items[body.items.length - 1];
      if (last !== undefined) body.next_cursor = `${last.day}:${last.part}`;
    }
    await route.fulfill({ response, json: body });
  });
  await page.goto('/review?tab=journal');
  const entries = page.getByRole('list', { name: 'إدخالات اليوميات' });
  await expect(entries).toBeVisible();
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);

  // the search, typed and sent with Enter
  const search = page.getByRole('searchbox', { name: 'بحث في اليوميات' });
  await search.focus();
  await page.keyboard.type(`  ${marker}  `);
  await page.keyboard.press('Enter');
  await expect(entries.getByRole('article')).toHaveCount(3);
  await expect(entries.getByRole('article').first()).toContainText('القيد');

  // from the field, Tab reaches «بحث» and then the chips, each with the focus ring on it, in that order
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'بحث', exact: true })).toBeFocused();
  const chips = page.getByRole('group', { name: 'تصفية بالمزاج' });
  await page.keyboard.press('Tab');
  await expect(chips.getByRole('button', { name: '1', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  const chip = chips.getByRole('button', { name: '2', exact: true });
  await expect(chip).toBeFocused();
  // a mood chip, with the keyboard: only the day whose mood is 2 stays
  await page.keyboard.press('Space');
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(entries.getByRole('article')).toHaveCount(1);
  await expect(entries.getByRole('article')).toContainText(`${marker} صباح ثانٍ`);
  await shot(page, 'review-journal-filtered');
  await expectNoSeriousA11y(page);

  // three more Tabs reach the last chip, the next one «مسح التصفية»; pressing it removes it, and the
  // focus goes to the field rather than falling to the page
  for (const name of ['3', '4', '5']) {
    await page.keyboard.press('Tab');
    await expect(chips.getByRole('button', { name, exact: true })).toBeFocused();
  }
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'مسح التصفية' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(search).toHaveValue('');
  await expect(page.getByRole('button', { name: 'مسح التصفية' })).toHaveCount(0);
  await expect(search).toBeFocused();

  // from the field again: «بحث», five chips, then «عرض المزيد», seven Tabs (nothing is filtered, so no «مسح التصفية»)
  const more = page.getByRole('button', { name: 'عرض المزيد' });
  await expect(more).toBeVisible();
  const asks: (string | null)[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.pathname === '/v1/journal/log') asks.push(url.searchParams.get('cursor'));
  });
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('Tab');
  await expect(more).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => asks.filter((c) => c !== null).length).toBe(1);
  await expect(more).toHaveCount(0);
  // the button went with the last page: the focus is on a new entry, or on the list, never on the page
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.closest('[aria-label="إدخالات اليوميات"]') !== null))
    .toBe(true);

  // the one action of today, reached and opened with the keyboard
  const today = page.getByRole('region', { name: 'اليوم' }).getByRole('link');
  await today.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/day\/(morning|evening)$/);
});

test('the weekly ritual by keyboard only: three questions, one answer is enough, kept on this device', async ({ paired: page }) => {
  await page.goto('/review?tab=week');
  const card = page.getByRole('region', { name: 'طقس الأسبوع' });
  await expect(card).toBeVisible();
  const save = card.getByRole('button', { name: 'حفظ المراجعة' });
  await expect(save).toBeDisabled();
  await expect(card.getByText('يلزم جواب واحد على الأقل للحفظ')).toBeVisible();
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await shot(page, 'review-ritual');

  await card.getByRole('textbox', { name: 'ما الذي نجح؟' }).focus();
  await page.keyboard.type('المشي كل يوم');
  await page.keyboard.press('Tab');
  await expect(card.getByRole('textbox', { name: 'ما الذي تعثّر؟' })).toBeFocused();
  await page.keyboard.type('النوم المتأخر');
  await page.keyboard.press('Tab');
  await expect(card.getByRole('textbox', { name: 'ما الخطوة الصغيرة القادمة؟' })).toBeFocused();
  await page.keyboard.type('نوم مبكر');
  await page.keyboard.press('Tab');
  await expect(save).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(card.getByText('حُفظت على هذا الجهاز.')).toBeVisible();
  await expectNoSeriousA11y(page);
  await shot(page, 'review-ritual-saved');

  // it stays on this device: a reload shows it again, and it is in this browser's storage only
  await page.reload();
  await expect(page.getByRole('region', { name: 'طقس الأسبوع' }).getByRole('textbox', { name: 'ما الذي نجح؟' })).toHaveValue('المشي كل يوم');
  const keys = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('.ritual.')));
  expect(keys).toHaveLength(1);
  expect(keys[0]).toMatch(/^yawmi\.draft\.u\.[0-9a-f-]{36}\.ritual\.\d{4}-\d{2}-\d{2}$/);
});

// The four routes of this task at the two widths the project list does not draw (the projects are 1280
// light, 390 light and 390 dark), in both colour schemes: no serious axe finding, no sideways scroll,
// and a shot named with the width and the scheme (`shot` keys on the project and the name only).
const WIDE_ROUTES = [
  { slug: 'review-week', path: '/review?tab=week' },
  { slug: 'review-journal', path: '/review?tab=journal' },
  { slug: 'day-morning', path: '/day/morning' },
  { slug: 'day-evening', path: '/day/evening' },
] as const;

for (const width of [768, 1440]) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`the review and the day pages at ${width} wide, ${scheme}: axe, no sideways scroll`, async ({ paired: page, projectName }) => {
      test.skip(projectName !== 'desktop', 'the widths are set here; one project is enough');
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: scheme });
      for (const { slug, path } of WIDE_ROUTES) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
        await expect(page.locator('main .skeleton')).toHaveCount(0);
        await settleAnimations(page);
        await expectNoSeriousA11y(page);
        await expectNoHorizontalScroll(page);
        await shot(page, `${slug}-${width}-${scheme}`);
      }
    });
  }
}
