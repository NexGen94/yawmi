import { expectNoSeriousA11y } from './a11y';
import { expect, PROJECT_DATA, riyadhToday, SYNC_TIMEOUT, test } from './fixtures';
import { showHomeCard } from './home-cards';
import { expectNoHorizontalScroll, shot } from './shots';

interface JournalList {
  entries: {
    day: string;
    part: string;
    answers: { planned_minutes?: number | null; priorities?: { title: string }[]; enthusiasm?: string | null; gratitude?: string[] };
  }[];
}

test('the morning journal saves the planned minutes of the project', async ({ paired: page, api, projectName }) => {
  const { plannedMinutes } = PROJECT_DATA[projectName];
  const today = riyadhToday();
  // Different in every run: on a reused database the server holds the values of the last run, so
  // only a marker written now proves that this save reached it.
  const marker = `أولوية ${projectName} ${Date.now()}`;

  // From the home page to the morning card, as a person would. The day's entries start off on the board: turn them on.
  await showHomeCard(page, /إدخالات اليوم/);
  // «بدء» on a fresh day, «عرض» once an earlier run saved it; not the habit row's «تفاصيل» link.
  await page.getByRole('link', { name: /^(بدء|عرض) يومية الصباح$/ }).click();
  await expect(page).toHaveURL(/\/day\/morning$/);
  await expect(page.getByRole('heading', { level: 1, name: 'يومية الصباح' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'يومية الصباح' })).toBeVisible();

  await page.getByLabel('الأولوية 1').fill(marker);
  const chip = page
    .getByRole('group', { name: 'الدقائق المقررة' })
    .getByRole('button', { name: String(plannedMinutes), exact: true });
  // A chip is a toggle: a saved morning of an earlier run may have it chosen already.
  if ((await chip.getAttribute('aria-pressed')) !== 'true') await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');

  // V2-P5 (2أ): one page. Enthusiasm is a point of five.
  const point = page.getByRole('radiogroup', { name: 'الحماس' }).getByRole('radio', { name: 'عالٍ', exact: true });
  await point.click();
  await expect(point).toHaveAttribute('aria-checked', 'true');
  const thanks = `امتنان ${projectName} ${Date.now()}`;
  await page.getByLabel('الامتنان 1').fill(thanks);
  // V3-05: a new morning shows its three gratitude lines at once (was: «سطر آخر» opened the second line). A
  // morning saved by an earlier run shows its own lines, so the second line is only looked for when it is there.
  const second = page.getByLabel('الامتنان 2', { exact: true });
  if ((await second.count()) > 0) await expect(second).toBeVisible();

  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await shot(page, 'morning-form');

  await page.getByRole('button', { name: 'حفظ الصباح' }).click();

  // The server holds the value of this project once the outbox is sent (a save can be undone for
  // five seconds first).
  await expect
    .poll(
      async () => {
        const { entries } = await api.get<JournalList>(`/v1/journal?from=${today}&to=${today}`);
        const morning = entries.find((e) => e.part === 'morning');
        return {
          title: morning?.answers.priorities?.[0]?.title,
          minutes: morning?.answers.planned_minutes,
          enthusiasm: morning?.answers.enthusiasm,
          thanks: morning?.answers.gratitude?.[0],
        };
      },
      { timeout: SYNC_TIMEOUT },
    )
    .toEqual({ title: marker, minutes: plannedMinutes, enthusiasm: 'عالٍ', thanks });

  // V3-05 (acceptance 4): the saved morning offers «بدء تركيز N دقيقة», which starts the session itself with the
  // minutes chosen (through the one-session guard) and opens /focus on it, not on the setup.
  await page
    .getByRole('region', { name: 'حفظ الصباح' })
    .getByRole('link', { name: /^بدء تركيز / })
    .click();
  await expect(page).toHaveURL(/\/focus$/);
  await expect(page.getByRole('timer')).toHaveText(new RegExp(`^(${plannedMinutes - 1}|${plannedMinutes}):\\d\\d$`));
  await expect(page.getByRole('button', { name: 'بدء' })).toHaveCount(0);
  // Not kept: the session this test started is let go, so it leaves nothing running for the other tests.
  await page.getByRole('button', { name: 'إنهاء' }).click();
  await page.getByRole('button', { name: 'تجاهل الجلسة' }).click();

  // And the home page says so.
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible();
  await expect(page.locator('.day-card-status').first()).toContainText(`حُفظت · ${plannedMinutes}`);

  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await shot(page, 'morning-home');
});
