// @vitest-environment happy-dom
// SEC-7 R1b: `enablePush` is a chain (the permission prompt, the key, the subscription, the POST, and after a
// 409 `endpoint_taken` an unsubscribe, a new subscription and a second POST). The person it is for is decided
// at the click: a change of person while it waits must not register this browser's endpoint under B, nor send
// it with A's token after another tab moved to B.
import 'fake-indexeddb/auto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../src/api/auth';
import { enablePush, PushSetupError, pushTimeouts } from '../src/push/subscribe';
import { closeDb } from '../src/sync/outbox';
import { endScope, setCurrentUser } from '../src/sync/scope';
import { freshDevice } from './helpers/scope-fixtures';
import { tokenFor, USER_A, USER_B } from './helpers/tokens';

const SERVER_KEY = new Uint8Array(65).fill(7);
SERVER_KEY[0] = 4;
const b64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const KEY_URL = '/v1/push/vapid-public-key';
const SUBSCRIBE = '/v1/push/subscribe';
const OLD_ENDPOINT = 'https://web.push.apple.com/abc';
const NEW_ENDPOINT = 'https://web.push.apple.com/rotated';

interface Sent {
  url: string;
  auth: string | null;
}
let sent: Sent[];
let answerKey: () => Promise<Response>;
let answers: Response[];
let requestPermission: ReturnType<typeof vi.fn>;
let subscribe: ReturnType<typeof vi.fn>;
let unsubscribe: ReturnType<typeof vi.fn>;

const subscription = (endpoint: string) => ({
  endpoint,
  options: { applicationServerKey: SERVER_KEY.buffer },
  unsubscribe,
  toJSON: () => ({ endpoint, keys: { p256dh: 'P256', auth: 'AUTH' } }),
});
const posts = (): Sent[] => sent.filter((s) => s.url === SUBSCRIBE);
const becomeB = (): void => {
  setCurrentUser(USER_B);
  setAccessToken(tokenFor(USER_B));
};
const taken = (): Response =>
  new Response(JSON.stringify({ detail: 'x' }), {
    status: 409,
    headers: { 'Content-Type': 'application/json', 'X-Yawmi-Error': 'endpoint_taken' },
  });
const failure = (): Promise<unknown> =>
  enablePush().then(
    () => null,
    (error: unknown) => error,
  );

const savedUnsubscribeMs = pushTimeouts.unsubscribeMs;
beforeEach(() => {
  freshDevice();
  clearAccessToken();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  sent = [];
  answers = [];
  answerKey = async () => json({ key: b64url(SERVER_KEY) });
  requestPermission = vi.fn(async () => 'granted');
  unsubscribe = vi.fn(async () => true);
  subscribe = vi.fn(async () => subscription(NEW_ENDPOINT));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      sent.push({ url, auth: new Headers(init?.headers).get('Authorization') });
      return url === KEY_URL ? answerKey() : (answers.shift() ?? new Response(null, { status: 204 }));
    }),
  );
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(display-mode: standalone)' }));
  vi.stubGlobal('Notification', { requestPermission });
  vi.stubGlobal('PushManager', function PushManager() {});
  vi.stubGlobal('navigator', {
    serviceWorker: {
      ready: Promise.resolve({ pushManager: { getSubscription: async () => subscription(OLD_ENDPOINT), subscribe } }),
    },
  });
});
afterEach(() => {
  pushTimeouts.unsubscribeMs = savedUnsubscribeMs;
  clearAccessToken();
  closeDb();
  vi.unstubAllGlobals();
});

/** Holds the key request until `release` is called. */
function holdKey(): { release: () => void } {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  answerKey = async () => {
    await gate;
    return json({ key: b64url(SERVER_KEY) });
  };
  return { release };
}

describe('enablePush for a person who is no longer the one in force', () => {
  it("a switch to B in this tab while the key is read sends no POST: A's endpoint is not registered under B", async () => {
    const key = holdKey();
    const outcome = failure();
    await vi.waitFor(() => expect(sent.some((s) => s.url === KEY_URL)).toBe(true));
    becomeB();
    key.release();

    const error = await outcome;
    expect(posts().map((p) => p.auth)).toEqual([]);
    expect(error).toBeInstanceOf(PushSetupError);
  });

  it("a change written by another tab while the key is read sends no POST with A's token", async () => {
    const key = holdKey();
    const outcome = failure();
    await vi.waitFor(() => expect(sent.some((s) => s.url === KEY_URL)).toBe(true));
    localStorage.setItem('yawmi.user', USER_B);
    key.release();

    const error = await outcome;
    expect(posts().map((p) => p.auth)).toEqual([]);
    expect(error).toBeInstanceOf(PushSetupError);
  });

  it('a page that is held at the click does not even ask for the permission', async () => {
    endScope();

    const error = await failure();
    expect(requestPermission).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
    expect(error).toBeInstanceOf(PushSetupError);
  });

  it('a switch to B while the rotation unsubscribes sends no second POST', async () => {
    let release!: () => void;
    unsubscribe.mockImplementation(() => new Promise<boolean>((resolve) => (release = () => resolve(true))));
    pushTimeouts.unsubscribeMs = 5000;
    answers.push(taken());
    const outcome = failure();
    await vi.waitFor(() => expect(unsubscribe).toHaveBeenCalled());
    becomeB();
    release();

    const error = await outcome;
    expect(posts().map((p) => p.auth)).toEqual([`Bearer ${tokenFor(USER_A)}`]);
    expect(error).toBeInstanceOf(PushSetupError);
    expect(posts()[0]?.auth).toBe(`Bearer ${tokenFor(USER_A)}`);
  });

  it("control: with A in force the POST goes out once under A's token and the outcome is granted", async () => {
    expect(await enablePush()).toBe('granted');

    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.auth).toBe(`Bearer ${tokenFor(USER_A)}`);
  });
});
