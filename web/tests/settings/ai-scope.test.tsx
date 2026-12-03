// @vitest-environment happy-dom
// SEC-5 round 6 (isolation review of 9e4ca9f, MUST): the AI settings change the consent and the visible
// memory of one person, and the memory takes text the person typed. A page that outlived its person (held:
// the session ended here or another tab moved the person; or the person changed in this tab while the page
// still stood) must change nothing for the next person: no request, no refresh, no reply laid into its list.
// The real hooks and the real scope; only `fetch` is stubbed.
import 'fake-indexeddb/auto';

import { act, renderHook, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { useConsent, useMemory } from '../../src/settings/aiData';
import { closeDb } from '../../src/sync/outbox';
import { endScope, loadScope, setCurrentUser } from '../../src/sync/scope';
import { consent, json, stubServer, type Handler, type MemoryItem } from '../helpers/ai-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

const FAILED = 'تعذّر الحفظ؛ يمكن المحاولة ثانية';
const ITEM: MemoryItem = { id: '0193a000-0000-7000-8000-0000000000a1', kind: 'rule', text: 'قاعدة أ', active: true, created_at: '2026-12-03T00:00:00Z' } as MemoryItem;
const NEW_ITEM: MemoryItem = { ...ITEM, id: '0193a000-0000-7000-8000-0000000000a2', kind: 'note', text: 'نص أ' } as MemoryItem;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
});

afterEach(() => {
  closeDb();
  clearAccessToken();
  localStorage.clear();
  loadScope();
  vi.unstubAllGlobals();
});

function serve(over: Record<string, Handler> = {}) {
  return stubServer({
    'GET /v1/ai/memory': () => json({ items: [ITEM], attached: { mission: false, vision: false } }),
    'GET /v1/ai/consent': () => json(consent({ granted: true })),
    'POST /v1/ai/memory': () => json(NEW_ITEM),
    [`PATCH /v1/ai/memory/${ITEM.id}`]: () => json({ ...ITEM, active: false }),
    [`DELETE /v1/ai/memory/${ITEM.id}`]: () => new Response(null, { status: 204 }),
    'DELETE /v1/ai/memory': () => new Response(null, { status: 204 }),
    'PUT /v1/ai/consent': () => json(consent({ granted: true, personal_text: true })),
    'DELETE /v1/ai/consent': () => json(consent({ granted: false })),
    ...over,
  });
}

/** The shared cookie is B's: any refresh hands out B's token. */
const cookieOfB: Record<string, Handler> = { 'POST /v1/auth/refresh': () => json({ access_token: tokenFor(USER_B) }) };

const writes = (s: ReturnType<typeof serve>) => s.calls.filter((c) => c.method !== 'GET' && !c.path.startsWith('/v1/auth/'));
const refreshes = (s: ReturnType<typeof serve>) => s.of('POST', '/v1/auth/refresh').length;

async function loadedMemory() {
  const view = renderHook(() => useMemory());
  await waitFor(() => expect(view.result.current.loaded).toBe(true));
  return view;
}

async function loadedConsent() {
  const view = renderHook(() => useConsent());
  await waitFor(() => expect(view.result.current.data).toBeDefined());
  return view;
}

/** Every change the memory offers, and the words it answers with when it did not happen. */
const memoryChanges = (m: () => ReturnType<typeof useMemory>): [string, () => Promise<string | null>][] => [
  ['add', () => m().add('note', 'نص أ')],
  ['setActive', () => m().setActive(ITEM, false)],
  ['remove', () => m().remove(ITEM)],
  ['reset', () => m().reset()],
];

describe('the memory of a page that outlived its person', () => {
  it('after the person changed in this tab (B signed in over the page), no change is sent at all', async () => {
    const s = serve();
    const view = await loadedMemory();

    await act(async () => {
      setCurrentUser(USER_B);
      setAccessToken(tokenFor(USER_B));
    });

    for (const [name, change] of memoryChanges(() => view.result.current)) {
      expect(await change(), name).toBe(FAILED);
    }
    expect(writes(s)).toEqual([]);
  });

  it('a held page (its own session ended) sends nothing and asks no refresh', async () => {
    const s = serve(cookieOfB);
    const view = await loadedMemory();
    await act(async () => endScope());
    clearAccessToken();

    for (const [name, change] of memoryChanges(() => view.result.current)) {
      expect(await change(), name).toBe(FAILED);
    }

    expect(writes(s)).toEqual([]);
    expect(refreshes(s)).toBe(0);
  });

  it("a 401 whose refresh brings B's token sends no second request: the note is not put under B's account", async () => {
    let posts = 0;
    const s = serve({
      ...cookieOfB,
      'POST /v1/ai/memory': () => {
        posts += 1;
        return posts === 1 ? json({ detail: 'expired' }, 401) : json(NEW_ITEM);
      },
    });
    const view = await loadedMemory();

    expect(await view.result.current.add('note', 'نص أ')).not.toBeNull(); // the words are the generic ones of a refused call

    expect(s.of('POST', '/v1/ai/memory')).toHaveLength(1);
    expect(refreshes(s)).toBe(1);
  });

  it("a reply that arrives after the person changed is not laid into the page's list", async () => {
    let reply!: (response: Response) => void;
    const gate = new Promise<Response>((resolve) => (reply = resolve));
    const s = serve({ 'POST /v1/ai/memory': () => gate });
    const view = await loadedMemory();

    const pending = view.result.current.add('note', 'نص أ');
    await waitFor(() => expect(s.of('POST', '/v1/ai/memory')).toHaveLength(1));
    await act(async () => setCurrentUser(USER_B));
    await act(async () => {
      reply(json(NEW_ITEM));
      await gate;
    });

    expect(await pending).toBe(FAILED);
    expect(view.result.current.items).toEqual([ITEM]);
  });

  it('control: with the person still in force a change goes out and the list follows it', async () => {
    const s = serve();
    const view = await loadedMemory();

    let answer: string | null = FAILED;
    await act(async () => {
      answer = await view.result.current.add('note', 'نص أ');
    });

    expect(answer).toBeNull();
    expect(s.of('POST', '/v1/ai/memory')).toHaveLength(1);
    expect(view.result.current.items).toHaveLength(2);
  });
});

describe('the consent of a page that outlived its person', () => {
  it('after the person changed in this tab, «grant» and «withdraw» send nothing', async () => {
    const s = serve();
    const view = await loadedConsent();

    await act(async () => {
      setCurrentUser(USER_B);
      setAccessToken(tokenFor(USER_B));
    });

    expect(await view.result.current.grant(true)).toBe(FAILED);
    expect(await view.result.current.withdraw()).toBe(FAILED);
    expect(writes(s)).toEqual([]);
  });

  it('a held page sends no consent and asks no refresh', async () => {
    const s = serve(cookieOfB);
    const view = await loadedConsent();
    await act(async () => endScope());
    clearAccessToken();

    expect(await view.result.current.grant(true)).toBe(FAILED);
    expect(await view.result.current.withdraw()).toBe(FAILED);

    expect(writes(s)).toEqual([]);
    expect(refreshes(s)).toBe(0);
  });

  it('control: with the person still in force the consent is put and the page shows it', async () => {
    const s = serve();
    const view = await loadedConsent();

    let answer: string | null = FAILED;
    await act(async () => {
      answer = await view.result.current.grant(true);
    });

    expect(answer).toBeNull();
    expect(s.of('PUT', '/v1/ai/consent')).toHaveLength(1);
    expect(view.result.current.data?.personal_text).toBe(true);
  });
});
