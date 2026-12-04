import type { Page } from '@playwright/test';

import { expectNoSeriousA11y } from './a11y';
import { type Api, expect, riyadhToday, SYNC_TIMEOUT, test } from './fixtures';
import { expectNoHorizontalScroll, expectTargets44, shot } from './shots';

// W14: the meditation page, on a fast clock. A session's whole path with the settle and the one question,
// and what reaches the server: a `meditation_ended` row that the meditation reading returns and the breath
// reading does not. A file of its own, so the session counts of breath.spec.ts stay untouched.

interface Session {
  pattern: string;
  kind: string;
  duration_seconds: number | null;
  completed: boolean;
  feeling: string | null;
}

/** The sessions of today on the server, of one kind. */
async function sessionsOf(api: Api, kind: 'meditation' | 'breath'): Promise<Session[]> {
  const today = riyadhToday();
  const { items } = await api.get<{ items: Session[] }>(`/v1/breath/sessions?from=${today}&to=${today}&kind=${kind}`);
  return items;
}

const silent = (items: readonly Session[]): Session[] => items.filter((s) => s.pattern === 'silent');

/** A fake clock instead of a wait: the settle, the minutes and the five-second send are run by
 *  `fastForward`; the session reads the time from the timestamps, as a tab that slept would. */
async function openMeditate(page: Page): Promise<void> {
  await page.clock.install();
  await page.goto('/meditate');
  await expect(page.getByRole('heading', { level: 1, name: 'التأمل' })).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);
}

/** From the idle page to the minutes running: «بدء التأمل», then the 10 seconds of the settle. */
async function beginMinutes(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'بدء التأمل' }).click();
  await expect(page.getByText(/تبدأ الجلسة بعد/)).toBeVisible();
  await page.clock.fastForward(10_000);
  await expect(page.getByRole('timer')).toBeVisible();
}

test('a five-minute session, then «هادئ أغلب الوقت»: a meditation row on the server, not a breath one', async ({ paired: page, api }) => {
  const before = silent(await sessionsOf(api, 'meditation')).length;
  const breathBefore = (await sessionsOf(api, 'breath')).length;
  await openMeditate(page);
  await expect(page.getByText(/التأمل تمرين للانتباه/)).toBeVisible();
  await page.getByRole('radio', { name: '5', exact: true }).click();
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await shot(page, 'meditate-idle');

  await page.getByRole('button', { name: 'بدء التأمل' }).click();
  await expect(page.getByText(/تبدأ الجلسة بعد/)).toBeVisible();
  await expectNoSeriousA11y(page);
  await shot(page, 'meditate-settle');
  await page.clock.fastForward(10_000);
  await expect(page.getByRole('timer')).toBeVisible();
  await expect(page.getByRole('button', { name: 'إنهاء' })).toBeVisible();
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await shot(page, 'meditate-running');

  await page.clock.fastForward(300_000);
  await expect(page.getByText('كيف كان الذهن في هذه الجلسة؟')).toBeVisible();
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await shot(page, 'meditate-checkin');
  await page.getByRole('button', { name: 'هادئ أغلب الوقت' }).click();

  // back on the idle page, with the session saved
  await expect(page.getByRole('button', { name: 'بدء التأمل' })).toBeVisible();
  await expect(page).toHaveURL(/\/meditate$/);
  await page.clock.fastForward(6_000); // the five-second send
  await expect.poll(async () => silent(await sessionsOf(api, 'meditation')).length, { timeout: SYNC_TIMEOUT }).toBe(before + 1);
  const saved = silent(await sessionsOf(api, 'meditation')).at(-1);
  expect(saved?.kind).toBe('meditation');
  expect(saved?.completed).toBe(true);
  expect(saved?.duration_seconds).toBe(300);
  expect(saved?.feeling).toBe('calmer');
  // the breath reading never sees it
  expect((await sessionsOf(api, 'breath')).length).toBe(breathBefore);

  // the week now holds the minutes
  await page.reload();
  const week = page.getByRole('region', { name: 'هذا الأسبوع' });
  await expect(week).toContainText('دق');
  await expectNoSeriousA11y(page);
  await shot(page, 'meditate-week');
});

test('«إنهاء» after two minutes: a session that did not complete, with no blame, and the safety line in view', async ({ paired: page, api }) => {
  const before = silent(await sessionsOf(api, 'meditation')).length;
  await openMeditate(page);
  await beginMinutes(page);
  await page.clock.fastForward(120_000);
  await page.getByRole('button', { name: 'إنهاء' }).click();
  await expect(page.getByText('لم تكتمل هذه الجلسة')).toBeVisible();
  // the third answer shows the calm line first
  await page.getByRole('button', { name: 'صعب أو مزعج' }).click();
  await expect(page.getByText(/قد يحدث ذلك أحياناً/)).toBeVisible();
  await expectNoSeriousA11y(page);
  await shot(page, 'meditate-hard');
  await page.getByRole('button', { name: 'حفظ الجلسة' }).click();
  await expect(page.getByRole('button', { name: 'بدء التأمل' })).toBeVisible();
  await page.clock.fastForward(6_000);
  await expect.poll(async () => silent(await sessionsOf(api, 'meditation')).length, { timeout: SYNC_TIMEOUT }).toBe(before + 1);
  const saved = silent(await sessionsOf(api, 'meditation')).at(-1);
  expect(saved?.completed).toBe(false);
  expect(saved?.duration_seconds).toBe(120);
  expect(saved?.feeling).toBe('tense');
});

test('the session opened cold goes back to the start, and writes nothing', async ({ paired: page, api }) => {
  const before = silent(await sessionsOf(api, 'meditation')).length;
  await page.goto('/meditate/session');
  await expect(page.getByRole('button', { name: 'بدء التأمل' })).toBeVisible();
  await expect(page).toHaveURL(/\/meditate$/);
  expect(silent(await sessionsOf(api, 'meditation')).length).toBe(before);
});

test('the targets of the page are 44 by 44, with the three sections of «الجلسات» in the switch on a phone', async ({ paired: page, projectName }) => {
  await page.goto('/meditate');
  await expect(page.getByRole('heading', { level: 1, name: 'التأمل' })).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);
  await expectTargets44(page);
  if (projectName === 'mobile') {
    const links = page.getByRole('navigation', { name: 'أقسام الجلسات' }).getByRole('link');
    await expect(links).toHaveText(['التركيز', 'التنفّس', 'التأمل']);
    await expectNoHorizontalScroll(page);
    // at 320 the three labels still fit their segments: none is clipped
    await page.setViewportSize({ width: 320, height: 700 });
    await expectNoHorizontalScroll(page);
    const clipped = await links.evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent));
    expect(clipped, 'labels clipped in the section switch at 320').toEqual([]);
  }
});
