import { resolve } from 'node:path';
import type { ErrorEvent } from '@sentry/browser';
import { build } from 'vite';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// C-48: error tracking is off unless the build had VITE_ERROR_DSN, and what it sends holds the error's
// type and stack only: no request, user, breadcrumbs, message, query string or e-mail address.

const init = vi.hoisted(() => vi.fn());
const captureException = vi.hoisted(() => vi.fn());
vi.mock('@sentry/browser', () => ({
  init,
  captureException,
  dedupeIntegration: () => ({ name: 'Dedupe' }),
  globalHandlersIntegration: () => ({ name: 'GlobalHandlers' }),
  linkedErrorsIntegration: () => ({ name: 'LinkedErrors' }),
}));

const { report, scrub, startErrorTracking } = await import('../src/lib/error-tracking');
const { MAX_QUEUED, queueErrorsUntilLoaded } = await import('../src/lib/error-queue');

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
    expect(options.dataCollection).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
    });
    expect(options.defaultIntegrations).toBe(false);
    expect(options.maxBreadcrumbs).toBe(0);
    expect(options.beforeSend).toBe(scrub);
    expect((options.integrations as { name: string }[]).map((i) => i.name)).toEqual(['GlobalHandlers', 'LinkedErrors', 'Dedupe']);
    expect(options).not.toHaveProperty('tracesSampleRate');
  });
});

describe('report', () => {
  it('hands the error to the SDK and never throws', () => {
    captureException.mockClear();
    const error = new Error('x');
    report(error);
    expect(captureException).toHaveBeenCalledWith(error);
    captureException.mockImplementationOnce(() => {
      throw new Error('sdk');
    });
    expect(() => report(error)).not.toThrow();
  });
});

describe('queueErrorsUntilLoaded (the SDK loads on the first error)', () => {
  const errorEvent = (error: unknown): Event => Object.assign(new Event('error'), { error });
  const rejection = (reason: unknown): Event => Object.assign(new Event('unhandledrejection'), { reason });

  it('loads nothing while no error happens', () => {
    const load = vi.fn();
    queueErrorsUntilLoaded(new EventTarget(), 'dsn', load);
    expect(load).not.toHaveBeenCalled();
  });

  it('loads once on the first error, then reports the queued errors in order and steps aside', async () => {
    const target = new EventTarget();
    const reported: unknown[] = [];
    let resolve: (t: { startErrorTracking: (d: string) => boolean; report: (e: unknown) => void }) => void = () => {};
    const load = vi.fn(() => new Promise<{ startErrorTracking: (d: string) => boolean; report: (e: unknown) => void }>((r) => (resolve = r)));
    const start = vi.fn(() => true);
    queueErrorsUntilLoaded(target, 'the-dsn', load);

    const first = new Error('first');
    target.dispatchEvent(errorEvent(first));
    target.dispatchEvent(rejection('second'));
    expect(load).toHaveBeenCalledOnce();
    resolve({ startErrorTracking: start, report: (e) => reported.push(e) });
    await Promise.resolve();
    await Promise.resolve();
    expect(start).toHaveBeenCalledWith('the-dsn');
    expect(reported).toEqual([first, 'second']);

    target.dispatchEvent(errorEvent(new Error('later'))); // the SDK's own handlers take it from here
    await Promise.resolve();
    expect(reported).toHaveLength(2);
    expect(load).toHaveBeenCalledOnce();
  });

  it(`keeps at most ${MAX_QUEUED} errors before the SDK loads`, async () => {
    const target = new EventTarget();
    const reported: unknown[] = [];
    let resolve: (t: { startErrorTracking: () => boolean; report: (e: unknown) => void }) => void = () => {};
    queueErrorsUntilLoaded(target, 'dsn', () => new Promise((r) => (resolve = r)));
    for (let i = 0; i < MAX_QUEUED + 5; i += 1) target.dispatchEvent(errorEvent(i));
    resolve({ startErrorTracking: () => true, report: (e) => reported.push(e) });
    await Promise.resolve();
    await Promise.resolve();
    expect(reported).toEqual(Array.from({ length: MAX_QUEUED }, (_, i) => i));
  });

  it('a chunk that cannot load leaves the page as it was and stops listening', async () => {
    const target = new EventTarget();
    const load = vi.fn(() => Promise.reject(new Error('offline')));
    queueErrorsUntilLoaded(target, 'dsn', load);
    target.dispatchEvent(errorEvent(new Error('a')));
    await Promise.resolve();
    await Promise.resolve();
    target.dispatchEvent(errorEvent(new Error('b')));
    expect(load).toHaveBeenCalledOnce();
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

const sentryModules = async (dsn: string): Promise<{ chunks: number; sentry: string[]; files: string[] }> => {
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
    return { chunks: chunks.length, sentry, files: chunks.map((c) => c.fileName) };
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
    const { sentry, files } = await sentryModules('https://publickey@ingest.example.invalid/1');
    expect(sentry.length).toBeGreaterThan(0);
    // the one chunk scripts/check-budget.mjs leaves out of the first load, under the name it expects
    expect(files.filter((f) => /^assets\/error-tracking-[A-Za-z0-9_-]{8}\.js$/.test(f))).toHaveLength(1);
  }, 120_000);
});
