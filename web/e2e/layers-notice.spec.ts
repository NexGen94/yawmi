import type { Locator, Page } from '@playwright/test';

import { settleAnimations } from './a11y';
import { expect, SYNC_TIMEOUT, test, type Api } from './fixtures';

// The toast dock against the real layers (V3-03 review). Three things a unit test cannot see: the notice
// «تراجع» is reachable by mouse and by keyboard while a dialog or a sheet is open, it never covers the buttons of
// the dialog's footer (at 390 and at 1440), and a dialog opened from a drawer covers the whole window.
// The sizes are set in the test, so one project runs them.

const SIZES = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
] as const;

interface StoredTask {
  id: string;
  title: string;
  done_at: string | null;
}

async function stored(api: Api, title: string): Promise<StoredTask | undefined> {
  const { items } = await api.get<{ items: StoredTask[] }>('/v1/tasks?status=all');
  return items.find((t) => t.title === title);
}

const box = async (locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> => {
  const found = await locator.boundingBox();
  if (!found) throw new Error('no box: the element is not drawn');
  return found;
};

const overlaps = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** A task ticked on the tasks page, so the page says «أُنجزت: …» with «تراجع», and the tick has reached the server. */
async function tickedWithNotice(page: Page, api: Api, name: string): Promise<string> {
  const title = `مهمة الإشعار ${name} ${Date.now().toString(36)}`;
  await page.goto('/tasks');
  await expect(page.getByRole('heading', { level: 1, name: 'المهام' })).toBeVisible();
  await page.getByRole('textbox', { name: 'إضافة سريعة' }).fill(title);
  await page.getByRole('button', { name: 'إضافة', exact: true }).click();
  await page.getByRole('button', { name: `إنجاز: ${title}`, exact: true }).click();
  await expect(page.locator('.toast-message')).toContainText(title);
  await expect(page.getByRole('button', { name: 'تراجع' })).toBeVisible();
  // the task is stored AND it has a completion time: a task not stored yet reads as undefined, which is not null either
  await expect.poll(async () => typeof (await stored(api, title))?.done_at, { timeout: SYNC_TIMEOUT }).toBe('string');
  return title;
}

for (const size of SIZES) {
  test.describe(`at ${size.width}`, () => {
    test.beforeEach(async ({ page }) => {
      test.skip(test.info().project.name !== 'desktop', 'sizes are set in the test; one project runs it');
      await page.setViewportSize(size);
    });

    test('«تراجع» is clicked while the new-task dialog is open, and the page behind stays out of reach', async ({ paired: page, api }) => {
      const title = await tickedWithNotice(page, api, 'click');
      await page.getByRole('button', { name: 'مهمة جديدة' }).click();
      const dialog = page.getByRole('dialog', { name: 'مهمة جديدة' });
      await expect(dialog).toBeVisible();
      const undo = page.getByRole('button', { name: 'تراجع' });
      await expect(undo).toBeVisible();
      // the page behind is inert: its controls are not reachable, the notice is
      expect(await page.locator('main').evaluate((main) => main.closest('[inert]') !== null || main.querySelector('[inert]') !== null)).toBe(true);
      expect(await undo.evaluate((el) => el.closest('[inert]') === null)).toBe(true);
      // the notice is drawn inside the dialog, in its focus trap and its reading order
      expect(await undo.evaluate((el) => el.closest('dialog') !== null)).toBe(true);
      // a real click, no force: Playwright waits for the button to be visible, stable and to receive the event
      await undo.click();
      await expect.poll(async () => (await stored(api, title))?.done_at, { timeout: SYNC_TIMEOUT }).toBeNull();
      await expect(page.getByRole('dialog', { name: 'مهمة جديدة' })).toBeVisible();
      // the notice is gone with the undo, and the focus did not fall to the page: it is inside the dialog
      await expect(page.locator('.toast')).toHaveCount(0);
      expect(await page.evaluate(() => document.activeElement?.closest('dialog') !== null)).toBe(true);
    });

    test('«تراجع» is reached with Tab and pressed with Enter while the dialog is open; Tab never leaves the dialog', async ({ paired: page, api }) => {
      const title = await tickedWithNotice(page, api, 'keys');
      await page.getByRole('button', { name: 'مهمة جديدة' }).click();
      const dialog = page.getByRole('dialog', { name: 'مهمة جديدة' });
      await expect(dialog).toBeVisible();
      let reached = false;
      for (let i = 0; i < 40 && !reached; i += 1) {
        await page.keyboard.press('Tab');
        const where = await page.evaluate(() => {
          const el = document.activeElement;
          return { inDialog: !!el?.closest('dialog'), inNotice: !!el?.closest('.layer-notice'), name: el?.textContent?.trim() ?? '' };
        });
        expect(where.inDialog || where.inNotice, `the focus left the dialog and the notice (on «${where.name}»)`).toBe(true);
        reached = where.inNotice && where.name === 'تراجع';
      }
      expect(reached, 'Tab reaches «تراجع»').toBe(true);
      await page.keyboard.press('Enter');
      await expect.poll(async () => (await stored(api, title))?.done_at, { timeout: SYNC_TIMEOUT }).toBeNull();
    });

    test('the notice stands clear of the dialog footer: no button of the footer is covered, and the notice is inside the window', async ({ paired: page, api }) => {
      await tickedWithNotice(page, api, 'geometry');
      await page.getByRole('button', { name: 'مهمة جديدة' }).click();
      const dialog = page.getByRole('dialog', { name: 'مهمة جديدة' });
      await expect(dialog).toBeVisible();
      // the entrance has ended: the footer sits where it will stay
      await settleAnimations(page);
      const toast = page.locator('.toast');
      await expect(toast).toBeVisible();
      const notice = await box(toast);
      const footer = await box(dialog.locator('.layer-actions'));
      expect(notice.y + notice.height, 'the notice ends above the footer').toBeLessThanOrEqual(footer.y + 1);
      for (const button of await dialog.locator('.layer-actions button').all()) {
        expect(overlaps(notice, await box(button)), 'the notice covers a footer button').toBe(false);
      }
      expect(await toast.evaluate((el) => el.closest('dialog') !== null), 'the notice is inside the dialog').toBe(true);
      expect(notice.x).toBeGreaterThanOrEqual(0);
      expect(notice.x + notice.width).toBeLessThanOrEqual(size.width);
      expect(notice.y).toBeGreaterThanOrEqual(0);
      // and the footer is not taller because of the notice: it keeps its least height (44px buttons and 12px between)
      expect(footer.height).toBeGreaterThanOrEqual(69 - 1);
    });
  });
}

for (const size of SIZES) {
  test(`a dialog opened from a drawer covers the whole window at ${size.width}`, async ({ paired: page, api }) => {
    test.skip(test.info().project.name !== 'desktop', 'sizes are set in the test; one project runs it');
    await page.setViewportSize(size);
    await api.send('DELETE', '/v1/ai/consent');
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible();
    // no shortcut opens it (D-171): the «سؤال» button of the header does
    await page.getByRole('banner').getByRole('button', { name: 'سؤال' }).click();
    const drawer = page.getByRole('dialog', { name: 'مساعد يومي' });
    await expect(drawer).toBeVisible();
    await drawer.getByLabel('السؤال').fill('ما حالة أهدافي؟');
    await drawer.getByRole('button', { name: 'إرسال', exact: true }).click();
    const consent = page.getByRole('dialog', { name: /Anthropic/ });
    await expect(consent).toBeVisible();
    await settleAnimations(page);
    // The layer of the nested dialog is as big as the layer of the drawer, which is the window (a layer is fixed at inset 0;
    // the root keeps its scrollbar gutter, so «the window» is the layout viewport): it is not drawn, or clipped, inside
    // the drawer. Backdrop-filter on the drawer used to make the drawer the containing block of the dialog's layer.
    const layerBox = await consent.evaluate((el) => {
      const rectOf = (layer: Element | null | undefined) => {
        const rect = layer?.getBoundingClientRect();
        return rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null;
      };
      return { inner: rectOf(el.closest('.layer')), outer: rectOf(document.querySelector('.layer')), window: { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight } };
    });
    expect(layerBox.inner, 'the dialog has a layer').not.toBeNull();
    expect(layerBox.inner).toEqual(layerBox.outer);
    expect(Math.round(layerBox.inner?.x ?? -1)).toBe(0);
    expect(Math.round(layerBox.inner?.y ?? -1)).toBe(0);
    expect(Math.round(layerBox.inner?.width ?? 0)).toBeGreaterThan(size.width - 20);
    expect(Math.round(layerBox.inner?.height ?? 0)).toBe(layerBox.window.height);
    // and the dialog itself is wider than the drawer could hold, and whole inside the window
    const dialogBox = await box(consent);
    const drawerBox = await box(drawer);
    expect(dialogBox.x).toBeGreaterThanOrEqual(0);
    expect(dialogBox.x + dialogBox.width).toBeLessThanOrEqual((layerBox.inner?.width ?? 0) + 1);
    if (size.width >= 640) {
      expect(dialogBox.width, 'wider than the 440px drawer').toBeGreaterThan(drawerBox.width);
      expect(Math.abs(dialogBox.x + dialogBox.width / 2 - (layerBox.inner?.width ?? 0) / 2), 'centred in the window').toBeLessThanOrEqual(2);
    }
    await page.keyboard.press('Escape');
    await expect(consent).toBeHidden();
    await expect(drawer).toBeVisible();
    await page.keyboard.press('Escape');
    await api.send('DELETE', '/v1/ai/consent');
  });
}

// ---- round 2 of the review: the entrance of a drawer, the body of a dialog that shrinks, and Tab over a notice ----

test('a dialog opened while the drawer is still entering covers the whole window', async ({ paired: page, api }) => {
  test.skip(test.info().project.name !== 'desktop', 'sizes are set in the test; one project runs it');
  await page.setViewportSize({ width: 1440, height: 900 });
  await api.send('DELETE', '/v1/ai/consent');
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible();
  // the entrance is made long, so the dialog opens in the middle of it
  await page.addStyleTag({ content: '.drawer, .dialog { animation-duration: 20s !important; animation-delay: 0s !important; }' });
  // no shortcut opens it (D-171): the «سؤال» button of the header does
  await page.getByRole('banner').getByRole('button', { name: 'سؤال' }).click();
  const drawer = page.getByRole('dialog', { name: 'مساعد يومي' });
  await expect(drawer).toBeVisible();
  await drawer.getByLabel('السؤال').fill('ما حالة أهدافي؟');
  // the button moves with the entrance, so Playwright would wait for it to rest: the click event is sent from the page
  await drawer.getByRole('button', { name: 'إرسال', exact: true }).evaluate((button) => (button as HTMLElement).click());
  const consent = page.getByRole('dialog', { name: /Anthropic/ });
  await expect(consent).toBeVisible();
  const state = await page.evaluate(() => {
    const drawerEl = document.querySelector('.drawer');
    const running = document.getAnimations().filter((a) => a.playState === 'running' && drawerEl !== null && (a.effect as KeyframeEffect | null)?.target === drawerEl).length;
    const rectOf = (el: Element | null) => {
      const r = el?.getBoundingClientRect();
      return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
    };
    // the layer of the dialog (inside the drawer) against the layer of the drawer itself, which is the window
    const inner = document.querySelector('.drawer .layer, .layer .layer');
    const outer = document.querySelector('.layer');
    return { running, rect: rectOf(inner), outer: rectOf(outer) };
  });
  expect(state.running, 'the drawer is still entering').toBeGreaterThan(0);
  expect(state.rect, 'the dialog has a layer').not.toBeNull();
  expect(state.outer, 'the drawer has a layer').not.toBeNull();
  expect(state.rect).toEqual(state.outer);
  expect(Math.round(state.rect?.x ?? -1)).toBe(0);
  expect(Math.round(state.rect?.y ?? -1)).toBe(0);
  expect(Math.round(state.rect?.width ?? 0)).toBeGreaterThan(1440 - 20);
  expect(Math.round(state.rect?.height ?? 0)).toBeGreaterThanOrEqual(900 - 20);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await api.send('DELETE', '/v1/ai/consent');
});

test('Tab over a notice at 390 by 400: every control it reaches is whole in the window and clear of the notice', async ({ paired: page, api }) => {
  test.skip(test.info().project.name !== 'desktop', 'sizes are set in the test; one project runs it');
  await page.setViewportSize({ width: 390, height: 844 });
  await tickedWithNotice(page, api, 'tab');
  await page.getByRole('button', { name: 'مهمة جديدة' }).click();
  const dialog = page.getByRole('dialog', { name: 'مهمة جديدة' });
  await expect(dialog).toBeVisible();
  await page.setViewportSize({ width: 390, height: 400 });
  await settleAnimations(page);
  const toast = page.locator('.toast');
  await expect(toast).toBeVisible();
  for (let i = 0; i < 24; i += 1) {
    await page.keyboard.press('Tab');
    const seen = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return null;
      const rectOf = (node: Element | null) => {
        const r = node?.getBoundingClientRect();
        return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
      };
      return {
        name: `${el.tagName.toLowerCase()} ${el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 20) ?? ''}`.trim(),
        inNotice: el.closest('.toast') !== null,
        rect: rectOf(el) as { x: number; y: number; width: number; height: number },
        body: rectOf(el.closest('.layer-body')),
        toast: rectOf(document.querySelector('.toast')),
        height: document.documentElement.clientHeight,
      };
    });
    expect(seen, 'something has the focus').not.toBeNull();
    if (!seen || seen.inNotice) continue;
    if (seen.body) {
      // a control of the body: the body (which scrolls) ends where the notice begins, and the part of the control that
      // the body shows is not empty: focus scrolled it into view and the notice is not over it
      const top = Math.max(seen.rect.y, seen.body.y);
      const bottom = Math.min(seen.rect.y + seen.rect.height, seen.body.y + seen.body.height);
      expect(bottom - top, `«${seen.name}» is shown by the body`).toBeGreaterThan(8);
      if (seen.toast) expect(seen.body.y + seen.body.height, `the body of the dialog ends above the notice (on «${seen.name}»)`).toBeLessThanOrEqual(seen.toast.y + 1);
    } else {
      expect(seen.rect.y, `«${seen.name}» is whole inside the window (top)`).toBeGreaterThanOrEqual(-1);
      expect(seen.rect.y + seen.rect.height, `«${seen.name}» is whole inside the window (bottom)`).toBeLessThanOrEqual(seen.height + 1);
      if (seen.toast) expect(overlaps(seen.rect, seen.toast), `«${seen.name}» is under the notice`).toBe(false);
    }
  }
});

test('the notice stays clear of the footer after the body of the dialog shrinks', async ({ paired: page, api }) => {
  test.skip(test.info().project.name !== 'desktop', 'sizes are set in the test; one project runs it');
  await page.setViewportSize({ width: 1440, height: 900 });
  await tickedWithNotice(page, api, 'shrink');
  await page.getByRole('button', { name: 'مهمة جديدة' }).click();
  const dialog = page.getByRole('dialog', { name: 'مهمة جديدة' });
  await expect(dialog).toBeVisible();
  await settleAnimations(page);
  for (const height of [900, 560, 420]) {
    await page.setViewportSize({ width: 1440, height });
    await settleAnimations(page);
    const notice = await box(page.locator('.toast'));
    const footer = await box(dialog.locator('.layer-actions'));
    expect(notice.y + notice.height, `at ${height}px the notice ends above the footer`).toBeLessThanOrEqual(footer.y + 1);
    for (const button of await dialog.locator('.layer-actions button').all()) {
      expect(overlaps(notice, await box(button)), `at ${height}px the notice covers a footer button`).toBe(false);
    }
    expect(await page.locator('.toast').evaluate((el) => el.closest('dialog') !== null), 'the notice is inside the dialog').toBe(true);
  }
});

test('a notice that moves into the Ask drawer and back is one live region and one node, keeps its width, and the focus never falls to the page', async ({ paired: page, api }) => {
  test.skip(test.info().project.name !== 'desktop', 'sizes are set in the test; one project runs it');
  await page.setViewportSize({ width: 1440, height: 900 });
  await tickedWithNotice(page, api, 'move');
  const toast = page.locator('.toast');
  const before = await box(toast);
  await toast.evaluate((el) => {
    (window as unknown as { __toast: Element }).__toast = el;
  });
  // the drawer is opened with its button (no shortcut, D-171); the notice moves into it
  await page.getByRole('banner').getByRole('button', { name: 'سؤال' }).click();
  const drawer = page.getByRole('dialog', { name: 'مساعد يومي' });
  await expect(drawer).toBeVisible();
  await settleAnimations(page);
  await expect(page.locator('.toast')).toHaveCount(1);
  expect(await page.locator('.toast').evaluate((el) => el === (window as unknown as { __toast: Element }).__toast), 'the same node').toBe(true);
  expect(await page.locator('.toast').evaluate((el) => el.closest('dialog') !== null)).toBe(true);
  // not squeezed by the empty live regions of the other notices mounted in the same host
  expect((await box(page.locator('.toast'))).width).toBeGreaterThanOrEqual(before.width - 1);
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(page.locator('.toast')).toHaveCount(1);
  expect(await page.locator('.toast').evaluate((el) => el === (window as unknown as { __toast: Element }).__toast), 'the same node, back in the dock').toBe(true);
  expect(await page.locator('.toast').evaluate((el) => el.closest('.toast-dock') !== null)).toBe(true);
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
});

// D-175 (V3-02 review): at 390 the notice sat over the quick-add menu of the floating bar and took the click meant for
// «تسجيل عادة». While the menu is open the dock goes under the bars (components.css), so the menu takes the click.
test('at 390 the quick-add menu opened over a notice takes its own click: «تسجيل عادة» opens its dialog', async ({ paired: page, api }) => {
  test.skip(test.info().project.name !== 'desktop', 'sizes are set in the test; one project runs it');
  await page.setViewportSize({ width: 390, height: 844 });
  await tickedWithNotice(page, api, 'menu');
  await expect(page.locator('.toast')).toBeVisible();
  await page.locator('.bar-plus').click();
  const item = page.getByRole('menuitem', { name: 'تسجيل عادة' });
  await expect(item).toBeVisible();
  // the point at the middle of the item belongs to the item, not to the notice
  const hit = await item.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return top !== null && (top === el || el.contains(top));
  });
  expect(hit, 'nothing is drawn over «تسجيل عادة»').toBe(true);
  await item.click();
  await expect(page.getByRole('dialog', { name: 'تسجيل عادة' })).toBeVisible();
});

// V3-13 (D-188): the menu takes its click (above) and the notice stays readable: while the quick-add menu of the floating
// bar is open the dock stands above the menu, so neither covers the other, and the notice is still inside the window.
test('at 390 the quick-add menu opened with a notice leaves the notice whole: the notice stands above the menu', async ({ paired: page, api }) => {
  test.skip(test.info().project.name !== 'desktop', 'sizes are set in the test; one project runs it');
  await page.setViewportSize({ width: 390, height: 844 });
  await tickedWithNotice(page, api, 'menu-clear');
  const notice = page.locator('.toast-dock .toast');
  await expect(notice).toBeVisible();
  await page.locator('.bar-plus').click();
  const menu = page.getByRole('menu', { name: 'جديد' });
  await expect(menu).toBeVisible();
  await settleAnimations(page);
  const [t, m, top] = await Promise.all([notice.boundingBox(), menu.boundingBox(), page.locator('.topbar').first().boundingBox()]);
  if (!t || !m) throw new Error('the notice or the menu is not drawn');
  const meet = t.x < m.x + m.width && m.x < t.x + t.width && t.y < m.y + m.height && m.y < t.y + t.height;
  expect(meet, `the notice (${JSON.stringify(t)}) meets the menu (${JSON.stringify(m)})`).toBe(false);
  expect(t.y + t.height, 'the notice is above the menu').toBeLessThanOrEqual(m.y);
  expect(t.y, 'the notice is below the top bar').toBeGreaterThanOrEqual(top ? top.y + top.height : 0);
  // and its «تراجع» is the thing drawn at its own centre
  const undo = notice.getByRole('button', { name: 'تراجع' });
  const onTop = await undo.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return hit !== null && (hit === el || el.contains(hit));
  });
  expect(onTop, 'nothing is drawn over «تراجع»').toBe(true);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
});

// D-189 (V3-13): on a phone a dialog is a sheet over the floating tabs too, so it is solid as the drawer is: no glass
// layer and no blur, so the colours of the tabs never grey the words at its foot.
test('at 390 a dialog sheet is solid over the floating tabs', async ({ paired: page }) => {
  test.skip(test.info().project.name !== 'desktop', 'sizes are set in the test; one project runs it');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/tasks');
  await expect(page.getByRole('heading', { level: 1, name: 'المهام' })).toBeVisible();
  await page.locator('.bar-plus').click();
  await page.getByRole('menuitem', { name: 'مهمة', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'مهمة جديدة' });
  await expect(dialog).toBeVisible();
  await settleAnimations(page);
  const seen = await dialog.evaluate((el) => {
    const sheet = (el.closest('.dialog') ?? el) as HTMLElement;
    const before = getComputedStyle(sheet, '::before');
    const alpha = (c: string): number => {
      const parts = (c.match(/[\d.]+/g) ?? []).map(Number);
      return parts.length > 3 ? (parts[3] as number) : 1;
    };
    return { surface: alpha(getComputedStyle(sheet).backgroundColor), glass: before.content, blur: before.backdropFilter, bottom: sheet.getBoundingClientRect().bottom };
  });
  expect(seen.surface, 'the sheet is drawn on a solid colour').toBe(1);
  expect(seen.glass, 'no glass layer is drawn under it').toBe('none');
  expect(Math.round(seen.bottom), 'it is a sheet at the foot of the window').toBe(844);
});
