// @vitest-environment happy-dom
// W17: the CAPTCHA of the sign-in page, off by default. The provider script is never loaded here:
// the loader module is mocked and `window.turnstile` is a fake that records what the page asks of it.
import 'fake-indexeddb/auto';

import { act, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { closeDb } from '../../src/sync/outbox';
import { loadScope } from '../../src/sync/scope';
import LoginPage, { PRIVACY, PRIVACY_CAPTCHA } from '../../src/pages/login/index';

const supabase = vi.hoisted(() => ({ otp: vi.fn(), oauth: vi.fn() }));
const loader = vi.hoisted(() => ({ load: vi.fn() }));

vi.mock('@supabase/auth-js', () => ({
  GoTrueClient: class {
    signInWithOtp = supabase.otp;
    signInWithOAuth = supabase.oauth;
    signOut = vi.fn(async () => ({ error: null }));
  },
}));
vi.mock('../../src/auth/captcha', () => ({ loadTurnstile: loader.load }));

interface Widget {
  id: string;
  el: HTMLElement;
  options: Record<string, unknown> & { callback: (token: string) => void };
}
let widgets: Widget[] = [];
const fake = {
  render: vi.fn((el: HTMLElement, options: Widget['options']) => {
    const id = `w${widgets.length + 1}`;
    widgets.push({ id, el, options });
    return id;
  }),
  reset: vi.fn(),
  remove: vi.fn(),
};

function configure(captcha: { provider?: string; key?: string } = {}): void {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://project.supabase.example');
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
  vi.stubEnv('VITE_AUTH_PROVIDERS', '');
  vi.stubEnv('VITE_AUTH_CAPTCHA', captcha.provider ?? '');
  vi.stubEnv('VITE_AUTH_CAPTCHA_SITE_KEY', captcha.key ?? '');
}
const on = (): void => configure({ provider: 'turnstile', key: 'site-key' });

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  widgets = [];
  fake.render.mockClear();
  fake.reset.mockClear();
  fake.remove.mockClear();
  loader.load.mockReset().mockResolvedValue(fake);
  supabase.otp.mockReset().mockResolvedValue({ data: {}, error: null });
  supabase.oauth.mockReset().mockResolvedValue({ data: {}, error: null });
  vi.stubGlobal('fetch', vi.fn());
  history.replaceState(null, '', '/login');
  configure();
});

afterEach(() => {
  closeDb();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  localStorage.clear();
  loadScope();
});

const emailField = (): HTMLInputElement => screen.getByLabelText('البريد الإلكتروني') as HTMLInputElement;
const sendButton = (): HTMLButtonElement => screen.getByRole('button', { name: 'إرسال رابط الدخول' }) as HTMLButtonElement;
const widgetReady = (): Promise<void> => waitFor(() => expect(fake.render).toHaveBeenCalledTimes(1));
const solve = (index: number, token: string): void => {
  act(() => widgets[index]?.options.callback(token));
};
const fillEmail = (): void => {
  fireEvent.input(emailField(), { target: { value: 'a@example.com' } });
};
const sentOptions = (call: number): Record<string, unknown> =>
  (supabase.otp.mock.calls[call]?.[0] as { options: Record<string, unknown> }).options;

describe('captchaConfig (captcha_half_configured_is_off)', () => {
  const read = async (provider: string, key: string) => {
    configure({ provider, key });
    const { captchaConfig } = await import('../../src/auth/config');
    return captchaConfig();
  };

  it('is the provider and the site key when both are set and the provider is known', async () => {
    expect(await read('turnstile', 'site-key')).toEqual({ provider: 'turnstile', siteKey: 'site-key' });
  });

  it.each([
    ['a provider without a key', 'turnstile', ''],
    ['a key without a provider', '', 'site-key'],
    ['a provider this app does not know', 'recaptcha', 'site-key'],
    ['neither', '', ''],
  ])('is null for %s', async (_name, provider, key) => {
    expect(await read(provider, key)).toBeNull();
  });
});

describe('the CAPTCHA is off by default (captcha_off_by_default)', () => {
  it('draws no widget, loads no script and sends no captchaToken key', async () => {
    render(<LoginPage />);
    expect(document.querySelector('.login-captcha')).toBeNull();
    expect(document.querySelector('script[src*="turnstile"], script[src*="challenges.cloudflare.com"]')).toBeNull();
    fillEmail();
    fireEvent.click(sendButton());
    await screen.findByText(/أُرسل رابط الدخول إلى/);
    expect(loader.load).not.toHaveBeenCalled();
    expect(Object.keys(sentOptions(0))).not.toContain('captchaToken');
    expect(sentOptions(0).shouldCreateUser).toBe(false); // sign-up is closed by default
  });

  it('keeps the privacy line as it was, without a CAPTCHA sentence (privacy_names_captcha_only_when_on)', () => {
    render(<LoginPage />);
    expect(document.querySelector('.login-privacy')?.textContent).toBe(PRIVACY);
  });
});

describe('the CAPTCHA is on', () => {
  it('names its processor in the privacy line, and only then (privacy_names_captcha_only_when_on)', () => {
    on();
    render(<LoginPage />);
    const line = document.querySelector('.login-privacy')?.textContent ?? '';
    expect(line).toBe(`${PRIVACY} ${PRIVACY_CAPTCHA}`);
    expect(PRIVACY_CAPTCHA).toContain('Cloudflare');
  });

  it('puts the widget right after the email field and before the action, and says it is loading', async () => {
    on();
    let release: (api: typeof fake) => void = () => undefined;
    loader.load.mockReturnValue(new Promise((resolve) => (release = resolve)));
    render(<LoginPage />);
    const box = document.querySelector('.login-captcha') as HTMLElement;
    expect(box).not.toBeNull();
    expect(emailField().compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(box.compareDocumentPosition(sendButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('جارٍ تحميل التحقق…');
    expect(sendButton().disabled).toBe(true);
    await act(async () => release(fake));
    await widgetReady();
    expect(screen.queryByText('جارٍ تحميل التحقق…')).toBeNull();
  });

  it('renders the widget with the site key in Arabic, and the action waits for a token (captcha_token_sent_once)', async () => {
    on();
    render(<LoginPage />);
    await widgetReady();
    expect(widgets[0]?.options).toMatchObject({ sitekey: 'site-key', language: 'ar', theme: 'auto' });
    fillEmail();
    expect(sendButton().disabled).toBe(true);
    fireEvent.click(sendButton());
    expect(supabase.otp).not.toHaveBeenCalled();
  });

  it('sends the token once, resets the widget, and the next send waits for a new token (captcha_token_sent_once)', async () => {
    on();
    render(<LoginPage />);
    await widgetReady();
    fillEmail();
    solve(0, 'tok-1');
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    fireEvent.click(sendButton());
    await screen.findByText(/أُرسل رابط الدخول إلى/);
    expect(sentOptions(0).captchaToken).toBe('tok-1');
    expect(fake.reset).toHaveBeenCalledWith('w1');
    await waitFor(() => expect(sendButton().disabled).toBe(true));
    fireEvent.click(sendButton());
    expect(supabase.otp).toHaveBeenCalledTimes(1);
    solve(0, 'tok-2');
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    fireEvent.click(sendButton());
    await waitFor(() => expect(supabase.otp).toHaveBeenCalledTimes(2));
    expect(sentOptions(1).captchaToken).toBe('tok-2');
  });

  it('drops an expired token and resets the widget', async () => {
    on();
    render(<LoginPage />);
    await widgetReady();
    fillEmail();
    solve(0, 'tok-1');
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    act(() => (widgets[0]?.options['expired-callback'] as () => void)());
    await waitFor(() => expect(sendButton().disabled).toBe(true));
    expect(fake.reset).toHaveBeenCalledWith('w1');
  });

  it('follows the theme of the app', async () => {
    on();
    localStorage.setItem('yawmi.theme', 'dark');
    render(<LoginPage />);
    await widgetReady();
    expect(widgets[0]?.options.theme).toBe('dark');
  });

  it('says in an alert that the script failed, keeps the send disabled, and loads again on the retry button (captcha_script_fails)', async () => {
    on();
    loader.load.mockRejectedValueOnce(new Error('blocked'));
    render(<LoginPage />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('تعذّر تحميل التحقق');
    expect(sendButton().disabled).toBe(true);
    fillEmail();
    expect(sendButton().disabled).toBe(true);
    const retry = screen.getByRole('button', { name: 'إعادة المحاولة' });
    expect(retry.className).toContain('btn');
    fireEvent.click(retry);
    await widgetReady();
    expect(loader.load).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
    solve(0, 'tok-1');
    await waitFor(() => expect(sendButton().disabled).toBe(false));
  });

  it('takes the failure notice away when the provider retries by itself and the person then earns a token', async () => {
    on();
    render(<LoginPage />);
    await widgetReady();
    act(() => (widgets[0]?.options['error-callback'] as () => void)());
    expect((await screen.findByRole('alert')).textContent).toContain('تعذّر تحميل التحقق');
    fillEmail();
    solve(0, 'tok-1');
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await waitFor(() => expect(sendButton().disabled).toBe(false));
  });

  it('says the service refused the check, resets the widget and lets the person try again (captcha_refused_by_service)', async () => {
    on();
    supabase.otp.mockResolvedValueOnce({ data: {}, error: { status: 400, code: 'captcha_failed', message: 'captcha protection: request disallowed' } });
    render(<LoginPage />);
    await widgetReady();
    fillEmail();
    solve(0, 'tok-1');
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    fireEvent.click(sendButton());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('لم تقبل الخدمة التحقق الآلي. إكماله من جديد ثم الإرسال متاحان.');
    expect(fake.reset).toHaveBeenCalledWith('w1');
    expect(sendButton().disabled).toBe(true);
    solve(0, 'tok-2');
    await waitFor(() => expect(sendButton().disabled).toBe(false));
    fireEvent.click(sendButton());
    await screen.findByText(/أُرسل رابط الدخول إلى/);
    expect(sentOptions(1).captchaToken).toBe('tok-2');
  });

  it('does not request the script while offline, and shows the existing notice (captcha_offline)', async () => {
    on();
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    try {
      render(<LoginPage />);
      expect(screen.getByText('يحتاج اتصالاً')).toBeTruthy();
      expect(screen.queryByText('جارٍ تحميل التحقق…')).toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(loader.load).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    }
  });

  it('leaves the widget out of the form action when the provider buttons are used', async () => {
    on();
    vi.stubEnv('VITE_AUTH_PROVIDERS', 'google');
    render(<LoginPage />);
    await widgetReady();
    fireEvent.click(screen.getByRole('button', { name: 'الدخول عبر Google' }));
    await waitFor(() => expect(supabase.oauth).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(supabase.oauth.mock.calls[0]?.[0])).not.toContain('captchaToken');
  });
});
