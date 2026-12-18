import type { Page } from '@playwright/test';

import { expectNoSeriousA11y } from './a11y';
import { pairFreshUser } from './account';
import { expect, SYNC_TIMEOUT, test } from './fixtures';
import { expectNoHorizontalScroll, shot } from './shots';

// V2-P7 (D-158 م4): the notes thread on a habit and on a task, against the real server, as a fresh person of its
// own. A note is added, read back after a reload, edited, written without a connection and sent when it returns,
// and deleted. Nothing here reads the machine's clock: the edit window is the server's (24 hours from now).

/** The four looks of a page touched by this task: 390 and 1440 wide, light and dark. */
async function shotsOf(page: Page, name: string): Promise<void> {
  for (const width of [390, 1440]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme });
      await shot(page, `${name}-${width}-${colorScheme}`);
    }
  }
}

/** On a phone the habit page shows one part at a time (V3-08, A5-82): the notes are under «السجل والملاحظات».
 *  The wide page shows every part and hides the switch. Called once the page has its heading. */
async function showNotes(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name: 'إطفاء الشاشات قبل النوم' })).toBeVisible();
  const parts = page.getByRole('radiogroup', { name: 'القسم' });
  if (await parts.isVisible()) await parts.getByRole('radio', { name: 'السجل والملاحظات' }).click();
}

async function addNote(page: Page, text: string): Promise<void> {
  const thread = page.getByRole('region', { name: 'الملاحظات' });
  await thread.getByLabel('ملاحظة جديدة').fill(text);
  await thread.getByRole('button', { name: 'إضافة الملاحظة' }).click();
}

test('the notes of a habit: added, read back, edited, written offline and sent, deleted', async ({ page, request, context }) => {
  await pairFreshUser(page, request);
  // a habit of this person's own, through «بداية صغيرة»: the wizard (V3-08), its small step and reminder skipped,
  // takes the smallest template, and its last step lands on the habit's page
  await page.goto('/habits');
  await page.getByRole('link', { name: 'بداية صغيرة' }).click();
  await expect(page).toHaveURL(/\/habits\/first$/);
  await page.getByRole('button', { name: 'التالي' }).click();
  await expect(page.getByText('الخطوة 2 من 3')).toBeVisible();
  await page.getByRole('button', { name: 'تخطّي' }).click();
  await expect(page.getByText('الخطوة 3 من 3')).toBeVisible();
  await page.getByRole('button', { name: 'تخطّي' }).click();
  await expect(page).toHaveURL(/\/habits\/[^/]+$/);
  await showNotes(page);

  const thread = page.getByRole('region', { name: 'الملاحظات' });
  await expect(thread.getByText('لا ملاحظات بعد.')).toBeVisible();

  await addNote(page, 'أطفأت الشاشات في العاشرة');
  await expect(thread.getByText('أطفأت الشاشات في العاشرة')).toBeVisible();
  await expect(thread.getByText(/تُرسل عند الاتصال/)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  await page.reload();
  await showNotes(page);
  await expect(thread.getByText('أطفأت الشاشات في العاشرة')).toBeVisible();

  // an edit within the window
  await thread.getByRole('button', { name: 'تعديل' }).click();
  await thread.getByLabel('نص الملاحظة').fill('أطفأت الشاشات في العاشرة والنصف');
  await thread.getByRole('button', { name: 'حفظ التعديل' }).click();
  await expect(thread.getByText('أطفأت الشاشات في العاشرة والنصف')).toBeVisible();
  await expect(thread.getByText(/عُدّلت/)).toBeVisible();

  // without a connection the note waits on the device, and goes when the connection returns
  await context.setOffline(true);
  await addNote(page, 'كتبتها بلا اتصال');
  await expect(thread.getByText('كتبتها بلا اتصال')).toBeVisible();
  await expect(thread.getByText(/تُرسل عند الاتصال/)).toBeVisible();
  await context.setOffline(false);
  await expect(thread.getByText(/تُرسل عند الاتصال/)).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  await page.reload();
  await showNotes(page);
  await expect(thread.getByText('كتبتها بلا اتصال')).toBeVisible();

  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await shotsOf(page, 'notes-thread-habit');
  await page.setViewportSize({ width: 1280, height: 800 });

  // a delete is final
  const offline = thread.getByRole('listitem').filter({ hasText: 'كتبتها بلا اتصال' });
  await offline.getByRole('button', { name: 'حذف' }).click();
  await offline.getByRole('button', { name: 'تأكيد الحذف' }).click();
  await expect(thread.getByText('كتبتها بلا اتصال')).toHaveCount(0);
  await page.reload();
  await showNotes(page);
  await expect(thread.getByText('أطفأت الشاشات في العاشرة والنصف')).toBeVisible();
  await expect(thread.getByText('كتبتها بلا اتصال')).toHaveCount(0);
});

test('the notes of a task: the thread opens with the task and keeps what is added', async ({ page, request }) => {
  await pairFreshUser(page, request);
  const title = `مهمة للملاحظات ${Date.now().toString(36)}`;
  await page.goto('/tasks');
  await expect(page.getByRole('heading', { level: 1, name: 'المهام' })).toBeVisible();
  await page.getByRole('textbox', { name: 'إضافة سريعة' }).fill(title);
  await page.getByRole('button', { name: 'إضافة', exact: true }).click();
  await page.getByRole('button', { name: title, exact: true }).click();

  const dialog = page.getByRole('dialog', { name: 'تعديل المهمة' });
  const thread = dialog.getByRole('region', { name: 'الملاحظات' });
  await expect(thread.getByText('لا ملاحظات بعد.')).toBeVisible();
  await thread.getByLabel('ملاحظة جديدة').fill('الخطوة الأولى تمت');
  await thread.getByRole('button', { name: 'إضافة الملاحظة' }).click();
  await expect(thread.getByText('الخطوة الأولى تمت')).toBeVisible();
  // the task reaches the server through the outbox; the note waits for it, then is taken
  await expect(thread.getByText(/تُرسل عند الاتصال/)).toHaveCount(0, { timeout: SYNC_TIMEOUT });

  await expectNoSeriousA11y(page);
  await shotsOf(page, 'notes-thread-task');
});
