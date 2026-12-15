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
  await expect.poll(async () => (await stored(api, title))?.done_at, { timeout: SYNC_TIMEOUT }).not.toBeNull();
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
      // a real click, no force: Playwright waits for the button to be visible, stable and to receive the event
      await undo.click();
      await expect.poll(async () => (await stored(api, title))?.done_at, { timeout: SYNC_TIMEOUT }).toBeNull();
      await expect(page.getByRole('dialog', { name: 'مهمة جديدة' })).toBeVisible();
    });

    test('«تراجع» is reached with Tab and pressed with Enter while the dialog is open; Tab never leaves the dialog and the notice', async ({ paired: page, api }) => {
      const title = await tickedWithNotice(page, api, 'keys');
      await page.getByRole('button', { name: 'مهمة جديدة' }).click();
      const dialog = page.getByRole('dialog', { name: 'مهمة جديدة' });
      await expect(dialog).toBeVisible();
      let reached = false;
      for (let i = 0; i < 40 && !reached; i += 1) {
        await page.keyboard.press('Tab');
        const where = await page.evaluate(() => {
          const el = document.activeElement;
          return { inDialog: !!el?.closest('dialog'), inNotice: !!el?.closest('.toast-dock'), name: el?.textContent?.trim() ?? '' };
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
    await page.keyboard.press('Control+KeyK');
    const drawer = page.getByRole('dialog', { name: 'سؤال' });
    await expect(drawer).toBeVisible();
    await drawer.getByLabel('السؤال').fill('ما حالة أهدافي؟');
    await drawer.getByRole('button', { name: 'سؤال', exact: true }).click();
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
