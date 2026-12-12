import { resolve } from 'node:path';
import type { ErrorEvent } from '@sentry/browser';
import { build } from 'vite';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// C-48: error tracking is off unless the build had VITE_ERROR_DSN, and what it sends holds the error's
// type and stack only: no request, user, breadcrumbs, message, query string or e-mail address.

const init = vi.hoisted(() => vi.fn());
vi.mock('@sentry/browser', () => ({
  init,
  dedupeIntegration: () => ({ name: 'Dedupe' }),
  globalHandlersIntegration: () => ({ name: 'GlobalHandlers' }),
  linkedErrorsIntegration: () => ({ name: 'LinkedErrors' }),
}));

const { scrub, startErrorTracking } = await import('../src/lib/error-tracking');

const EMAIL = 'someone@example.test';
const JOURNAL = 'اليوم كتبتُ في يوميتي كلاماً خاصاً جداً';

describe('startErrorTracking', () => {
  beforeEach(() => init.mockClear());

  it.each(['', '   '])('starts nothing with an empty DSN (%j)', (dsn) => {
    expect(startErrorTracking(dsn)).toBe(false);
    expect(init).not.toHaveBeenCalled();
  });

  it('starts with no default integration, no breadcrumbs, no personal data and the scrubber', () => {
    expect(startErrorTracking(' https://publickey@ingest.example.invalid/1 ')).toBe(true);
    expect(init).toHaveBeenCalledOnce();
    const options = init.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(options.dsn).toBe('https://publickey@ingest.example.invalid/1');
    expect(options.sendDefaultPii).toBe(false);
    expect(options.defaultIntegrations).toBe(false);
    expect(options.maxBreadcrumbs).toBe(0);
    expect(options.beforeSend).toBe(scrub);
    expect((options.integrations as { name: string }[]).map((i) => i.name)).toEqual(['GlobalHandlers', 'LinkedErrors', 'Dedupe']);
    expect(options).not.toHaveProperty('tracesSampleRate');
  });
});

describe('scrub', () => {
  it('removes the sensitive fields', () => {
    const event = {
      type: undefined,
      request: {
        url: `https://app.example.test/day?code=abc#access_token=tok`,
        headers: { Authorization: 'Bearer tok', Cookie: 'yawmi_refresh=abc' },
        cookies: { yawmi_refresh: 'abc' },
        data: JOURNAL,
      },
      user: { id: 'u1', email: EMAIL, ip_address: '198.51.100.7' },
      breadcrumbs: [{ message: JOURNAL }],
      extra: { body: JOURNAL },
      tags: { who: EMAIL },
      message: JOURNAL,
      exception: {
        values: [
          {
            type: 'TypeError',
            value: `failed for ${EMAIL}: ${JOURNAL}`,
            stacktrace: {
              frames: [
                {
                  function: 'save',
                  filename: 'https://app.example.test/assets/index.js?token=tok#frag',
                  abs_path: 'https://app.example.test/assets/index.js?token=tok',
                  vars: { text: JOURNAL },
                },
              ],
            },
          },
        ],
      },
      contexts: { note: { text: `contact ${EMAIL}` } },
    } as unknown as ErrorEvent;

    const clean = scrub(event) as unknown as Record<string, unknown>;
    for (const key of ['request', 'user', 'breadcrumbs', 'extra', 'tags', 'message']) expect(clean).not.toHaveProperty(key);
    const [value] = (clean.exception as { values: Record<string, unknown>[] }).values;
    expect(value?.type).toBe('TypeError');
    expect(value).not.toHaveProperty('value');
    const [frame] = (value?.stacktrace as { frames: Record<string, unknown>[] }).frames;
    expect(frame).not.toHaveProperty('vars');
    expect(frame?.filename).toBe('https://app.example.test/assets/index.js');
    expect(frame?.abs_path).toBe('https://app.example.test/assets/index.js');
    expect((clean.contexts as { note: { text: string } }).note.text).toBe('contact [email]');
    const text = JSON.stringify(clean);
    for (const secret of [EMAIL, JOURNAL, 'Bearer', 'tok', 'abc', '198.51.100.7']) expect(text).not.toContain(secret);
  });
});

const sentryModules = async (dsn: string): Promise<{ chunks: number; sentry: string[] }> => {
  const webRoot = resolve(import.meta.dirname, '..');
  vi.stubEnv('VITE_ERROR_DSN', dsn);
  try {
    const output = await build({
      root: webRoot,
      configFile: resolve(webRoot, 'vite.config.ts'),
      logLevel: 'silent',
      build: { outDir: resolve(webRoot, 'node_modules', '.cache', 'error-tracking-test'), emptyOutDir: true, write: false },
    });
    const outputs = (Array.isArray(output) ? output : [output]) as { output: { type: string; fileName: string; moduleIds?: string[] }[] }[];
    const chunks = outputs.flatMap((o) => o.output).filter((item) => item.type === 'chunk');
    const sentry = chunks.flatMap((c) => (c.moduleIds ?? []).filter((id) => id.includes('@sentry') || id.includes('error-tracking')).map((id) => `${c.fileName}: ${id}`));
    return { chunks: chunks.length, sentry };
  } finally {
    vi.unstubAllEnvs();
  }
};

describe('the build', () => {
  it('without VITE_ERROR_DSN carries no Sentry code in any chunk', async () => {
    const { chunks, sentry } = await sentryModules('');
    expect(chunks).toBeGreaterThan(5);
    expect(sentry).toEqual([]);
  }, 120_000);

  it('with VITE_ERROR_DSN carries it (the check above can see it)', async () => {
    const { sentry } = await sentryModules('https://publickey@ingest.example.invalid/1');
    expect(sentry.length).toBeGreaterThan(0);
  }, 120_000);
});
