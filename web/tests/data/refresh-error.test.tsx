// @vitest-environment happy-dom
// R-handover M-5: a refresh that fails for a passing reason (no answer in time, a 5xx, another tab
// holding the lock) throws `RefreshError`. Nothing that a screen awaits may let it escape: the AI
// call, the settings save and a page reading each turn it into a state the screen can show.
import 'fake-indexeddb/auto';

import { render, screen } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { h } from 'preact';
import { useEffect } from 'preact/hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { callAi } from '../../src/ai/useAi';
import { RefreshError, Unauthorized } from '../../src/api/auth';
import { scopeTicket, writeCache } from '../../src/data/cache';
import { useQuery } from '../../src/data/query';
import { useSettings } from '../../src/settings/data';
import { closeDb } from '../../src/sync/outbox';

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
});

afterEach(() => {
  closeDb();
  vi.unstubAllGlobals();
});

describe('callAi', () => {
  it('a RefreshError becomes «unavailable», never a rejection that leaves the button stuck', async () => {
    const result = await callAi(() => Promise.reject(new RefreshError('refresh failed: HTTP 503', 503)));
    expect(result.kind).toBe('unavailable');
  });

  it('a refresh with no answer in time becomes «unavailable» too', async () => {
    const result = await callAi(() => Promise.reject(new RefreshError('refresh: no answer in time')));
    expect(result.kind).toBe('unavailable');
  });
});

function SaveHarness(props: { onResult(result: unknown): void }) {
  const settings = useSettings();
  useEffect(() => {
    settings.save({ ai_lines: 1 }).then(props.onResult, (error: unknown) => props.onResult({ threw: error }));
    // once
  }, []);
  return null;
}

describe('useSettings().save', () => {
  it.each([
    ['RefreshError', () => new RefreshError('refresh failed: HTTP 502', 502)],
    ['Unauthorized', () => new Unauthorized()],
  ])('answers false on a %s, as its contract says («Never throws»)', async (_name, make) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const request = input as Request;
        if (request.method === 'PATCH') throw make();
        return new Response(JSON.stringify({ detail: 'x' }), { status: 500 });
      }),
    );
    const onResult = vi.fn();
    render(h(SaveHarness, { onResult }));
    await vi.waitFor(() => expect(onResult).toHaveBeenCalled());
    expect(onResult).toHaveBeenCalledWith(false);
  });
});

function QueryHarness(props: { queryKey: string; fetcher: () => Promise<unknown> }) {
  const { data, state, stale } = useQuery(props.queryKey, props.fetcher);
  return h(
    'div',
    null,
    h('p', { 'data-testid': 'state' }, state),
    h('p', { 'data-testid': 'stale' }, String(stale)),
    h('p', { 'data-testid': 'data' }, data === undefined ? '' : JSON.stringify(data)),
  );
}

describe('useQuery', () => {
  it('a RefreshError keeps the saved copy on screen, like a dropped connection', async () => {
    await writeCache('refresh-key', { words: 'نسخة سابقة' }, scopeTicket());
    render(h(QueryHarness, { queryKey: 'refresh-key', fetcher: () => Promise.reject(new RefreshError('refresh failed: HTTP 503', 503)) }));
    await screen.findByText('offline');
    expect(screen.getByTestId('stale').textContent).toBe('true');
    expect(screen.getByTestId('data').textContent).toBe(JSON.stringify({ words: 'نسخة سابقة' }));
  });
});
