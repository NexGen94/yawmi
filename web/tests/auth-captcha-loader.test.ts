// @vitest-environment happy-dom
// W17: the loader of the CAPTCHA script. The script element is caught before it reaches the document
// (`head.append` is replaced), so no request is ever made: the tests fire its load and error events.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let appended: HTMLScriptElement[] = [];

async function freshLoader(): Promise<typeof import('../src/auth/captcha')> {
  vi.resetModules();
  return import('../src/auth/captcha');
}

beforeEach(() => {
  appended = [];
  vi.spyOn(document.head, 'append').mockImplementation((...nodes: (Node | string)[]) => {
    for (const node of nodes) if (node instanceof HTMLScriptElement) appended.push(node);
  });
  vi.stubEnv('VITE_AUTH_CAPTCHA', 'turnstile');
  vi.stubEnv('VITE_AUTH_CAPTCHA_SITE_KEY', 'site-key');
  history.replaceState(null, '', '/login');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  delete window.turnstile;
});

describe('loadTurnstile', () => {
  it('refuses, and adds no script, when the CAPTCHA is off in this build', async () => {
    vi.stubEnv('VITE_AUTH_CAPTCHA', '');
    const { loadTurnstile } = await freshLoader();
    await expect(loadTurnstile()).rejects.toThrow();
    expect(appended).toHaveLength(0);
  });

  it('refuses, and adds no script, anywhere but /login', async () => {
    history.replaceState(null, '', '/goals');
    const { loadTurnstile } = await freshLoader();
    await expect(loadTurnstile()).rejects.toThrow();
    expect(appended).toHaveLength(0);
  });

  it('adds one script, the explicit-render one of the provider, however many ask, and resolves on load', async () => {
    const { loadTurnstile, TURNSTILE_SCRIPT } = await freshLoader();
    const first = loadTurnstile();
    const second = loadTurnstile();
    expect(appended).toHaveLength(1);
    expect(appended[0]?.src).toBe(TURNSTILE_SCRIPT);
    expect(TURNSTILE_SCRIPT).toBe('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit');
    const api = { render: vi.fn(), reset: vi.fn(), remove: vi.fn() };
    window.turnstile = api;
    appended[0]?.dispatchEvent(new Event('load'));
    await expect(first).resolves.toBe(api);
    await expect(second).resolves.toBe(api);
    await expect(loadTurnstile()).resolves.toBe(api);
    expect(appended).toHaveLength(1);
  });

  it('rejects when the script fails, remembers nothing, and loads again on the next call', async () => {
    const { loadTurnstile } = await freshLoader();
    const failed = loadTurnstile();
    appended[0]?.dispatchEvent(new Event('error'));
    await expect(failed).rejects.toThrow();
    const again = loadTurnstile();
    expect(appended).toHaveLength(2);
    window.turnstile = { render: vi.fn(), reset: vi.fn(), remove: vi.fn() };
    appended[1]?.dispatchEvent(new Event('load'));
    await expect(again).resolves.toBe(window.turnstile);
  });

  it('rejects when the script loads but defines nothing', async () => {
    const { loadTurnstile } = await freshLoader();
    const empty = loadTurnstile();
    appended[0]?.dispatchEvent(new Event('load'));
    await expect(empty).rejects.toThrow();
  });
});
