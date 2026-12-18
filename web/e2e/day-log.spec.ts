import { pairFreshUser } from './account';
import { expectNoSeriousA11y } from './a11y';
import { clockStartInsideDay, expect, riyadhDay, SYNC_TIMEOUT, test } from './fixtures';
import { expectNoHorizontalScroll, shot } from './shots';

// «الحماس والامتنان» (/day/log, V2-P5 2ب) against the real server: a brand-new person writes a morning with a point of
// enthusiasm and a gratitude line, and the log shows that day, filtered, with the line of thirty days. The page's
// clock is held inside one Riyadh day, so the run does not depend on the hour it starts.

interface JournalList {
  entries: { part: string; answers: { enthusiasm?: string | null } }[];
}

test('the log shows the enthusiasm and the gratitude of the day, and filters them', async ({ page, request }, testInfo) => {
  await pairFreshUser(page, request);
  const now = clockStartInsideDay();
  await page.clock.setFixedTime(now);
  const day = riyadhDay(now);
  const thanks = `امتنان السجل ${testInfo.project.name} ${Date.now()}`;

  await page.goto('/day/morning');
  await expect(page.getByRole('heading', { name: 'يومية الصباح' })).toBeVisible();
  await page.getByRole('radiogroup', { name: 'الحماس' }).getByRole('radio', { name: 'متوسط', exact: true }).click();
  await page.getByLabel('الامتنان 1').fill(thanks);
  await page.getByRole('button', { name: 'حفظ الصباح' }).click();
  await expect(page.getByText('حُفظ على الجهاز · لم يُرسل بعد')).toBeVisible();

  // The page's own token reads what reached the server: the save is sent after its undo window.
  await expect
    .poll(
      async () => {
        const refreshed = await page.request.post('/v1/auth/refresh', { data: {} });
        const { access_token: token } = (await refreshed.json()) as { access_token: string };
        const res = await page.request.get(`/v1/journal?from=${day}&to=${day}`, { headers: { Authorization: `Bearer ${token}` } });
        const { entries } = (await res.json()) as JournalList;
        return entries.find((e) => e.part === 'morning')?.answers.enthusiasm;
      },
      { timeout: SYNC_TIMEOUT },
    )
    .toBe('متوسط');

  // From the day page to the log, as a person would.
  await page.getByRole('link', { name: 'الحماس والامتنان: السجل' }).click();
  await expect(page).toHaveURL(/\/day\/log$/);
  await expect(page.getByRole('heading', { level: 1, name: 'الحماس والامتنان' })).toBeVisible();
  await expect(page.getByText('متوسط (3 من 5)')).toBeVisible();
  await expect(page.getByText(thanks)).toBeVisible();
  await expect(page.getByRole('img', { name: /^الحماس في آخر ثلاثين يوماً: 1 من 30 يوماً، آخرها متوسط$/ })).toBeVisible();
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await shot(page, `day-log-${scheme}`);
  }
  await page.emulateMedia({ colorScheme: 'light' });

  // The filter is written in the address and keeps only the gratitude in the day-by-day list. V3-05 (plan 3.2):
  // the thirty-day card stays above the list under every filter (was: hidden under «الامتنان»).
  await page.getByRole('radio', { name: 'الامتنان', exact: true }).click();
  await expect(page).toHaveURL(/\/day\/log\?show=grat$/);
  await expect(page.getByText(thanks)).toBeVisible();
  await expect(page.getByText('متوسط (3 من 5)')).toHaveCount(0);
  await expect(page.getByRole('img', { name: /الحماس في آخر ثلاثين يوماً/ })).toBeVisible();

  // A reload keeps it.
  await page.reload();
  await expect(page.getByRole('radio', { name: 'الامتنان', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
});
