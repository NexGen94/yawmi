// @vitest-environment happy-dom
// The sign-in page and its callback (issue #66), and the guard that sends a visit without a session
// there.
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken } from '../../src/api/auth';
import { App } from '../../src/app';
import { isPaired, wipeSettled } from '../../src/data/session';
import CallbackPage from '../../src/pages/login/callback';
import LoginPage from '../../src/pages/login/index';
import { closeDb } from '../../src/sync/outbox';
import { currentUser, loadScope } from '../../src/sync/scope';
import { tokenFor, USER_A } from '../helpers/tokens';

const supabase = vi.hoisted(() => ({ otp: vi.fn(), oauth: vi.fn(), exchange: vi.fn() }));

vi.mock('@supabase/auth-js', () => {
  return {
    GoTrueClient: class {
      signInWithOtp = supabase.otp;
      signInWithOAuth = supabase.oauth;
      exchangeCodeForSession = supabase.exchange;
      signOut = vi.fn(async () => ({ error: null }));
    },
  };
});

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

let fetchMock: ReturnType<typeof vi.fn>;
let routes: Record<string, () => Response | Promise<Response>>;

function configure(providers = ''): void {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://project.supabase.example');
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
  vi.stubEnv('VITE_AUTH_PROVIDERS', providers);
}

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  configure();
  supabase.otp.mockReset().mockResolvedValue({ data: {}, error: null });
  supabase.oauth.mockReset().mockResolvedValue({ data: {}, error: null });
  supabase.exchange.mockReset().mockResolvedValue({ data: { session: { access_token: 'sb-access' } }, error: null });
  routes = {
    '/v1/auth/session': () => json({ access_token: tokenFor(USER_A), device_id: 'dev-1', refresh_token: null }),
    '/v1/me': () => json({ id: USER_A, email: 'a@example.com', is_owner: false }),
  };
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const route = routes[String(input)];
    if (!route) throw new TypeError(`unexpected ${String(input)}`);
    return route();
  });
  vi.stubGlobal('fetch', fetchMock);
  history.replaceState(null, '', '/login');
});

afterEach(() => {
  closeDb();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  localStorage.clear();
  loadScope();
});

const emailField = (): HTMLInputElement => screen.getByLabelText('البريد الإلكتروني') as HTMLInputElement;

describe('the login page', () => {
  it('shows the wordmark, the email field, the action and the privacy line, email first', () => {
    render(<LoginPage />);
    expect(screen.getByRole('heading', { level: 1, name: 'الدخول' })).toBeTruthy();
    expect(screen.getByText('يومي')).toBeTruthy();
    const field = emailField();
    expect(field.type).toBe('email');
    expect(field.getAttribute('autocomplete')).toBe('email');
    expect(field.getAttribute('inputmode')).toBe('email');
    expect(field.getAttribute('dir')).toBe('ltr');
    // No name: even a form sent without script carries no address, in a URL or anywhere.
    expect(field.hasAttribute('name')).toBe(false);
    const form = field.closest('form');
    expect(form?.getAttribute('method')).toBe('post');
    expect(form?.hasAttribute('action')).toBe(false);
    expect(screen.getByRole('button', { name: 'إرسال رابط الدخول' })).toBeTruthy();
    // Security review of PR 75, S4 (specification change): the line said the address is shared
    // with no one, which is not true; it now says who handles the sign-in and what it receives.
    expect(screen.getByText('يتولّى الدخولَ مزوّدُ مصادقة (Supabase)، ويصله البريد لإرسال رابط الدخول. ولا يُستخدم البريد في يومي لغير الدخول.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'إقران بكود من جهاز آخر' }).getAttribute('href')).toBe('/pair');
  });

  it('shows no provider button by default', () => {
    render(<LoginPage />);
    expect(screen.queryByRole('button', { name: /^الدخول عبر/ })).toBeNull();
  });

  it('shows exactly the providers of VITE_AUTH_PROVIDERS, each the same quiet button', () => {
    configure('google,azure');
    render(<LoginPage />);
    const buttons = screen.getAllByRole('button', { name: /^الدخول عبر/ });
    expect(buttons.map((b) => b.textContent)).toEqual(['الدخول عبر Google', 'الدخول عبر Microsoft']);
    expect(new Set(buttons.map((b) => b.className)).size).toBe(1);
    expect(buttons[0]?.className).toContain('btn-quiet');
  });

  it('starts the provider redirect on a click', async () => {
    configure('apple');
    history.replaceState(null, '', '/login?next=%2Freview');
    render(<LoginPage />);
    fireEvent.click(screen.getByRole('button', { name: 'الدخول عبر Apple' }));
    await waitFor(() => expect(supabase.oauth).toHaveBeenCalledTimes(1));
    expect(supabase.oauth.mock.calls[0]?.[0]).toMatchObject({ provider: 'apple' });
    expect(localStorage.getItem('yawmi.login.next')).toBe('/review');
  });

  it('sends the link and says where it went, in a live region', async () => {
    render(<LoginPage />);
    fireEvent.input(emailField(), { target: { value: ' a@example.com ' } });
    fireEvent.click(screen.getByRole('button', { name: 'إرسال رابط الدخول' }));
    const status = await screen.findByText(/أُرسل رابط الدخول إلى/);
    expect(status.closest('[aria-live="polite"]')).not.toBeNull();
    expect(status.textContent).toContain('a@example.com');
    expect(supabase.otp.mock.calls[0]?.[0]).toMatchObject({ email: 'a@example.com' });
    expect(location.search).not.toContain('example');
  });

  it('says the same thing for an address with no account as for a sent link (W18 fix round 3)', async () => {
    const said = async (address: string): Promise<{ text: string | null; alert: boolean }> => {
      const view = render(<LoginPage />);
      fireEvent.input(emailField(), { target: { value: address } });
      fireEvent.click(screen.getByRole('button', { name: 'إرسال رابط الدخول' }));
      const status = await screen.findByText(/إن كان للعنوان حساب فقد أُرسل رابط الدخول إلى/);
      const result = { text: status.textContent?.replace(address, '<address>') ?? null, alert: screen.queryByRole('alert')?.textContent?.trim() ? true : false };
      view.unmount();
      return result;
    };
    const sent = await said('a@example.com');
    supabase.otp.mockResolvedValueOnce({ data: {}, error: { status: 422, code: 'otp_disabled', message: 'Signups not allowed for otp' } });
    const unknown = await said('b@example.com');
    expect(unknown).toEqual(sent);
    expect(sent.alert).toBe(false);
  });

  it('refuses an incomplete address next to the field, without calling anyone, and says so aloud', async () => {
    render(<LoginPage />);
    // The live region is in the page before any error (one added with its words is not announced).
    const live = document.querySelector('.login-live[aria-live="polite"]');
    expect(live).not.toBeNull();
    fireEvent.input(emailField(), { target: { value: 'a@' } });
    fireEvent.click(screen.getByRole('button', { name: 'إرسال رابط الدخول' }));
    const message = 'عنوان بريد غير مكتمل، مثل name@example.com.';
    await waitFor(() => expect(live?.textContent).toBe(message));
    const field = emailField();
    expect(field.getAttribute('aria-invalid')).toBe('true');
    const described = (field.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent);
    expect(described).toContain(message);
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(supabase.otp).not.toHaveBeenCalled();
  });

  it('says it again when the same mistake is sent again from the field (Enter)', async () => {
    render(<LoginPage />);
    fireEvent.input(emailField(), { target: { value: 'a@' } });
    fireEvent.click(screen.getByRole('button', { name: 'إرسال رابط الدخول' }));
    const live = document.querySelector('.login-live') as HTMLElement;
    await waitFor(() => expect(live.textContent).not.toBe(''));
    const first = live.firstElementChild;
    fireEvent.submit(emailField().closest('form') as HTMLFormElement);
    await waitFor(() => expect(live.firstElementChild).not.toBe(first));
    expect(live.textContent).toBe('عنوان بريد غير مكتمل، مثل name@example.com.');
  });

  it('announces a refusal of the email service as an alert', async () => {
    supabase.otp.mockResolvedValue({ data: {}, error: { status: 429, message: 'rate limit' } });
    render(<LoginPage />);
    fireEvent.input(emailField(), { target: { value: 'a@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'إرسال رابط الدخول' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('محاولات كثيرة في وقت قصير. المحاولة ممكنة بعد قليل.');
  });

  it('without configuration: a clear notice, no field, and pairing still offered', () => {
    vi.stubEnv('VITE_SUPABASE_URL', '');
    render(<LoginPage />);
    expect(screen.getByText('الدخول بحساب غير مُعدّ في هذه النسخة. الإقران بكود متاح.')).toBeTruthy();
    expect(screen.queryByLabelText('البريد الإلكتروني')).toBeNull();
    expect(screen.getByRole('link', { name: 'إقران بكود من جهاز آخر' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('غير مُعدّ');
  });
});

describe('the callback page', () => {
  beforeEach(() => {
    // The sign-in was started in this browser: the pending start and the PKCE verifier are here.
    localStorage.setItem('yawmi.login.pending', String(Date.now()));
    localStorage.setItem('yawmi-sb-code-verifier', '"verifier"');
  });

  it('refuses a link this browser did not start, with the way back', async () => {
    localStorage.removeItem('yawmi.login.pending');
    history.replaceState(null, '', '/login/callback?code=c1');
    render(<CallbackPage />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('يُفتح رابط البريد في المتصفح نفسه الذي طُلب منه الدخول، لا من داخل تطبيق البريد. ويمكن طلب رابط جديد من صفحة الدخول.');
    const back = screen.getByRole('link', { name: 'العودة إلى الدخول' });
    expect(back.getAttribute('href')).toBe('/login');
    // W18 L2: the way back is a button, and the one prominent action when there is no retry
    expect(back.className).toContain('btn btn-primary');
    expect(supabase.exchange).not.toHaveBeenCalled();
  });

  it('shows progress, signs in and goes to the page the person wanted', async () => {
    localStorage.setItem('yawmi.login.next', '/goals');
    history.replaceState(null, '', '/login/callback?code=c1');
    render(<CallbackPage />);
    expect(screen.getByRole('status').textContent).toContain('جارٍ إكمال الدخول');
    await waitFor(() => expect(location.pathname).toBe('/goals'));
    expect(await isPaired()).toBe(true);
    expect(currentUser()).toBe(USER_A);
  });

  it('refuses an open redirect and lands on the home page', async () => {
    localStorage.setItem('yawmi.login.next', '//evil.example/');
    history.replaceState(null, '', '/login/callback?code=c1');
    render(<CallbackPage />);
    await waitFor(() => expect(location.pathname).toBe('/'));
    expect(location.host).not.toBe('evil.example');
  });

  it('announces a refused exchange and offers the way back', async () => {
    routes['/v1/auth/session'] = () => json({ detail: 'x' }, 409, { 'X-Yawmi-Error': 'device_limit' });
    history.replaceState(null, '', '/login/callback?code=c1');
    render(<CallbackPage />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('بلغ هذا الحساب حدّ الأجهزة المقترنة.');
    expect(screen.getByRole('link', { name: 'العودة إلى الدخول' }).getAttribute('href')).toBe('/login');
    expect(screen.queryByRole('button', { name: 'إعادة المحاولة' })).toBeNull();
  });

  it('offers a retry for a passing refusal (429)', async () => {
    let answer = json({ detail: 'x' }, 429);
    routes['/v1/auth/session'] = () => answer;
    history.replaceState(null, '', '/login/callback?code=c1');
    render(<CallbackPage />);
    const retry = await screen.findByRole('button', { name: 'إعادة المحاولة' });
    answer = json({ access_token: tokenFor(USER_A), device_id: 'dev-1', refresh_token: null });
    fireEvent.click(retry);
    await waitFor(() => expect(location.pathname).toBe('/'));
  });
});

describe('the session guard', () => {
  it('redirects to /login without a session, keeping the page asked for', async () => {
    clearAccessToken();
    routes['/v1/auth/refresh'] = () => json({ detail: 'غير مصرّح' }, 401);
    history.replaceState(null, '', '/goals?view=table');
    render(<App />);
    await waitFor(() => expect(location.pathname).toBe('/login'));
    expect(new URLSearchParams(location.search).get('next')).toBe('/goals?view=table');
    expect(await screen.findByRole('heading', { level: 1, name: 'الدخول' })).toBeTruthy();
    // The login page has no navigation and no header: every item would lead back here.
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.queryByRole('banner')).toBeNull();
    // The wipe of the refused session ends here too, and does not move the page again.
    await wipeSettled();
    expect(location.pathname).toBe('/login');
  });

  it('lets /pair through without a session', async () => {
    clearAccessToken();
    history.replaceState(null, '', '/pair');
    render(<App />);
    expect(await screen.findByRole('heading', { level: 1, name: 'الإقران' })).toBeTruthy();
    expect(location.pathname).toBe('/pair');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('stays on the page offline: a person with a saved session reads the saved copies', async () => {
    clearAccessToken();
    routes['/v1/auth/refresh'] = () => {
      throw new TypeError('Failed to fetch');
    };
    history.replaceState(null, '', '/goals');
    render(<App />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(location.pathname).toBe('/goals');
  });

  it('learns who is signed in on a cold start', async () => {
    clearAccessToken();
    routes['/v1/auth/refresh'] = () => json({ access_token: tokenFor(USER_A) });
    routes['/v1/today'] = () => json({});
    history.replaceState(null, '', '/settings');
    render(<App />);
    await waitFor(() => expect(currentUser()).toBe(USER_A));
  });
});
