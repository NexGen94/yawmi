import { expectNoSeriousA11y } from './a11y';
import { expect, SYNC_TIMEOUT, test } from './fixtures';
import { expectNoDefaultLinks, expectNoHorizontalScroll, shot } from './shots';

// «رسالتي ورؤيتي» (/mission): a vision of the full 600 characters written in the settings is shown whole,
// the page does not scroll sideways at the phone width, and axe finds nothing in either theme.

test('a 600-character vision is shown whole on /mission, without sideways scroll, in both themes', async ({ paired: page, api }) => {
  const mission = 'أبني حياة متزنة،\nوأحفظ وقتي للأهم.';
  // one long word per line break would be the worst case for the line: words with spaces, and a run with none
  const vision = `${'رؤيتي أن أعيش بهدوء '.repeat(29)}${'ر'.repeat(29)}`.slice(0, 600);
  expect(vision).toHaveLength(600);

  await page.goto('/settings?section=profile');
  await expect(page.getByRole('heading', { level: 1, name: 'الإعدادات' })).toBeVisible({ timeout: SYNC_TIMEOUT });
  await page.getByLabel('رسالتي', { exact: true }).fill(mission);
  await page.getByLabel('رؤيتي', { exact: true }).fill(vision);
  await page.getByRole('button', { name: 'حفظ رسالتي ورؤيتي' }).click();
  await expect(page.getByText('تم الحفظ').first()).toBeVisible();
  expect(await api.get<{ vision: string }>('/v1/settings')).toMatchObject({ vision });

  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/mission');
    await expect(page.getByRole('heading', { level: 1, name: 'رسالتي ورؤيتي' })).toBeVisible({ timeout: SYNC_TIMEOUT });
    await expect(page.locator('main .skeleton')).toHaveCount(0);
    await expect(page.locator('.mpage-text').nth(1)).toHaveText(vision);

    const main = page.locator('main');
    const { scrollWidth, clientWidth } = await main.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(scrollWidth, `main is wider than itself in ${scheme}`).toBeLessThanOrEqual(clientWidth);
    await expectNoHorizontalScroll(page);
    await expectNoDefaultLinks(page);
    await expectNoSeriousA11y(page);
    await shot(page, `mission-${scheme}`);
  }
});
