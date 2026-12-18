import type { Page } from '@playwright/test';

import { expectNoSeriousA11y } from './a11y';
import { expect, PROJECT_DATA, test } from './fixtures';
import { showHomeCard } from './home-cards';
import { expectNoHorizontalScroll, expectTargets44, shot } from './shots';

// D-106 (W9): the shell and the home page by size. The sizes are set with setViewportSize because the
// config has the 1280 and 390 projects only. The shots (home at 390, 768 and 1440 in both schemes, the
// quick log, the AI line) are read by the design review and the owner.

type Scheme = 'light' | 'dark';

async function openHome(page: Page, width: number, scheme: Scheme = 'light'): Promise<void> {
  await page.setViewportSize({ width, height: width >= 1200 ? 900 : 844 });
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

test('home: no horizontal scroll at 320, 390, 768 and 1440', async ({ paired: page }) => {
  for (const width of [320, 390, 768, 1440]) {
    await openHome(page, width);
    await expectNoHorizontalScroll(page);
  }
});

test('home: one navigation, no serious axe violation, targets of 44px, at 390, 768 and 1440 in both schemes', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough for the sizes');
  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [390, 768, 1440]) {
      await openHome(page, width, scheme);
      await expect(page.getByRole('navigation', { name: 'التنقل الرئيسي' })).toHaveCount(1);
      await expectNoSeriousA11y(page);
      await expectTargets44(page);
      await shot(page, `home-${width}-${scheme}`);
    }
  }
});

// One primary button, or none once the day is closed (the e2e day may already be).
test('home: never more than one primary button', async ({ paired: page }) => {
  await openHome(page, 1440);
  expect(await page.locator('main .btn-primary').count()).toBeLessThanOrEqual(1);
});

// D-171: there is no keyboard shortcut. The keys the old handler took open nothing and move nowhere.
test('no shortcut: «?», Ctrl+K, Ctrl+J, Alt+Z, N and G then H open nothing and go nowhere, at 1440 in both schemes', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough');
  for (const scheme of ['light', 'dark'] as const) {
    await openHome(page, 1440, scheme);
    for (const chord of ['Shift+Slash', 'Control+KeyK', 'Control+KeyJ', 'Alt+KeyZ', 'KeyN', 'KeyG', 'KeyH']) await page.keyboard.press(chord);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'تسجيل عادة' })).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('.quick-rail, .quick-fab, [aria-keyshortcuts], kbd')).toHaveCount(0);
  }
});

test('quick log: the panel at 1440 and the sheet at 390, shots and Escape', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough for the shots');
  await openHome(page, 1440);
  // «جديد» in the top bar holds «تسجيل عادة»: open it with the keyboard, and Escape gives the focus back to «جديد»
  const open = page.getByRole('banner').getByRole('button', { name: 'جديد' });
  await open.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'تسجيل عادة' }).click();
  const panel = page.getByRole('region', { name: 'تسجيل عادة' });
  await expect(panel).toBeVisible();
  await expectNoSeriousA11y(page);
  await shot(page, 'quick-log-1440');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(open).toBeFocused();

  await openHome(page, 390);
  const plus = page.getByRole('button', { name: 'إضافة سريعة' });
  await plus.click();
  await page.getByRole('menuitem', { name: 'تسجيل عادة' }).click();
  const sheet = page.getByRole('dialog', { name: 'تسجيل عادة' });
  await expect(sheet).toBeVisible();
  await expectNoSeriousA11y(page);
  await shot(page, 'quick-log-390');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(plus).toBeFocused();
});

test('AI line: a line of the day summary says why, hides with one tap and comes back with «تراجع», at 390', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough for the shots');
  await openHome(page, 390);
  // The day summary starts off on the board (the indicators say the same numbers): this test turns it on.
  await showHomeCard(page, /ملخص اليوم/);
  // The seeded day has an insight, so the lines are the AI's (with «لماذا هذا؟»); a day without one has the plain line.
  const line = page.locator('.ai-line').first();
  await expect(line).toBeVisible();
  const why = line.getByRole('button', { name: 'لماذا هذا؟' });
  if ((await why.count()) > 0) {
    await why.click();
    await expect(why).toHaveAttribute('aria-expanded', 'true');
  } else {
    await expect(line).toContainText('كيف حُسب: من أرقام اليوم على هذا الجهاز، بلا ذكاء اصطناعي.');
    await expect(line).not.toContainText('تقدير');
  }
  await line.scrollIntoViewIfNeeded();
  await shot(page, 'ai-line-open-390');
  const count = await page.locator('.ai-line').count();
  await line.getByRole('button', { name: /إخفاء/ }).click();
  await expect(page.locator('.ai-line')).toHaveCount(count - 1);
  await shot(page, 'ai-line-hidden-390');
  await page.getByRole('button', { name: 'تراجع' }).click();
  await expect(page.locator('.ai-line')).toHaveCount(count);
});

// m14 and m11: nothing on entry; the first tick on this device offers the install card and celebrates the row;
// «كيف أثبّت؟» opens the three steps in place; «ليس الآن» ends it for good (it stays gone after a reload).
test('install card and celebration at 390: after the first tick only, steps in place, gone for good after «ليس الآن»', async ({
  paired: page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough for the shots');
  await openHome(page, 390);
  await expect(page.locator('.install-card')).toHaveCount(0);

  // The desktop project has run its own tick habit by now (offline.spec leaves it done); the habit of the
  // phone project is untouched until that project runs, and the tick is taken back below.
  const row = page.locator(`li.habit-row[data-code="${PROJECT_DATA.mobile.tickCode}"]`);
  await expect(row).toBeVisible();
  test.skip((await row.locator('.check-row').getAttribute('aria-pressed')) === 'true', 'an earlier run left this habit done');
  await row.locator('.check-row').click();
  await expect(row.locator('.check-row')).toHaveAttribute('aria-pressed', 'true');
  await expect(row).toHaveClass(/habit-cele/);
  await shot(page, 'celebration-390');

  const card = page.locator('.install-card');
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: 'تثبيت', exact: true })).toHaveCount(0);
  await card.scrollIntoViewIfNeeded();
  await shot(page, 'install-card-390');
  const how = card.getByRole('button', { name: 'كيف أثبّت؟' });
  await how.click();
  await expect(how).toHaveAttribute('aria-expanded', 'true');
  await expect(card.locator('.install-steps li')).toHaveCount(3);
  await shot(page, 'install-steps-390');
  await expectNoSeriousA11y(page);

  // take the tick back inside the five-second window, so that the shared day is left as it was found
  await row.locator('.check-row').click();
  await expect(row.locator('.check-row')).toHaveAttribute('aria-pressed', 'false');

  await card.getByRole('button', { name: 'ليس الآن' }).click();
  await expect(card).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible();
  await expect(page.locator('.install-card')).toHaveCount(0);
});

test('the section switch and the header capsule at 390', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/focus');
  await expect(page.getByRole('heading', { level: 1, name: 'التركيز' })).toBeVisible();
  const section = page.getByRole('navigation', { name: 'أقسام الجلسات' });
  await expect(section.getByRole('link')).toHaveText(['التركيز', 'التنفّس', 'التأمل']);
  await expect(page.getByRole('banner').getByRole('button', { name: 'سؤال' })).toBeVisible();
  await expectNoHorizontalScroll(page);
});

// ---------- Fix round 1 (W9 review): what home shows first, the order of Tab, the header, the icons ----------

test('home: the habits are in the first screen at 1440x900, and at 390x844 once «مضغوطة» is on (what now, at a glance)', async ({ paired: page }) => {
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    await openHome(page, width);
    await page.setViewportSize({ width, height });
    if (width < 640) {
      // V2-P2: a phone shows the indicators and today's tasks first; the habits come into the first screen with the
      // compact switch of «تخصيص» (kept on the device).
      await page.getByRole('button', { name: 'تخصيص الرئيسية', exact: true }).click();
      await page.getByRole('dialog', { name: 'تخصيص الرئيسية' }).getByRole('radio', { name: 'مضغوطة' }).click();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog', { name: 'تخصيص الرئيسية' })).toHaveCount(0);
    }
    const rows = page.locator('.due-habits .habit-row');
    const count = await rows.count();
    expect(count, 'the seeded day has habits due').toBeGreaterThan(0);
    // The first row is whole inside the window at 390; at 1440 the first four (or all there are) are (a row is
    // about 90px with its strength line and its quick actions, so a fifth is not whole at 900px).
    for (let i = 0; i < (width >= 1200 ? Math.min(4, count) : 1); i += 1) {
      const box = await rows.nth(i).boundingBox();
      expect(box, `habit row ${i}`).not.toBeNull();
      expect((box?.y ?? 0) + (box?.height ?? 0), `habit row ${i} ends inside ${height}px at ${width}`).toBeLessThanOrEqual(height);
    }
  }
});

test('home at 390: Tab goes down the page in the order the eye does', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough');
  await openHome(page, 390);
  const tops: number[] = [];
  for (let step = 0; step < 90; step += 1) {
    await page.keyboard.press('Tab');
    const at = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || !el.closest('main')) return null;
      return el.getBoundingClientRect().top + window.scrollY;
    });
    if (at === null) {
      if (tops.length > 0) break;
      continue;
    }
    tops.push(at);
  }
  expect(tops.length).toBeGreaterThan(3);
  for (let i = 1; i < tops.length; i += 1) {
    expect(tops[i] ?? 0, `Tab stop ${i} is not above the one before it`).toBeGreaterThanOrEqual((tops[i - 1] ?? 0) - 2);
  }
});

test('the phone header holds the brand and one capsule (search, «سؤال», the state, settings), whole inside the window at 320 and 390, with no theme control', async ({ paired: page }) => {
  for (const width of [320, 390]) {
    await openHome(page, width);
    const header = page.getByRole('banner');
    await expect(header.getByRole('radiogroup', { name: 'المظهر' })).toHaveCount(0);
    for (const name of ['فتح البحث', 'سؤال']) {
      const box = await header.getByRole('button', { name }).boundingBox();
      expect(box?.x ?? -1, `${name} at ${width}`).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? 0), `${name} at ${width}`).toBeLessThanOrEqual(width);
      expect(box?.height ?? 0, `${name} at ${width}`).toBeGreaterThanOrEqual(43.5);
    }
    const settings = await header.getByRole('link', { name: 'الإعدادات' }).boundingBox();
    expect((settings?.x ?? 0) + (settings?.width ?? 0), `settings at ${width}`).toBeLessThanOrEqual(width);
    // one round floating button on the page, the quick log, in the bottom bar
    await expect(page.locator('.bar-plus')).toHaveCount(1);
    await expect(page.locator('.quick-fab, .quick-rail')).toHaveCount(0);
    await expectNoHorizontalScroll(page);
  }
});

test('the icons of the shell are outlines, not solid shapes (the side panel, the top bar and «سؤال»)', async ({ paired: page }) => {
  await openHome(page, 1440);
  for (const selector of ['.sidebar svg', '.topbar svg', '.ask-pill svg']) {
    const fills = await page.locator(selector).evaluateAll((els) => els.map((el) => getComputedStyle(el).fill));
    expect(fills.length, selector).toBeGreaterThan(0);
    for (const fill of fills) expect(fill, selector).toBe('none');
  }
});

test('a running session bar never hides the end of the page or a focused control, at 390', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/focus');
  await expect(page.getByRole('heading', { level: 1, name: 'التركيز' })).toBeVisible();
  await page.getByRole('button', { name: 'بدء' }).click();
  await expect(page.getByRole('timer')).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);
  await page.waitForTimeout(500);
  const bar = page.locator('.sess-bar');
  await expect(bar).toBeVisible();
  const barTop = (await bar.boundingBox())?.y ?? 0;

  // the end of the page ends above the bar: scroll its last element to the end and look where it lands
  const lastBottom = await page.evaluate(async () => {
    const flowing = [...document.querySelectorAll('main *')].filter(
      (el) => el.getBoundingClientRect().height > 0 && getComputedStyle(el).position !== 'fixed' && !el.closest('.sess-bar, .toast'),
    );
    const last = flowing.reduce((a, b) => (b.getBoundingClientRect().bottom + scrollY > a.getBoundingClientRect().bottom + scrollY ? b : a));
    last.scrollIntoView({ block: 'end' });
    window.scrollTo(0, document.documentElement.scrollHeight);
    await new Promise((resolve) => setTimeout(resolve, 200));
    return last.getBoundingClientRect().bottom;
  });
  expect(lastBottom, 'the last content ends above the session bar').toBeLessThanOrEqual(barTop);

  // a control the keyboard reaches is never under the bar or the bottom bar
  await page.evaluate(() => window.scrollTo(0, 0));
  for (let step = 0; step < 90; step += 1) {
    await page.keyboard.press('Tab');
    const hidden = await page.evaluate((limit) => {
      const el = document.activeElement;
      if (!el || el === document.body || el.closest('.sess-bar, .bottom-bar, header, .skip-link')) return null;
      const r = el.getBoundingClientRect();
      return r.bottom > limit ? `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} bottom=${Math.round(r.bottom)}` : null;
    }, barTop);
    expect(hidden, `Tab stop ${step} is under the session bar`).toBeNull();
  }
});

test('quick log at 1440 opens under «جديد» in the top bar, not over the side panel', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough');
  await openHome(page, 1440);
  const open = page.getByRole('banner').getByRole('button', { name: 'جديد' });
  await open.click();
  await page.getByRole('menuitem', { name: 'تسجيل عادة' }).click();
  const panel = page.getByRole('region', { name: 'تسجيل عادة' });
  await expect(panel).toBeVisible();
  const p = await panel.boundingBox();
  const side = await page.locator('.sidebar').boundingBox();
  const button = await open.boundingBox();
  expect(p && side && button, 'the three boxes').toBeTruthy();
  if (p && side && button) {
    const overlap = Math.min(p.x + p.width, side.x + side.width) - Math.max(p.x, side.x);
    expect(overlap, 'the panel overlaps the side panel').toBeLessThanOrEqual(0);
    expect(p.y, 'the panel is under the button').toBeGreaterThanOrEqual(button.y + button.height);
  }
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(open).toBeFocused();
});

test('quick log at 390: the tick circle is at the inline start of each row, as on home', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough');
  await openHome(page, 390);
  await page.getByRole('button', { name: 'إضافة سريعة' }).click();
  await page.getByRole('menuitem', { name: 'تسجيل عادة' }).click();
  const sheet = page.getByRole('dialog', { name: 'تسجيل عادة' });
  await expect(sheet).toBeVisible();
  const row = sheet.locator('.quick-row').first();
  if ((await row.count()) === 0) test.skip(true, 'no habit left today to draw');
  const mark = await row.locator('.quick-mark').boundingBox();
  const title = await row.locator('.quick-title').boundingBox();
  // right to left: the start is the right edge, so the mark is to the right of the title
  expect((mark?.x ?? 0) + (mark?.width ?? 0)).toBeGreaterThan((title?.x ?? 0) + (title?.width ?? 0) - 1);
});

// ---------- Fix round 2 (W9 review): nothing the person is ticking moves; the rail says offline in words ----------

// m14: the install card is offered by the first tick, below the list that was ticked. When it appears, the rows
// above it keep their place (the person is mid-way through logging, and the «تراجع» toast opens at the same moment).
test('the install card appears below the habits: the first rows do not move, at 390 and 1440', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough');
  for (const width of [390, 1440]) {
    await page.goto('/');
    await page.evaluate(() => localStorage.removeItem('yawmi.install'));
    await openHome(page, width);
    await expect(page.locator('.install-card')).toHaveCount(0);
    const rows = page.locator('.due-habits .habit-row');
    const pending = rows.filter({ has: page.locator('.check-row[aria-pressed="false"]') });
    test.skip((await pending.count()) === 0, 'every habit of the seeded day is already done');
    const top = (n: number): Promise<number> => rows.nth(n).evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    const before = [await top(0), await top(1)];
    // the row by its code: a locator on «not pressed» would point at the next row once this one is
    const code = await pending.first().getAttribute('data-code');
    const ticked = page.locator(`li.habit-row[data-code="${code}"] .check-row`);
    await ticked.click();
    await expect(ticked).toHaveAttribute('aria-pressed', 'true');
    const card = page.locator('.install-card');
    await expect(card).toBeVisible();
    const after = [await top(0), await top(1)];
    expect(after, `rows above the card at ${width}`).toEqual(before);
    // and it sits after the list, not between the next step and the list
    const list = (await page.locator('.home-habits').boundingBox())?.y ?? 0;
    expect((await card.boundingBox())?.y ?? 0, `the card is below the list start at ${width}`).toBeGreaterThan(list);
    // leave the day as it was found: take the tick back inside the window of the toast
    await ticked.click();
    await expect(ticked).toHaveAttribute('aria-pressed', 'false');
    await card.getByRole('button', { name: 'ليس الآن' }).click();
  }
});

// The rail is the only navigation from 640 to 1199px: every entry is a 44px target with its name as a tip (the label is
// read, not drawn), and offline is said in words in the top bar, beside the hollow ring (not a ring alone, WCAG 1.4.1).
test('rail at 768: every entry a 44px target with its name; offline is a word in the top bar and a hollow ring', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough');
  await openHome(page, 768);
  const rail = page.locator('.sidebar[data-rail]');
  await expect(rail).toBeVisible();
  const links = rail.locator('.sidebar-nav a.nav-item');
  const count = await links.count();
  expect(count, 'the ten entries of the rail').toBeGreaterThanOrEqual(10);
  for (let i = 0; i < count; i += 1) {
    const info = await links.nth(i).evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { w: r.width, h: r.height, name: (el.textContent ?? '').trim(), tip: el.getAttribute('title') };
    });
    expect(info.name, `entry ${i} has a name`).not.toBe('');
    expect(info.tip, `entry ${info.name} has a tip`).toBe(info.name);
    expect(info.w, `target ${info.name}`).toBeGreaterThanOrEqual(44);
    expect(info.h, `target ${info.name}`).toBeGreaterThanOrEqual(44);
  }
  await page.context().setOffline(true);
  const state = page.getByRole('banner').locator('.tb-sync');
  await expect(state).toBeVisible();
  await expect(state).toContainText('بلا اتصال');
  // the sentence is drawn too, under the bar: the rail hides the one of the sidebar
  await expect(page.locator('.offline-strip')).toBeVisible();
  await expect(page.locator('.offline-strip')).toContainText('تُحفظ التسجيلات على الجهاز');
  expect(await state.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(12);
  const ring = await rail.locator('.connection-dot').evaluate((el) => getComputedStyle(el).borderTopWidth);
  expect(parseFloat(ring), 'offline is a ring, not only another colour').toBeGreaterThanOrEqual(2);
  await expectNoHorizontalScroll(page);
  await shot(page, 'rail-offline-768');
  await page.context().setOffline(false);
  await expect(state).toContainText('محفوظ');
});

// The full side panel says what offline means in its own foot; the strip under the top bar is for the rail alone.
test('offline at 1440: the side panel says the sentence once, and no strip repeats it under the top bar', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough');
  await openHome(page, 1440);
  await page.context().setOffline(true);
  const note = page.locator('.sidebar .connection-note');
  await expect(note).toBeVisible();
  await expect(note).toContainText('تُحفظ التسجيلات على الجهاز');
  await expect(page.locator('.offline-strip')).toBeHidden();
  await page.context().setOffline(false);
});

// Under 640px there is no rail and the capsule holds a dot (under 380px not even the word): offline is a visible row of
// the header, the word first, then what it means (Nielsen 1; not a ring alone, WCAG 1.4.1).
test('phone at 320 and 390: offline is a visible row «بلا اتصال · …» in the header', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough');
  for (const width of [320, 390]) {
    await openHome(page, width);
    await expect(page.locator('.topbar-offline')).toHaveCount(0);
    await page.context().setOffline(true);
    const row = page.locator('.topbar-phone .topbar-offline');
    await expect(row, `offline row at ${width}`).toBeVisible();
    await expect(row).toContainText('بلا اتصال');
    await expect(row).toContainText('تُحفظ التسجيلات على الجهاز');
    expect(await row.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(12);
    await expectNoHorizontalScroll(page);
    await shot(page, `phone-offline-${width}`);
    await page.context().setOffline(false);
    await expect(page.locator('.topbar-offline')).toHaveCount(0);
  }
});

// W18 L2 (H6, H1): at 1280x800, the most common laptop height, every item of the side panel is in the
// window with no scroll area to hunt in, and the current page is marked in view on the lower sections
// too, online and offline (the offline sentence used to push «العادات» out of the panel).
test('side panel at 1280x800: every link in the window with no inner scroll, online and offline, on the lower sections', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });

  const inWindow = async (where: string): Promise<void> => {
    const side = page.locator('.sidebar:not([data-rail])');
    await expect(side, `${where}: the full panel`).toBeVisible();
    const report = await page.evaluate(() => {
      const height = window.innerHeight;
      const items = [...document.querySelectorAll<HTMLElement>('.sidebar a.nav-item, .sidebar button.nav-item')];
      const misses = items
        .map((el) => ({ name: (el.textContent ?? '').trim(), box: el.getBoundingClientRect() }))
        .filter(({ box }) => box.top < -0.5 || box.bottom > height + 0.5)
        .map(({ name, box }) => `${name} (${Math.round(box.top)} to ${Math.round(box.bottom)} of ${height})`);
      const nav = document.querySelector<HTMLElement>('.sidebar-nav');
      const panel = document.querySelector<HTMLElement>('.sidebar');
      return {
        count: items.length,
        misses,
        navOverflow: nav ? nav.scrollHeight - nav.clientHeight : -1,
        panelOverflow: panel ? panel.scrollHeight - panel.clientHeight : -1,
      };
    });
    expect(report.count, `${where}: the ten sections and the settings`).toBeGreaterThanOrEqual(11);
    expect(report.misses, `${where}: links outside the window`).toEqual([]);
    expect(report.navOverflow, `${where}: the nav scrolls inside the panel`).toBeLessThanOrEqual(0);
    expect(report.panelOverflow, `${where}: the panel is cut`).toBeLessThanOrEqual(0);
  };

  for (const [path, name] of [
    ['/', 'الرئيسية'],
    ['/tasks', 'المهام'],
    ['/goals', 'الأهداف'],
    ['/review', 'المراجعة'],
  ] as const) {
    await page.goto(path);
    await expect(page.locator('main')).toBeVisible();
    // the sign-in refreshes the token in the background: leaving before it settles aborts the refresh, whose rotated
    // cookie is then lost to the next load (the next page opens signed out)
    await page.waitForLoadState('networkidle');
    await expect(page.locator('.sidebar .nav-item[aria-current="page"]'), `${path}: the current mark`).toHaveText(new RegExp(name));
    await inWindow(`${path} online`);
    await expect(page.locator('.sidebar .nav-item[aria-current="page"]')).toBeInViewport({ ratio: 1 });
  }

  await page.goto('/habits');
  await expect(page.locator('main')).toBeVisible();
  await page.context().setOffline(true);
  await expect(page.locator('.sidebar .connection-label')).toHaveText('بلا اتصال');
  await inWindow('/habits offline');
  // The top bar says it too, in words, with the sentence as its tip.
  await expect(page.getByRole('banner').locator('.tb-sync')).toContainText('بلا اتصال');
  await expect(page.locator('.sidebar .connection-note')).toBeAttached();
  await shot(page, 'sidebar-offline-1280x800');
  await page.context().setOffline(false);
  await expect(page.getByRole('banner').locator('.tb-sync')).toContainText('محفوظ');
});
