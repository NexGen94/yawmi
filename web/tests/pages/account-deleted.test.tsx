// @vitest-environment happy-dom
// W15, S1 and S7: the neutral page an account lands on once it is deleted. It says what happened to
// the data, in plain Arabic, and has one clear action. No blame, no urgency, no English.
import { render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';

import AccountDeletedPage from '../../src/pages/account-deleted';

afterEach(() => history.replaceState(null, '', '/'));

describe('the deleted page', () => {
  it('says the account was deleted, with one way on', () => {
    history.replaceState(null, '', '/account-deleted?s=done');
    render(<AccountDeletedPage />);
    expect(screen.getByRole('heading', { level: 1, name: 'تم حذف الحساب' })).toBeTruthy();
    expect(screen.getByText(/حُذف الحساب وكل بياناته/)).toBeTruthy();
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('href')).toBe('/login');
  });

  it('says the last step is still to come when the identity is pending, without asking for anything', () => {
    history.replaceState(null, '', '/account-deleted?s=pending_identity');
    render(<AccountDeletedPage />);
    expect(screen.getByText(/تبقى خطوة أخيرة/)).toBeTruthy();
    expect(screen.getByText(/دون حاجة إلى أي إجراء آخر/)).toBeTruthy();
    expect(document.body.textContent).not.toContain('من جهتك'); // no second person
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('تم حذف الحساب'); // the data is gone and the account can no longer be used; the text names the identity step still open
  });

  it('says the deletion is being completed when the data step has not finished', () => {
    history.replaceState(null, '', '/account-deleted?s=pending_data');
    render(<AccountDeletedPage />);
    expect(screen.getByText(/سيكتمل/)).toBeTruthy();
    expect(document.body.textContent).not.toContain('قريباً'); // no promise of a time nothing keeps
    // the data is not deleted yet: the heading does not say it was
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('بدأ حذف الحساب');
  });

  it('says the outcome could not be confirmed when the session ended on a retry, and what to look for', () => {
    history.replaceState(null, '', '/account-deleted?s=unknown');
    render(<AccountDeletedPage />);
    expect(screen.getByText(/تعذّر التأكد من نتيجة الحذف/)).toBeTruthy();
    expect(screen.getByText(/فقد بدأ حذفه/)).toBeTruthy();
    expect(document.body.textContent).not.toContain('حُذف الحساب وكل بياناته');
    // the outcome is not known: the heading does not state a deletion either
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('حذف الحساب');
  });

  it.each([
    ['no outcome at all', '/account-deleted'],
    ['a word nobody sent', '/account-deleted?s=%3Cb%3Ex'],
    ['an unrecognised word', '/account-deleted?s=whatever'],
  ])('%s is not read as a finished deletion: the heading and the text are hedged, and nothing of the address is drawn', (_name, url) => {
    history.replaceState(null, '', url);
    render(<AccountDeletedPage />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('حذف الحساب');
    expect(document.body.textContent).not.toContain('تم حذف');
    expect(document.body.textContent).not.toContain('حُذف الحساب وكل بياناته');
    expect(screen.getByText(/إن لم يعد الدخول بهذا الحساب ممكناً/)).toBeTruthy();
    expect(document.body.innerHTML).not.toContain('<b>');
  });

  it('mentions the backups once, with no figure the policy has not confirmed', () => {
    history.replaceState(null, '', '/account-deleted');
    render(<AccountDeletedPage />);
    expect(document.body.textContent).toContain('النسخ الاحتياطية');
    expect(document.body.textContent).not.toMatch(/\d+ يوماً|\d+ أسابيع/);
  });
});
