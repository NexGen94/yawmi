import type { Locator, Page } from '@playwright/test';

import { expectFocusRing, expectNoSeriousA11y, expectRingAtEveryTabStop } from './a11y';
import { expect, newPairCode, PROJECT_DATA, riyadhToday, sharedStateTest as test, SYNC_TIMEOUT } from './fixtures';
import { showHomeCard } from './home-cards';

// One whole path with the keyboard and nothing else (Task 24, step 5): pairing, a tick, the evening
// journal, then a question. No click, no mouse: every control is reached with Tab (so each one is in
// the tab order and shows where it is) and used with Enter, Space or the arrow keys. The second test
// is the Arabic layout: K types «ن» and / types «ظ», and, since D-171, no key of either layout opens
// anything: «سؤال» is a button, reached with Tab.

/** The words of the evening's mood faces, 1 to 5 (`MOOD_FACES` in `src/pages/day/MoodScale.tsx`, D-177). */
const MOOD_WORDS = ['صعب', 'منخفض', 'متوسط', 'جيد', 'رائع'] as const;
const QUESTION = 'ما حالة أهدافي هذا الأسبوع؟';
const FAKE_LINE = 'هذا رد ثابت من مزوّد وهمي للاختبار.';

interface JournalList {
  entries: { part: string; answers: { win?: string | null } }[];
}

/** Presses Tab until `target` has the focus, and says where the focus went on the way. */
async function tabTo(page: Page, target: Locator, max = 120): Promise<void> {
  await expect(target).toBeVisible();
  for (let step = 0; step < max; step += 1) {
    // Asked of the locator each time: a page that draws again swaps the element under a held handle.
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached the control within ${max} presses`);
}

/** Opens the folded habit groups with the keyboard alone (Tab to the fold button, Enter), so that every row can be read
 *  without a click: this spec is the keyboard-only path. The groups are drawn once the habits are read, so it waits
 *  for the first one before it counts the folds. */
async function openHabitGroupsByKeyboard(page: Page): Promise<void> {
  await page.locator('.due-habits .habit-group').first().waitFor();
  const folded = page.locator('.group-fold-btn[aria-expanded="false"]');
  while ((await folded.count()) > 0) {
    await tabTo(page, folded.first());
    await page.keyboard.press('Enter');
  }
}

test('pairing, a tick, the evening journal and a question, with the keyboard alone', async ({
  page,
  request,
  api,
  projectName,
}) => {
  const { minutesCode, mood } = PROJECT_DATA[projectName];
  const today = riyadhToday();
  const marker = `لوحة المفاتيح ${projectName} ${Date.now()}`;
  await api.send('DELETE', '/v1/ai/consent');
  await api.send('DELETE', '/v1/ai/memory');

  // ---- pairing: Tab to the field, type the code, Enter ----
  const code = await newPairCode(request);
  await page.goto('/pair');
  const field = page.getByLabel('كود الإقران');
  await tabTo(page, field);
  await expectFocusRing(page);
  await page.keyboard.type(code);
  await page.keyboard.press('Enter');
  await page.waitForURL((url) => url.pathname === '/');
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible();

  // ---- a quick add on a minutes habit: Tab to «+5», Enter ----
  await openHabitGroupsByKeyboard(page);
  const row = page.locator(`li[data-code="${minutesCode}"]`);
  await expect(row).toBeVisible();
  const read = async (): Promise<number> => Number(/^\D*(\d+)/.exec((await row.locator('.check-note').innerText()).trim())?.[1] ?? 0);
  const before = await read();
  const plusFive = row.getByRole('button', { name: /^\+5/ });
  await tabTo(page, plusFive);
  await expectFocusRing(page);
  await page.keyboard.press('Enter');
  await expect.poll(read).toBe(before + 5);

  // ---- the evening: the link «إغلاق اليوم», the mood with the arrow keys, the words, close ----
  // (the day's entries start off on the board, and before 15:00 the quiet link is in them: switched on once, with the pointer)
  await showHomeCard(page, /إدخالات اليوم/);
  const toEvening = page.getByRole('link', { name: /إغلاق اليوم|تعديل الإغلاق/ });
  await tabTo(page, toEvening);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/day\/evening$/);
  await expect(page.getByRole('heading', { name: 'يومية المساء' })).toBeVisible();
  // A day that is already closed opens as a summary: «تعديل الإغلاق» opens the form, by keyboard too. V3-05:
  // the h1 is there before the day is read, so wait for the form or the summary first.
  const reopen = page.getByRole('button', { name: 'تعديل الإغلاق' });
  await expect(reopen.or(page.getByRole('button', { name: 'إغلاق اليوم' }))).toBeVisible();
  if (await reopen.isVisible()) {
    await tabTo(page, reopen);
    await page.keyboard.press('Enter');
  }

  // The mood group is one tab stop (the chosen step, or the first when none is); the arrows move
  // inside it.
  const first = page.getByRole('radiogroup', { name: 'المزاج' }).locator('[role="radio"][tabindex="0"]');
  await tabTo(page, first);
  // V3-05: a face is named by its word (was by its number), from «صعب» (1) to «رائع» (5)
  const wanted = page.getByRole('radio', { name: MOOD_WORDS[mood - 1], exact: true });
  for (const arrow of ['ArrowLeft', 'ArrowRight']) {
    for (let press = 0; press < 5 && !(await wanted.isChecked()); press += 1) await page.keyboard.press(arrow);
  }
  await expect(wanted).toBeChecked();

  await tabTo(page, page.getByLabel('إنجاز اليوم'));
  await page.keyboard.type(marker);
  await tabTo(page, page.getByRole('button', { name: 'إغلاق اليوم' }));
  await expectFocusRing(page);
  await expectNoSeriousA11y(page);
  await page.keyboard.press('Enter');
  await expect
    .poll(
      async () => (await api.get<JournalList>(`/v1/journal?from=${today}&to=${today}`)).entries.find((e) => e.part === 'evening')?.answers.win,
      { timeout: SYNC_TIMEOUT },
    )
    .toBe(marker);

  // ---- a question: Tab to the «سؤال» button, Enter, type, Tab to «سؤال», Enter, then the consent with Enter on «موافقة» ----
  await tabTo(page, page.getByRole('banner').getByRole('button', { name: 'سؤال' }), 160);
  await page.keyboard.press('Enter');
  const panel = page.getByRole('dialog', { name: 'مساعد يومي' });
  await expect(panel).toBeVisible();
  const question = panel.getByLabel('السؤال');
  await expect(question).toBeFocused();
  await page.keyboard.type(QUESTION);
  await tabTo(page, panel.getByRole('button', { name: 'إرسال', exact: true }));
  await page.keyboard.press('Enter');
  const consent = page.getByRole('dialog', { name: /Anthropic/ });
  await expect(consent).toBeVisible();
  await tabTo(page, consent.getByRole('button', { name: 'موافقة' }));
  await expectFocusRing(page);
  await page.keyboard.press('Enter');
  await expect(panel.getByText(FAKE_LINE)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();

  await api.send('DELETE', '/v1/ai/memory');
  await api.send('DELETE', '/v1/ai/consent');
});

test('on the Arabic layout Ctrl+K and / open nothing (D-171), and the «سؤال» button opens and Escape closes it', async ({ paired: page }) => {
  // The keys of the Arabic layout: the physical key is the same, the character is not. Playwright
  // sends the characters of the US layout, so the events of the Arabic one are made here.
  const press = (code: string, key: string, ctrlKey: boolean): Promise<void> =>
    page.evaluate(
      ({ code, key, ctrlKey }) => {
        document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { code, key, ctrlKey, bubbles: true, cancelable: true }));
      },
      { code, key, ctrlKey },
    );
  const panel = page.getByRole('dialog', { name: 'مساعد يومي' });

  await press('KeyK', 'ن', true);
  await press('Slash', 'ظ', false);
  await page.keyboard.press('Control+KeyK');
  await page.keyboard.press('Slash');
  await expect(panel).toHaveCount(0);

  const button = page.getByRole('banner').getByRole('button', { name: 'سؤال' });
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(panel).toBeVisible();
  await expect(panel.getByLabel('السؤال')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(button).toBeFocused();

  // Inside a field the slash is text and nothing else.
  await page.goto('/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'الإعدادات' })).toBeVisible();
  const input = page.locator('input[type="text"], textarea').first();
  await input.focus();
  await press('Slash', 'ظ', false);
  await press('KeyK', 'ن', true);
  await expect(panel).toHaveCount(0);
});

// W10: the habits pages with the keyboard alone: the board, the rest day dialog and the new-habit editor.
test('the habits board, its rest day dialog and the editor are used with the keyboard alone', async ({ paired: page, api, projectName }) => {
  await api.send('POST', '/v1/habits', {
    title_ar: `عادة لوحة المفاتيح ${projectName} ${Date.now()}`,
    kind: 'boolean',
    unit: '',
    period: 'day',
    target_per_period: 1,
    schedule_kind: 'every_day',
    anchor: 'free',
    polarity: 'build',
  });
  await page.goto('/habits');
  await expect(page.getByRole('heading', { level: 1, name: 'العادات' })).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);

  // The rest day dialog: Enter opens it, Tab stays inside, Escape closes it and gives the focus back.
  const rest = page.getByRole('button', { name: 'يوم راحة' });
  await tabTo(page, rest);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'يوم راحة' });
  await expect(dialog).toBeVisible();
  for (let press = 0; press < 6; press += 1) {
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((el) => el.contains(document.activeElement)), 'Tab stays inside the dialog').toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(rest).toBeFocused();

  // Every stop of the board shows where the focus is.
  expect(await expectRingAtEveryTabStop(page, 40), 'the board has a tab order').toBeGreaterThan(5);

  // The editor: the «كم مرة؟» cards are one group with one tab stop, and every stop shows a ring.
  await page.goto('/habits/new');
  await expect(page.getByRole('heading', { level: 1, name: 'عادة جديدة' })).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'كم مرة؟' }).locator('[role="radio"][tabindex="0"]')).toHaveCount(1);
  expect(await expectRingAtEveryTabStop(page, 40), 'the editor has a tab order').toBeGreaterThan(5);
});

// W14: the meditation page and the goals view switcher with the keyboard alone. The chips of a switch are one
// tab stop and the arrows move in the visual direction: on a page that reads from the right, ArrowLeft goes to the
// next one. The session starts with Enter and is left with Enter on «إنهاء»; nothing is written for a settle.
async function meditationsToday(api: { get<T>(path: string): Promise<T> }): Promise<number> {
  const today = riyadhToday();
  return (await api.get<{ items: unknown[] }>(`/v1/breath/sessions?from=${today}&to=${today}&kind=meditation`)).items.length;
}

test('meditate: the length, the start and the end with the keyboard alone', async ({ paired: page, api }) => {
  const before = await meditationsToday(api);
  await page.goto('/meditate');
  await expect(page.getByRole('heading', { level: 1, name: 'التأمل' })).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);
  const chosen = page.getByRole('radiogroup', { name: 'المدة بالدقائق' }).locator('[role="radio"][tabindex="0"]');
  await expect(chosen).toHaveCount(1);
  await tabTo(page, chosen);
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('radio', { name: '15', exact: true })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: '10', exact: true })).toHaveAttribute('aria-checked', 'true');
  expect(await expectRingAtEveryTabStop(page, 40), 'the page has a tab order').toBeGreaterThan(3);

  await tabTo(page, page.getByRole('button', { name: 'بدء التأمل' }));
  await page.keyboard.press('Enter');
  await expect(page.getByText(/تبدأ الجلسة بعد/)).toBeVisible();
  await tabTo(page, page.getByRole('button', { name: 'إنهاء' }));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'بدء التأمل' })).toBeVisible();
  expect(await meditationsToday(api)).toBe(before);
});

test('goals: every view is its own Tab stop, Enter or Space chooses it (D-171), and the arrows still follow the eye in RTL', async ({ paired: page }) => {
  await page.goto('/goals?view=tree');
  await expect(page.getByRole('heading', { level: 1, name: 'الأهداف' })).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);
  const group = page.getByRole('radiogroup', { name: 'العرض' });
  await expect(group.locator('[role="radio"][tabindex="-1"]')).toHaveCount(0);
  const tree = page.getByRole('radio', { name: 'الشجرة', exact: true });
  const table = page.getByRole('radio', { name: 'الجدول', exact: true });
  await tabTo(page, tree);
  await page.keyboard.press('Tab');
  await expect(table).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(table).toHaveAttribute('aria-checked', 'true');
  await expect(page).toHaveURL(/view=table/);
  await page.keyboard.press('Shift+Tab');
  await expect(tree).toBeFocused();
  await page.keyboard.press('Space');
  await expect(tree).toHaveAttribute('aria-checked', 'true');
  await expect(page).toHaveURL(/view=tree/);
  await page.keyboard.press('ArrowLeft');
  await expect(table).toHaveAttribute('aria-checked', 'true');
  await expect(page).toHaveURL(/view=table/);
});
