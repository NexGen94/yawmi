import type { Page } from '@playwright/test';

import { expectNoSeriousA11y } from './a11y';
import { expect, PROJECT_DATA, test } from './fixtures';
import { showHomeCard } from './home-cards';
import { expectNoHorizontalScroll, expectTargets44, shot } from './shots';

// D-106 (W9): the shell and the home page by size. The sizes are set with setViewportSize because the
// config has the 1280 and 390 projects only. The shots (home at 390, 768 and 1440 in both schemes, the
// shortcuts dialog, the quick log, the AI line) are read by the design review and the owner.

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

test('shortcuts dialog: shot at 1440 in both schemes', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough for the shot');
  for (const scheme of ['light', 'dark'] as const) {
    await openHome(page, 1440, scheme);
    await page.keyboard.press('Shift+Slash');
    const dialog = page.getByRole('dialog', { name: 'الاختصارات' });
    await expect(dialog).toBeVisible();
    await expectNoSeriousA11y(page);
    await shot(page, `shortcuts-dialog-1440-${scheme}`);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
});

test('quick log: the panel at 1440 and the sheet at 390, shots and Escape', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough for the shots');
  await openHome(page, 1440);
  const open = page.getByRole('button', { name: /تسجيل عادة/ });
  await open.focus();
  await page.keyboard.press('Enter');
  const panel = page.getByRole('region', { name: 'تسجيل عادة' });
  await expect(panel).toBeVisible();
  await expectNoSeriousA11y(page);
  await shot(page, 'quick-log-1440');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(open).toBeFocused();

  await openHome(page, 390);
  const plus = page.getByRole('button', { name: 'تسجيل سريع' });
  await plus.click();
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

test('the theme control stays in the phone header, whole inside the window at 320 and 390', async ({ paired: page }) => {
  for (const width of [320, 390]) {
    await openHome(page, width);
    const radios = page.getByRole('banner').getByRole('radiogroup', { name: 'المظهر' }).getByRole('radio');
    await expect(radios).toHaveCount(3);
    for (let i = 0; i < 3; i += 1) {
      const box = await radios.nth(i).boundingBox();
      expect(box?.x ?? -1, `radio ${i} at ${width}`).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? 0), `radio ${i} at ${width}`).toBeLessThanOrEqual(width);
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(43.5);
    }
    await expectNoHorizontalScroll(page);
  }
});

test('the header icons are outlines, not solid shapes (theme toggle and «سؤال»)', async ({ paired: page }) => {
  await openHome(page, 1440);
  for (const selector of ['.theme-icon', '.ask-icon']) {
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
  const bar = page.locator('.session-bar-bar');
  await expect(bar).toBeVisible();
  const barTop = (await bar.boundingBox())?.y ?? 0;

  // the end of the page ends above the bar: scroll its last element to the end and look where it lands
  const lastBottom = await page.evaluate(async () => {
    const flowing = [...document.querySelectorAll('main *')].filter(
      (el) => el.getBoundingClientRect().height > 0 && getComputedStyle(el).position !== 'fixed' && !el.closest('.session-bar-bar, .toast'),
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
      if (!el || el === document.body || el.closest('.session-bar-bar, .bottom-bar, header, .skip-link')) return null;
      const r = el.getBoundingClientRect();
      return r.bottom > limit ? `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} bottom=${Math.round(r.bottom)}` : null;
    }, barTop);
    expect(hidden, `Tab stop ${step} is under the session bar`).toBeNull();
  }
});

test('quick log at 1440 opens beside the side panel, not over its entries', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough');
  await openHome(page, 1440);
  await page.locator('body').click({ position: { x: 700, y: 20 } });
  await page.keyboard.press('n');
  const panel = page.getByRole('region', { name: 'تسجيل عادة' });
  await expect(panel).toBeVisible();
  const p = await panel.boundingBox();
  const side = await page.locator('.sidebar').boundingBox();
  expect(p && side, 'both boxes').toBeTruthy();
  if (p && side) {
    const overlap = Math.min(p.x + p.width, side.x + side.width) - Math.max(p.x, side.x);
    expect(overlap, 'the panel overlaps the side panel').toBeLessThanOrEqual(0);
  }
  await page.keyboard.press('Escape');
});

test('quick log at 390: the tick circle is at the inline start of each row, as on home', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough');
  await openHome(page, 390);
  await page.getByRole('button', { name: 'تسجيل سريع' }).click();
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

// The rail is the only navigation from 640 to 1199px: its labels are 12px and whole, and the connection state is a
// word under the dot, with the reassurance sentence in the header (not a hollow ring alone, WCAG 1.4.1).
test('rail at 768: labels of 12px and whole; offline is a word under the dot and a sentence in the header', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough');
  await openHome(page, 768);
  const rail = page.locator('.sidebar[data-rail]');
  await expect(rail).toBeVisible();
  const labels = rail.locator('.nav-link .nav-label');
  const count = await labels.count();
  expect(count, 'seven labelled entries in the rail').toBeGreaterThanOrEqual(7);
  for (let i = 0; i < count; i += 1) {
    const info = await labels.nth(i).evaluate((el) => {
      const link = el.closest('.nav-link') as HTMLElement;
      const r = link.getBoundingClientRect();
      return { size: parseFloat(getComputedStyle(el).fontSize), clipped: el.scrollWidth > el.clientWidth + 1, w: r.width, h: r.height, text: el.textContent };
    });
    expect(info.size, `label ${info.text}`).toBeGreaterThanOrEqual(12);
    expect(info.clipped, `label ${info.text} is clipped`).toBe(false);
    expect(info.w, `target ${info.text}`).toBeGreaterThanOrEqual(44);
    expect(info.h, `target ${info.text}`).toBeGreaterThanOrEqual(44);
  }
  await page.context().setOffline(true);
  const word = rail.locator('.connection-label');
  await expect(word).toBeVisible();
  await expect(word).toHaveText('بلا اتصال');
  expect(await word.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(12);
  const sentence = page.locator('.topbar-offline');
  await expect(sentence).toBeVisible();
  await expect(sentence).toContainText('تُحفظ التسجيلات على الجهاز');
  await expectNoHorizontalScroll(page);
  await shot(page, 'rail-offline-768');
  await page.context().setOffline(false);
  await expect(page.locator('.topbar-offline')).toHaveCount(0);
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
      const items = [...document.querySelectorAll<HTMLElement>('.sidebar a.nav-link, .sidebar button.nav-link, .sidebar .log-button')];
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
    expect(report.count, `${where}: the log button, ten sections, the shortcuts and the settings`).toBeGreaterThanOrEqual(14);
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
    await expect(page.locator('.sidebar .nav-link[aria-current="page"]'), `${path}: the current mark`).toHaveText(new RegExp(name));
    await inWindow(`${path} online`);
    await expect(page.locator('.sidebar .nav-link[aria-current="page"]')).toBeInViewport({ ratio: 1 });
  }

  await page.goto('/habits');
  await expect(page.locator('main')).toBeVisible();
  await page.context().setOffline(true);
  await expect(page.locator('.sidebar .connection-label')).toHaveText('بلا اتصال');
  await inWindow('/habits offline');
  // The sentence that says what offline means moves to the header, as beside the rail.
  await expect(page.locator('.topbar-offline')).toBeVisible();
  await expect(page.locator('.sidebar .connection-note')).toBeAttached();
  await shot(page, 'sidebar-offline-1280x800');
  await page.context().setOffline(false);
  await expect(page.locator('.topbar-offline')).toHaveCount(0);
});
