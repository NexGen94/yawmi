import { expectNoSeriousA11y } from './a11y';
import { pairFreshUser } from './account';
import { expect, test } from './fixtures';
import { expectNoHorizontalScroll, expectTargets44, shot } from './shots';

// W15, S6: a brand-new account sees what each page is for and a way to begin, and none of the owner's
// data (the suite seeds habits and a plan for the owner only). «بداية صغيرة» opens the three-step wizard
// «العادة الأولى» (V3-08); nothing exists until its last step creates the first habit.

test('a fresh account: the empty home and habits, then the first habit through «بداية صغيرة»', async ({ page, request }) => {
  await pairFreshUser(page, request);

  // Home: the explanation and the small start, and no owner data.
  const start = page.getByRole('region', { name: 'البداية' });
  await expect(start).toBeVisible();
  await expect(start).toContainText('الرئيسية تجمع ما يخصّ اليوم');
  await expect(page.getByRole('region', { name: 'العادات المستحقة' })).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('e2e_');
  await expect(page.locator('body')).not.toContainText('الهدف التجريبي');
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await expectTargets44(page);
  await shot(page, 'empty-home');

  // Habits: the same start, the generic templates, and nothing but this account's own (none).
  await page.goto('/habits');
  await expect(page.getByRole('heading', { level: 1, name: 'العادات' })).toBeVisible();
  await expect(page.getByText('لا عادات بعد.')).toBeVisible();
  await expect(page.getByText(/العادات أفعال صغيرة تتكرر/)).toBeVisible();
  await expect(page.getByRole('list', { name: 'قوالب عادات' }).getByRole('link').first()).toBeVisible();
  await expect(page.locator('body')).not.toContainText('e2e_');
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await expectTargets44(page);
  await shot(page, 'empty-habits');

  // «بداية صغيرة»: the wizard opens (V3-08); the area, then the small step, then the reminder; nothing exists
  // until its last step.
  await page.getByRole('link', { name: 'بداية صغيرة' }).click();
  await expect(page).toHaveURL(/\/habits\/first$/);
  await expect(page.getByRole('heading', { level: 1, name: 'العادة الأولى' })).toBeVisible();
  await expect(page.getByText('الخطوة 1 من 3')).toBeVisible();
  await expectNoSeriousA11y(page);
  await expectTargets44(page);
  await page.getByRole('radiogroup', { name: 'المجال' }).getByRole('radio', { name: 'النوم والراحة' }).check();
  await page.getByRole('button', { name: 'التالي' }).click();
  await expect(page.getByText('الخطوة 2 من 3')).toBeVisible();
  // the smallest template of the area is offered, as the editor was filled with it before
  const small = page.getByRole('radiogroup', { name: 'خطوة صغيرة' }).getByRole('radio', { name: /إطفاء الشاشات قبل النوم/ });
  await small.check();
  await expect(small).toBeChecked();
  await page.getByRole('button', { name: 'التالي' }).click();
  await expect(page.getByText('الخطوة 3 من 3')).toBeVisible();
  await page.getByRole('button', { name: 'إنشاء العادة' }).click();
  await expect(page).toHaveURL(/\/habits\/[^/]+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'إطفاء الشاشات قبل النوم' })).toBeVisible();

  await page.goto('/habits');
  await expect(page.getByText('إطفاء الشاشات قبل النوم').first()).toBeVisible();
  await expect(page.getByText('لا عادات بعد.')).toHaveCount(0);
});
