import type { Locator, Page } from '@playwright/test';

import { pairFreshUser } from './account';
import { expectNoSeriousA11y } from './a11y';
import { expect, riyadhToday, SYNC_TIMEOUT, test, type Api } from './fixtures';
import { expectNoHorizontalScroll } from './shots';

// The tasks page against the real server. The two Playwright projects share one database and one
// person, so every task has a title of its own (project and run), and every check looks at that row.

interface StoredTask {
  id: string;
  title: string;
  goal_ref: string | null;
  due_day: string | null;
  done_at: string | null;
  archived: boolean;
}

/** The task with this title on the server, if it has arrived. */
async function stored(api: Api, title: string): Promise<StoredTask | undefined> {
  const { items } = await api.get<{ items: StoredTask[] }>('/v1/tasks?status=all');
  return items.find((t) => t.title === title);
}

const unique = (projectName: string, what: string): string => `${what} ${projectName} ${Date.now().toString(36)}`;

/** Types a title in the quick add (the date chip stays as the scope sets it) and adds it. */
async function quickAdd(page: Page, title: string, chip?: string): Promise<void> {
  await page.getByRole('textbox', { name: 'إضافة سريعة' }).fill(title);
  if (chip !== undefined) {
    await page.getByRole('group', { name: 'موعد المهمة المضافة' }).getByRole('button', { name: chip, exact: true }).click();
  }
  await page.getByRole('button', { name: 'إضافة', exact: true }).click();
}

const rowOf = (page: Page, title: string): Locator => page.locator('li.task-row', { has: page.getByRole('button', { name: title, exact: true }) });

async function openTasks(page: Page, search = ''): Promise<void> {
  await page.goto(`/tasks${search}`);
  await expect(page.getByRole('heading', { level: 1, name: 'المهام' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'إضافة سريعة' })).toBeVisible();
}

test('a standalone task added for today shows under «اليوم», and the server has it with today as its day', async ({ paired: page, api, projectName }) => {
  const title = unique(projectName, 'مهمة تجريبية');
  await openTasks(page);
  await quickAdd(page, title);
  await expect(rowOf(page, title)).toBeVisible();
  await expect(page.getByRole('radio', { name: /^اليوم/ })).toHaveAttribute('aria-checked', 'true');

  await expect.poll(async () => (await stored(api, title))?.due_day, { timeout: SYNC_TIMEOUT }).toBe(riyadhToday());
  const task = await stored(api, title);
  expect(task?.goal_ref).toBeNull();
  expect(task?.done_at).toBeNull();
  await expectNoHorizontalScroll(page);
});

test('a tick moves the task to «المنجزة» and the server stamps when it was done', async ({ paired: page, api, projectName }) => {
  const title = unique(projectName, 'مهمة للتأشير');
  await openTasks(page);
  await quickAdd(page, title);
  await expect(rowOf(page, title)).toBeVisible();
  await page.getByRole('button', { name: `إنجاز: ${title}`, exact: true }).click();
  // it stays where it is until the scope changes
  await expect(rowOf(page, title)).toBeVisible();
  await expect(page.getByRole('button', { name: `إنجاز: ${title}`, exact: true })).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('radio', { name: /^المنجزة/ }).click();
  await expect(rowOf(page, title)).toBeVisible();
  await expect(rowOf(page, title)).toContainText('أُنجزت اليوم');
  await expect.poll(async () => (await stored(api, title))?.done_at, { timeout: SYNC_TIMEOUT }).not.toBeNull();
});

test('without a connection an add and a tick are kept on the device, and arrive together when it returns', async ({
  paired: page,
  context,
  api,
  projectName,
}) => {
  const title = unique(projectName, 'مهمة بلا اتصال');
  await openTasks(page);
  await context.setOffline(true);
  await expect(page.locator('.connection')).toHaveAttribute('data-state', 'offline');

  await quickAdd(page, title);
  const row = rowOf(page, title);
  await expect(row).toBeVisible();
  await expect(row).toContainText('بانتظار الإرسال');
  await expect(row).toContainText('محفوظة على هذا الجهاز');
  await page.getByRole('button', { name: `إنجاز: ${title}`, exact: true }).click();
  await expect(page.getByRole('button', { name: `إنجاز: ${title}`, exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(row).toContainText('بانتظار الإرسال');
  expect(await stored(api, title)).toBeUndefined();

  await context.setOffline(false);
  // the marker goes once the outbox has sent both in one batch, and the server holds the task done
  await expect(row.getByText('بانتظار الإرسال')).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  await expect.poll(async () => (await stored(api, title))?.done_at ?? null, { timeout: SYNC_TIMEOUT }).not.toBeNull();
  expect((await stored(api, title))?.due_day).toBe(riyadhToday());
});

test('an overdue task moves to today with «لليوم»', async ({ paired: page, api, projectName }) => {
  const title = unique(projectName, 'مهمة متأخرة');
  const [y, m, d] = riyadhToday().split('-').map(Number) as [number, number, number];
  const yesterday = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  await api.send('POST', '/v1/tasks', { title, due_day: yesterday });
  await openTasks(page);
  const row = rowOf(page, title);
  await expect(row).toContainText('متأخرة يوماً واحداً');
  // with the keyboard: the row is built again in the today section, and the focus must not fall to the page
  const act = page.getByRole('button', { name: `لليوم: ${title}`, exact: true });
  await act.focus();
  await page.keyboard.press('Enter');
  // the title itself holds the word «متأخرة», so check the late line and the row mark, not the word
  await expect(row).not.toContainText('متأخرة يوماً');
  await expect(row).not.toHaveClass(/task-late/);
  await expect(row).toContainText('اليوم،');
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY');
  await expect.poll(async () => (await stored(api, title))?.due_day, { timeout: SYNC_TIMEOUT }).toBe(riyadhToday());
});

test('with the keyboard alone: G then T does nothing, Tab reaches the scopes, the quick add, a row and the form; Escape returns the focus', async ({
  paired: page,
  projectName,
}) => {
  const title = unique(projectName, 'مهمة لوحة المفاتيح');
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible();
  // no G then T since D-171: the page is opened by address (the side panel and the bottom bar lead to it too)
  await page.keyboard.press('g');
  await page.keyboard.press('t');
  await expect(page).toHaveURL(/\/$/);
  await page.goto('/tasks');
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(page.getByRole('heading', { level: 1, name: 'المهام' })).toBeVisible();

  // a row to reach: added with the keyboard, Enter in the field
  await page.getByRole('textbox', { name: 'إضافة سريعة' }).focus();
  await page.keyboard.type(title);
  await page.keyboard.press('Enter');
  await expect(rowOf(page, title)).toBeVisible();

  const reached = async (target: Locator, max = 200): Promise<void> => {
    for (let i = 0; i < max; i += 1) {
      if (await target.evaluate((el) => el === document.activeElement)) return;
      await page.keyboard.press('Tab');
    }
    throw new Error('the keyboard never reached the element');
  };
  await page.getByRole('heading', { level: 1, name: 'المهام' }).focus();
  await reached(page.getByRole('radio', { name: /^اليوم/ }));
  await reached(page.getByRole('textbox', { name: 'إضافة سريعة' }));
  await reached(page.getByRole('group', { name: 'موعد المهمة المضافة' }).getByRole('button', { name: 'اليوم', exact: true }));
  await reached(page.getByRole('button', { name: `إنجاز: ${title}`, exact: true }));
  const opener = page.getByRole('button', { name: title, exact: true });
  await reached(opener);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'تعديل المهمة' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'العنوان' })).toBeFocused();
  await expectNoSeriousA11y(page);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

// V3-13 (D-159): a person with no task sees the whole frame of the page at every desk and tablet width, as V3-00
// (`?screen=tasks&state=empty`): the scopes, the quick add across the content and the summary beside the list, not a
// centred column of about 400px. Both «اليوم» and «المنجزة».
for (const width of [768, 1440, 1920]) {
  test(`no task at ${width}: the page keeps its frame across the width`, async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'desk and tablet widths: the desktop project');
    await page.setViewportSize({ width, height: 900 });
    await pairFreshUser(page, request);
    for (const search of ['', '?scope=done']) {
      await openTasks(page, search);
      await expect(page.locator('main .skeleton')).toHaveCount(0);
      await expect(page.locator('.tasks-main').getByText('لا مهام بعد', { exact: true })).toBeVisible();
      await expect(page.getByRole('radiogroup', { name: 'القسم' })).toBeVisible();
      await expect(page.getByRole('complementary', { name: 'ملخص المهام وترشيحها' })).toBeVisible();
      const m = await page.evaluate(() => {
        const main = document.querySelector('main') as HTMLElement;
        const style = getComputedStyle(main);
        const box = main.getBoundingClientRect();
        const room = box.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const quick = (document.querySelector('.task-quick') as HTMLElement).getBoundingClientRect().width;
        const layout = (document.querySelector('.tasks-layout') as HTMLElement).getBoundingClientRect().width;
        return { room, quick, layout };
      });
      expect(m.quick, `the quick add takes the width of the content at ${width}${search}`).toBeGreaterThanOrEqual(m.room * 0.9);
      expect(m.layout, `the list and the summary take the width of the content at ${width}${search}`).toBeGreaterThanOrEqual(m.room * 0.9);
      await expectNoHorizontalScroll(page);
    }
  });
}
