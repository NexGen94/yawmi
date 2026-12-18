import { randomUUID } from 'node:crypto';

import { expectNoSeriousA11y } from './a11y';
import { expect, riyadhToday, SYNC_TIMEOUT, test } from './fixtures';
import { expectNoHorizontalScroll, shot } from './shots';

// V3-07 (plan 3.7, criteria 1 and 3; section 7 criterion 3): a big goal is created from «جديد», an existing habit is
// linked to a goal from «تحت هذا الهدف», and no view of the goals page scrolls sideways. The database is shared by the
// two projects, so every row made here carries a name of its own and nothing of the seed is changed.

interface StoredOutcome {
  code: string;
  title: string;
}
interface StoredHabit {
  code: string;
  title_ar: string;
  outcome: string | null;
}

function plusDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

const stamp = (): string => Date.now().toString(36);

test('a big goal is created from «جديد» and its page opens', async ({ paired: page, api, projectName }) => {
  const title = `هدف كبير ${projectName} ${stamp()}`;
  await page.goto('/goals');
  await expect(page.getByRole('heading', { level: 1, name: 'الأهداف' })).toBeVisible({ timeout: SYNC_TIMEOUT });
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'هدف جديد', exact: true }).click();
  await main.getByRole('button', { name: 'هدف كبير جديد', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'هدف كبير جديد' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('textbox', { name: /العنوان/ }).fill(title);
  await dialog.getByLabel(/الموعد المستهدف/).fill(plusDays(riyadhToday(), 180));
  await dialog.getByRole('combobox', { name: /المجال/ }).selectOption('health');
  await dialog.getByRole('button', { name: 'حفظ' }).click();
  await expect(dialog).toBeHidden({ timeout: SYNC_TIMEOUT });

  const made = (await api.get<{ outcomes: StoredOutcome[] }>('/v1/goals')).outcomes.find((o) => o.title === title);
  expect(made?.code).toMatch(/^G-[0-9a-f]{8}$/);
  await page.goto(`/goals/${made?.code ?? ''}`);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible({ timeout: SYNC_TIMEOUT });
  await expectNoHorizontalScroll(page);
  await expectNoSeriousA11y(page);
});

test('an existing habit is linked to a goal from «تحت هذا الهدف»', async ({ paired: page, api, projectName }) => {
  const today = riyadhToday();
  const goal = await api.send<StoredOutcome>('POST', '/v1/outcomes', {
    title: `هدف للربط ${projectName} ${stamp()}`,
    target_date: plusDays(today, 120),
  });
  const habitTitle = `عادة للربط ${projectName} ${stamp()}`;
  const habit = await api.send<{ code: string }>('POST', '/v1/habits', {
    title_ar: habitTitle,
    kind: 'boolean',
    unit: '',
    period: 'day',
    target_per_period: 1,
    schedule_kind: 'every_day',
    anchor: 'free',
    polarity: 'build',
    start_day: plusDays(today, -7),
    // ended yesterday: never due today, so no other spec on the shared database finds it among today's habits
    end_day: plusDays(today, -1),
  });

  await page.goto(`/goals/${goal.code}`);
  await expect(page.getByRole('heading', { level: 1, name: goal.title })).toBeVisible({ timeout: SYNC_TIMEOUT });
  const under = page.getByRole('region', { name: 'تحت هذا الهدف' });
  await under.getByRole('button', { name: 'إضافة', exact: true }).click();
  await page.getByRole('button', { name: 'ربط عادة قائمة', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'ربط عادة قائمة' });
  await dialog.getByRole('radio', { name: habitTitle }).check();
  await dialog.getByRole('button', { name: 'ربط' }).click();
  await expect(dialog).toBeHidden({ timeout: SYNC_TIMEOUT });

  await expect.poll(async () => (await api.get<StoredHabit[]>('/v1/habits')).find((h) => h.code === habit.code)?.outcome, { timeout: SYNC_TIMEOUT }).toBe(goal.code);
  // once linked, the habit is under this goal: it is not offered for linking again
  await under.getByRole('button', { name: 'إضافة', exact: true }).click();
  await page.getByRole('button', { name: 'ربط عادة قائمة', exact: true }).click();
  await expect(dialog.getByRole('radio', { name: habitTitle })).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  await dialog.getByRole('button', { name: 'إلغاء', exact: true }).click();
  await expectNoSeriousA11y(page);
  await shot(page, `goal-under-${projectName}`);
});

test('no view of the goals page, nor the tasks and mission pages, scrolls sideways', async ({ paired: page }) => {
  for (const view of ['tree', 'timeline', 'table', 'horizons', 'due']) {
    await page.goto(`/goals?view=${view}`);
    await expect(page.getByRole('heading', { level: 1, name: 'الأهداف' })).toBeVisible({ timeout: SYNC_TIMEOUT });
    await expect(page.locator('main .skeleton')).toHaveCount(0);
    await expectNoHorizontalScroll(page);
  }
  for (const [path, name] of [
    ['/tasks', 'المهام'],
    ['/mission', 'رسالتي ورؤيتي'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible({ timeout: SYNC_TIMEOUT });
    await expectNoHorizontalScroll(page);
    await expectNoSeriousA11y(page);
  }
});

test('the tasks, goals and mission pages fill the width at 1440 and 1920: no empty band at the side', async ({ paired: page, api, projectName }) => {
  test.skip(projectName !== 'desktop', 'a desktop width');
  // the tasks page draws its two columns only with a task to list (with none it shows its empty state): one of its
  // own, so the check does not hang on an earlier spec having added one to the shared database
  const today = riyadhToday();
  await api.send('POST', '/v1/events', {
    events: [
      {
        id: randomUUID(),
        type: 'task_saved',
        occurred_at: `${today}T08:00:00+03:00`,
        payload: {
          task_id: randomUUID(),
          title: `مهمة للعرض ${stamp()}`,
          due_day: null,
          due_time: null,
          goal_ref: null,
          note: null,
          alert_minutes: null,
          done: false,
          archived: false,
        },
      },
    ],
  });
  for (const width of [1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [path, name, block] of [
      ['/tasks', 'المهام', '.tasks-layout'],
      ['/goals', 'الأهداف', '.goals-body'],
      ['/mission', 'رسالتي ورؤيتي', '.mpage-card'],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name })).toBeVisible({ timeout: SYNC_TIMEOUT });
      await expect(page.locator('main .skeleton')).toHaveCount(0);
      const { blockWidth, mainWidth } = await page.evaluate((selector) => {
        // the page's own column (the shell draws the side bar beside it)
        const main = (document.querySelector('main .page') ?? document.querySelector('main')) as HTMLElement;
        const style = getComputedStyle(main);
        const inner = main.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd);
        return { blockWidth: (document.querySelector(selector) as HTMLElement).getBoundingClientRect().width, mainWidth: inner };
      }, block);
      // the content spans the main column (a few pixels of rounding and borders aside)
      expect(blockWidth, `${path} at ${width}`).toBeGreaterThanOrEqual(mainWidth * 0.97);
    }
  }
});

