// @vitest-environment happy-dom
// W15, S3: the sign-up switch seen from the sign-in pages. A new identity is refused with a calm
// Arabic sentence that says nothing of blame, offers no retry (the same attempt gets the same
// answer) and the way back; the login page links the two public documents.
import 'fake-indexeddb/auto';

import { render, screen } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import CallbackPage from '../../src/pages/login/callback';
import LoginPage from '../../src/pages/login/index';
import { closeDb } from '../../src/sync/outbox';
import { loadScope } from '../../src/sync/scope';

const supabase = vi.hoisted(() => ({ exchange: vi.fn() }));

vi.mock('@supabase/auth-js', () => ({
  GoTrueClient: class {
    signInWithOtp = vi.fn();
    signInWithOAuth = vi.fn();
    exchangeCodeForSession = supabase.exchange;
    signOut = vi.fn(async () => ({ error: null }));
  },
}));

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

let routes: Record<string, () => Response | Promise<Response>>;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  vi.stubEnv('VITE_SUPABASE_URL', 'https://project.supabase.example');
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
  vi.stubEnv('VITE_AUTH_PROVIDERS', '');
  supabase.exchange.mockReset().mockResolvedValue({ data: { session: { access_token: 'sb-access' } }, error: null });
  routes = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const route = routes[String(input)];
      if (!route) throw new TypeError(`unexpected ${String(input)}`);
      return route();
    }),
  );
  history.replaceState(null, '', '/login/callback?code=c1');
  localStorage.setItem('yawmi.login.pending', String(Date.now()));
  localStorage.setItem('yawmi-sb-code-verifier', '"verifier"');
});

afterEach(() => {
  closeDb();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  localStorage.clear();
  loadScope();
});

describe('a closed sign-up on the callback page', () => {
  it('says so calmly, without blame and without a retry, and offers the way back', async () => {
    routes['/v1/auth/session'] = () => json({ detail: 'x' }, 403, { 'X-Yawmi-Error': 'signup_closed' });
    render(<CallbackPage />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('التسجيل بحسابات جديدة غير مفتوح الآن. الحسابات القائمة تدخل كما هي.');
    expect(alert.textContent).not.toMatch(/خطأ|فشل|ممنوع|لا يحق/);
    expect(screen.queryByRole('button', { name: 'إعادة المحاولة' })).toBeNull();
    expect(screen.getByRole('link', { name: 'العودة إلى الدخول' }).getAttribute('href')).toBe('/login');
  });

  it('says the deletion is being completed when the identity is a tombstone', async () => {
    routes['/v1/auth/session'] = () => json({ detail: 'x' }, 409, { 'X-Yawmi-Error': 'account_deleting' });
    render(<CallbackPage />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('حذف هذا الحساب قيد الإكمال');
  });
});

describe('the login page', () => {
  it('links the privacy policy and the terms, both marked as drafts', () => {
    history.replaceState(null, '', '/login');
    render(<LoginPage />);
    expect(screen.getByRole('link', { name: /سياسة الخصوصية/ }).getAttribute('href')).toBe('/privacy');
    expect(screen.getByRole('link', { name: /شروط الاستخدام/ }).getAttribute('href')).toBe('/terms');
  });
});
