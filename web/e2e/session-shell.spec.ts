import type { Page } from '@playwright/test';

import { type Api, expect, riyadhToday, SYNC_TIMEOUT, test } from './fixtures';
import { settleAnimations } from './a11y';
import { shot } from './shots';

// V3-02 (D-171 #13): a breath, a meditation and a focus session live in the shell. Leaving their page puts them aside on
// the session bar instead of ending them. Every test moves between pages by clicking links, never by a new load: a
// load starts the app again and a breath or a meditation (held in memory by design) would be lost with it.

interface Session {
  pattern: string;
  duration_seconds: number | null;
  completed: boolean;
  feeling: string | null;
}

async function sessionsOf(api: Api, kind: 'breath' | 'meditation'): Promise<Session[]> {
  const today = riyadhToday();
  const { items } = await api.get<{ items: Session[] }>(`/v1/breath/sessions?from=${today}&to=${today}&kind=${kind}`);
  return items;
}

/** A fake clock, so the minutes and the five-second send are run by `fastForward`. */
async function open(page: Page, path: string, heading: string): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.install();
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);
  await page.waitForLoadState('networkidle');
}

const bar = (page: Page) => page.getByRole('region', { name: 'جلسة جارية' });
const side = (page: Page, name: string) => page.locator('.sidebar').getByRole('link', { name, exact: true });

test.describe('the session bar over the pages', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'one project is enough: the side panel is the way between the pages');
  });

  test('a breath put aside by a link keeps running; its time ends it while away, once, and the server has it', async ({ paired: page, api }) => {
    const before = (await sessionsOf(api, 'breath')).length;
    await open(page, '/breath', 'التنفّس');
    await page.getByRole('slider', { name: 'المدة' }).fill('1');
    await page.getByRole('button', { name: 'بدء', exact: true }).click();
    await expect(page.getByRole('img', { name: /فقاعة التنفّس/ })).toBeVisible();
    await expect(bar(page)).toHaveCount(0);

    await side(page, 'المهام').click();
    await expect(page.getByRole('heading', { level: 1, name: 'المهام' })).toBeVisible();
    await expect(bar(page)).toBeVisible();
    await expect(bar(page).locator('.sess-title')).toHaveText('التنفّس');
    await expect(bar(page).locator('.sess-left')).toContainText('متبقٍ');
    await shot(page, 'session-bar-breath-1440');

    // the bar leads back to the same run, not to a new start
    await bar(page).getByRole('link', { name: 'العودة إلى الجلسة' }).click();
    await expect(page.getByRole('img', { name: /فقاعة التنفّس/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'بدء', exact: true })).toHaveCount(0);
    await expect(bar(page)).toHaveCount(0);

    // away again, and the minute runs out there
    await side(page, 'المهام').click();
    await expect(bar(page)).toBeVisible();
    await page.clock.fastForward(61_000);
    await expect(bar(page)).toHaveCount(0);
    await page.clock.fastForward(6_000); // the five-second send
    await expect
      .poll(async () => (await sessionsOf(api, 'breath')).length, { timeout: SYNC_TIMEOUT })
      .toBe(before + 1);
    const saved = (await sessionsOf(api, 'breath')).at(-1);
    expect(saved).toMatchObject({ duration_seconds: 60, completed: true, feeling: null });
  });

  test('pause from the bar stops the clock; «استئناف» on the page of the session carries it on', async ({ paired: page }) => {
    await open(page, '/breath', 'التنفّس');
    await page.getByRole('slider', { name: 'المدة' }).fill('5');
    await page.getByRole('button', { name: 'بدء', exact: true }).click();
    await expect(page.getByRole('img', { name: /فقاعة التنفّس/ })).toBeVisible();
    await side(page, 'المهام').click();
    await expect(bar(page)).toBeVisible();

    await bar(page).getByRole('button', { name: 'إيقاف الجلسة مؤقتاً' }).click();
    await expect(bar(page).locator('.sess-left')).toHaveText('متوقفة مؤقتاً');
    await page.clock.fastForward(120_000);
    await expect(bar(page).locator('.sess-left')).toHaveText('متوقفة مؤقتاً');

    await bar(page).getByRole('link', { name: 'العودة إلى الجلسة' }).click();
    await expect(page.getByText('الجلسة متوقفة مؤقتاً')).toBeVisible();
    await page.getByRole('button', { name: 'استئناف', exact: true }).click();
    await expect(page.getByText('الجلسة متوقفة مؤقتاً')).toHaveCount(0);
    // five minutes planned, two stood still and a little ran before: more than four minutes are left
    await expect(page.locator('.breath-left')).toContainText(/المتبقي [4-5]:/);
    // a few seconds more, so that ending it is a session (under one second nothing is recorded)
    await page.clock.fastForward(5_000);
    await page.getByRole('button', { name: 'إنهاء' }).click();
    await page.getByRole('button', { name: 'تجاوز' }).click();
  });

  test('a meditation put aside in its minutes returns to /meditate/session, and the bar goes when it ends there', async ({ paired: page, api }) => {
    const before = (await sessionsOf(api, 'meditation')).length;
    await open(page, '/meditate', 'التأمل');
    await page.getByRole('radio', { name: '5', exact: true }).click();
    await page.getByRole('button', { name: 'بدء التأمل' }).click();
    await expect(page.getByText(/تبدأ الجلسة بعد/)).toBeVisible();
    await page.clock.fastForward(10_000);
    await expect(page.getByRole('timer')).toBeVisible();

    await side(page, 'المهام').click();
    await expect(bar(page)).toBeVisible();
    await expect(bar(page).locator('.sess-title')).toHaveText('التأمل');
    await expect(bar(page).getByRole('link', { name: 'العودة إلى الجلسة' })).toHaveAttribute('href', '/meditate/session');
    await bar(page).getByRole('link', { name: 'العودة إلى الجلسة' }).click();
    await expect(page).toHaveURL(/\/meditate\/session$/);
    await expect(page.getByRole('timer')).toBeVisible();
    await expect(bar(page)).toHaveCount(0);
    await page.clock.fastForward(30_000);
    await page.getByRole('button', { name: 'إنهاء' }).click();
    await page.getByRole('button', { name: 'تجاوز السؤال' }).click();
    await page.clock.fastForward(6_000);
    await expect
      .poll(async () => (await sessionsOf(api, 'meditation')).length, { timeout: SYNC_TIMEOUT })
      .toBe(before + 1);
  });

  test('«تنفّس أولاً»: the breath, then the focus session begins by itself and the bar follows it', async ({ paired: page }) => {
    await open(page, '/focus', 'التركيز');
    await page.getByRole('link', { name: 'تنفّس أولاً' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'التنفّس' })).toBeVisible();
    await expect(page.getByText(/بعد هذه الجلسة يبدأ التركيز/)).toBeVisible();
    await page.getByRole('slider', { name: 'المدة' }).fill('1');
    await page.getByRole('button', { name: 'بدء', exact: true }).click();
    await expect(page.getByRole('img', { name: /فقاعة التنفّس/ })).toBeVisible();

    // away from the page while the minute runs out: the focus starts and the bar changes kind
    await side(page, 'المهام').click();
    await expect(bar(page)).toBeVisible();
    await page.clock.fastForward(61_000);
    await expect(bar(page).locator('.sess-title')).toHaveText('التركيز');
    await expect(bar(page).getByRole('link', { name: 'العودة إلى الجلسة' })).toHaveAttribute('href', '/focus/session');
    await bar(page).getByRole('link', { name: 'العودة إلى الجلسة' }).click();
    await expect(page).toHaveURL(/\/focus\/session$/);
    await expect(page.getByRole('timer')).toBeVisible();
    await expect(bar(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'إنهاء' }).click();
  });

  test('«تنفّس أولاً»: the breath ends on its page and the question is left by a link: the focus is on the bar, the breath is recorded once', async ({ paired: page, api }) => {
    const before = (await sessionsOf(api, 'breath')).length;
    await open(page, '/focus', 'التركيز');
    await page.getByRole('link', { name: 'تنفّس أولاً' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'التنفّس' })).toBeVisible();
    await page.getByRole('slider', { name: 'المدة' }).fill('1');
    await page.getByRole('button', { name: 'بدء', exact: true }).click();
    await expect(page.getByRole('img', { name: /فقاعة التنفّس/ })).toBeVisible();
    await page.clock.fastForward(61_000);
    const question = page.getByRole('group', { name: 'الشعور بعد الجلسة' });
    await expect(question).toBeVisible();

    // the question is not answered: the person follows a link of the side panel
    await side(page, 'المهام').click();
    await expect(page.getByRole('heading', { level: 1, name: 'المهام' })).toBeVisible();
    await expect(bar(page)).toBeVisible();
    await expect(bar(page).locator('.sess-title')).toHaveText('التركيز');
    await page.clock.fastForward(6_000);
    await expect.poll(async () => (await sessionsOf(api, 'breath')).length, { timeout: SYNC_TIMEOUT }).toBe(before + 1);
    await bar(page).getByRole('link', { name: 'العودة إلى الجلسة' }).click();
    await expect(page.getByRole('timer')).toBeVisible();
    await page.getByRole('button', { name: 'إنهاء' }).click();
  });

  test('two tabs of one person: a focus session started in one is on the bar of the other at once, blocks a start there, and the tabs do not write the marker back and forth', async ({ paired: page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const other = await page.context().newPage();
    await other.setViewportSize({ width: 1440, height: 900 });
    // the writes of the marker by the second tab: it only listens, so it writes none
    await other.addInitScript(() => {
      const w = window as unknown as { __runWrites: number };
      w.__runWrites = 0;
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key: string, value: string): void {
        if (key === 'yawmi.run') w.__runWrites += 1;
        set.call(this, key, value);
      };
    });
    await other.goto('/tasks');
    await expect(other.getByRole('heading', { level: 1, name: 'المهام' })).toBeVisible();
    await other.waitForLoadState('networkidle');

    await page.goto('/focus');
    await expect(page.getByRole('heading', { level: 1, name: 'التركيز' })).toBeVisible();
    await page.getByRole('button', { name: 'بدء' }).click();
    await expect(page.getByRole('timer')).toBeVisible();

    // heard at once (the poll is 30 s away), without a reload
    await expect(bar(other)).toBeVisible({ timeout: 5000 });
    await expect(bar(other).locator('.sess-title')).toHaveText('التركيز');
    await other.waitForTimeout(3000);
    expect(await other.evaluate(() => (window as unknown as { __runWrites: number }).__runWrites), 'the second tab writes no marker').toBe(0);

    // and a start there is refused: «بدء» of the breath page is off
    await other.locator('.sidebar').getByRole('link', { name: 'الجلسات', exact: true }).click();
    await other.getByRole('link', { name: 'التنفّس', exact: true }).first().click();
    await expect(other.getByRole('heading', { level: 1, name: 'التنفّس' })).toBeVisible();
    await expect(other.getByRole('button', { name: 'بدء', exact: true })).toBeDisabled();
    await other.close();
  });

  test('a breath put aside keeps its phase on the bar, while the page of the breath is not open', async ({ paired: page }) => {
    await open(page, '/breath', 'التنفّس');
    await page.getByRole('slider', { name: 'المدة' }).fill('5');
    await page.getByRole('button', { name: 'بدء', exact: true }).click();
    await expect(page.getByRole('img', { name: /فقاعة التنفّس/ })).toBeVisible();
    await side(page, 'المهام').click();
    await expect(bar(page)).toBeVisible();
    await expect(bar(page).locator('.sess-phase-word')).toHaveText(/شهيق|زفير/);
    const first = await bar(page).locator('.sess-phase-word').textContent();
    // a second at a time, until the phase changes (a breath of ten seconds turns within them)
    await expect
      .poll(async () => {
        await page.clock.fastForward(1_000);
        return bar(page).locator('.sess-phase-word').textContent();
      })
      .not.toBe(first);
    await bar(page).getByRole('link', { name: 'العودة إلى الجلسة' }).click();
    await page.clock.fastForward(5_000);
    await page.getByRole('button', { name: 'إنهاء' }).click();
    await page.getByRole('button', { name: 'تجاوز' }).click();
  });

  // V3-13: a notice of the page stands clear of the running session's bar at every width: on a phone the bar sits
  // above the floating tabs, on a desk at the bottom of the window, and the notice is raised above it in both.
  for (const width of [390, 768, 1440, 1920]) {
    test(`at ${width} a notice while a session runs stands clear of the session bar`, async ({ paired: page }) => {
      await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
      await page.goto('/focus');
      await expect(page.getByRole('heading', { level: 1, name: 'التركيز' })).toBeVisible();
      await page.getByRole('button', { name: 'بدء', exact: true }).click();
      await expect(page.getByRole('timer')).toBeVisible();
      // away by the app's own navigation (a load would end the page's run); the same at every width, with or without
      // the side panel
      await page.evaluate(() => {
        history.pushState(null, '', '/tasks');
        dispatchEvent(new PopStateEvent('popstate'));
      });
      await expect(page.getByRole('heading', { level: 1, name: 'المهام' })).toBeVisible();
      await expect(bar(page)).toBeVisible();
      const title = `مهمة فوق الجلسة ${width} ${Date.now().toString(36)}`;
      await page.getByRole('textbox', { name: 'إضافة سريعة' }).fill(title);
      await page.getByRole('button', { name: 'إضافة', exact: true }).click();
      await page.getByRole('button', { name: `إنجاز: ${title}`, exact: true }).click();
      const notice = page.locator('.toast-dock .toast');
      await expect(notice).toContainText(title);
      await settleAnimations(page);
      const [toast, sess] = await Promise.all([notice.boundingBox(), bar(page).boundingBox()]);
      expect(toast, 'the notice is drawn').not.toBeNull();
      expect(sess, 'the session bar is drawn').not.toBeNull();
      if (toast && sess) {
        const apart = toast.y + toast.height <= sess.y || sess.y + sess.height <= toast.y || toast.x + toast.width <= sess.x || sess.x + sess.width <= toast.x;
        expect(apart, `the notice (${JSON.stringify(toast)}) covers the session bar (${JSON.stringify(sess)})`).toBe(true);
        expect(toast.y, 'the notice is inside the window').toBeGreaterThanOrEqual(0);
      }
      await bar(page).getByRole('link', { name: 'العودة إلى الجلسة' }).click();
      await expect(page.getByRole('timer')).toBeVisible();
      await page.getByRole('button', { name: 'إنهاء' }).click();
    });
  }
});

/** A focus session put aside on /tasks, then a task ticked there, so the page has its notice too. */
async function sessionAndNotice(page: Page, label: string, title = `مهمة فوق الجلسة ${label} ${Date.now().toString(36)}`): Promise<string> {
  await page.goto('/focus');
  await expect(page.getByRole('heading', { level: 1, name: 'التركيز' })).toBeVisible();
  await page.getByRole('button', { name: 'بدء', exact: true }).click();
  await expect(page.getByRole('timer')).toBeVisible();
  await page.evaluate(() => {
    history.pushState(null, '', '/tasks');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.getByRole('heading', { level: 1, name: 'المهام' })).toBeVisible();
  await expect(bar(page)).toBeVisible();
  await page.getByRole('textbox', { name: 'إضافة سريعة' }).fill(title);
  await page.getByRole('button', { name: 'إضافة', exact: true }).click();
  await page.getByRole('button', { name: `إنجاز: ${title}`, exact: true }).click();
  await expect(page.locator('.toast-dock .toast')).toContainText(title.slice(0, 40));
  return title;
}

/** Each item of the open «+» menu is the thing drawn at its centre and its four inner corners (not only visible). */
async function menuItemsHit(page: Page): Promise<{ name: string; hit: boolean }[]> {
  return page.getByRole('menu', { name: 'جديد' }).evaluate((menu) =>
    [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((el) => {
      const r = el.getBoundingClientRect();
      const points: [number, number][] = [[0.5, 0.5], [0.1, 0.2], [0.9, 0.2], [0.1, 0.8], [0.9, 0.8]];
      const hit = points.every(([fx, fy]) => {
        const at = document.elementFromPoint(r.x + r.width * fx, r.y + r.height * fy);
        return at !== null && (at === el || el.contains(at));
      });
      return { name: el.textContent?.trim() ?? '', hit };
    }),
  );
}

const apart = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }): boolean =>
  a.y + a.height <= b.y || b.y + b.height <= a.y || a.x + a.width <= b.x || b.x + b.width <= a.x;

// V3-13 (review of PR 220): a session running, a notice, and the «+» menu open together at 390: every item of the menu
// can be pressed (the session bar stood over «تسجيل عادة»), and none of the three covers another.
test('at 390 the «+» menu opened with a session and a notice: each item can be pressed, nothing covers another', async ({ paired: page }) => {
  test.skip(test.info().project.name !== 'desktop', 'sizes are set in the test; one project runs it');
  await page.setViewportSize({ width: 390, height: 844 });
  await sessionAndNotice(page, '390');
  await page.locator('.bar-plus').click();
  const menu = page.getByRole('menu', { name: 'جديد' });
  await expect(menu).toBeVisible();
  await settleAnimations(page);
  const items = await menuItemsHit(page);
  expect(items, 'the three items: a task, an appointment, logging a habit').toHaveLength(3);
  for (const item of items) expect(item.hit, `«${item.name}» is drawn on top where it is pressed`).toBe(true);
  const [m, s, t] = await Promise.all([menu.boundingBox(), bar(page).boundingBox(), page.locator('.toast-dock .toast').boundingBox()]);
  if (!m || !s || !t) throw new Error('the menu, the session bar or the notice is not drawn');
  expect(apart(m, s), `the menu (${JSON.stringify(m)}) meets the session bar (${JSON.stringify(s)})`).toBe(true);
  expect(apart(m, t), `the menu (${JSON.stringify(m)}) meets the notice (${JSON.stringify(t)})`).toBe(true);
  expect(apart(t, s), 'the notice meets the session bar').toBe(true);
  expect(t.y, 'the notice is inside the window').toBeGreaterThanOrEqual(0);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
});

/** A task ticked on /tasks with no session, so the page has its notice. */
async function noticeOnly(page: Page, title = `مهمة في نافذة قصيرة ${Date.now().toString(36)}`): Promise<string> {
  await page.goto('/tasks');
  await expect(page.getByRole('heading', { level: 1, name: 'المهام' })).toBeVisible();
  await page.getByRole('textbox', { name: 'إضافة سريعة' }).fill(title);
  await page.getByRole('button', { name: 'إضافة', exact: true }).click();
  await page.getByRole('button', { name: `إنجاز: ${title}`, exact: true }).click();
  await expect(page.locator('.toast-dock .toast')).toContainText(title.slice(0, 40));
  return title;
}

// V3-13 (review of PR 220): at 390×390 the notice stood above a tall menu and went 31.5px out of the window, over the
// page's filters. The menu keeps between the top bar and the session bar (or its own button), scrolling inside its box;
// each item, brought into view, can be pressed; the notice either yields while the menu is open or stands whole and
// apart; it is back when the menu closes.
for (const withSession of [true, false]) {
  test(`at 390×390 ${withSession ? 'with' : 'without'} a session the «+» menu fits the window, and the notice yields or stands whole`, async ({
    paired: page,
  }) => {
    test.skip(test.info().project.name !== 'desktop', 'sizes are set in the test; one project runs it');
    await page.setViewportSize({ width: 390, height: 390 });
    if (withSession) await sessionAndNotice(page, '390x390');
    else await noticeOnly(page);
    await page.locator('.bar-plus').click();
    const menu = page.getByRole('menu', { name: 'جديد' });
    await expect(menu).toBeVisible();
    await settleAnimations(page);
    const [m, top, below] = await Promise.all([
      menu.boundingBox(),
      page.locator('.topbar').boundingBox(),
      withSession ? bar(page).boundingBox() : page.locator('.bar-plus').boundingBox(),
    ]);
    if (!m || !top || !below) throw new Error('the menu, the top bar or what is under the menu is not drawn');
    expect(m.y, 'the menu keeps below the top bar').toBeGreaterThanOrEqual(top.y + top.height);
    expect(m.y + m.height, `the menu keeps above ${withSession ? 'the session bar' : 'its button'}`).toBeLessThanOrEqual(below.y);
    const items = menu.getByRole('menuitem');
    await expect(items).toHaveCount(3);
    for (let i = 0; i < 3; i += 1) {
      const item = items.nth(i);
      await item.scrollIntoViewIfNeeded();
      const hit = await item.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const points: [number, number][] = [[0.5, 0.5], [0.1, 0.2], [0.9, 0.2], [0.1, 0.8], [0.9, 0.8]];
        return points.every(([fx, fy]) => {
          const at = document.elementFromPoint(r.x + r.width * fx, r.y + r.height * fy);
          return at !== null && (at === el || el.contains(at));
        });
      });
      expect(hit, `«${(await item.textContent())?.trim()}» is drawn on top where it is pressed`).toBe(true);
    }
    const notice = page.locator('.toast-dock .toast');
    if (await notice.isVisible()) {
      const t = await notice.boundingBox();
      if (!t) throw new Error('the notice is not drawn');
      expect(t.y, 'the notice is whole, below the top bar').toBeGreaterThanOrEqual(top.y + top.height);
      expect(apart(t, m), 'the notice meets the menu').toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(notice, 'the notice is back when the menu closes').toBeVisible();
  });
}
