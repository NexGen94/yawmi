// @vitest-environment happy-dom
// V3-03 review: the dated cached-error state of StateFrame («تعذّر التحديث · آخر نسخة 14:05») needs a caller. useQuery
// keeps the time of the data it last showed through a failed refresh, and reads it from the saved copy offline, so a page
// can keep its content and say how old it is.
import 'fake-indexeddb/auto';

import { fireEvent, render, screen } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { useRef } from 'preact/hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { scopeTicket, writeCache } from '../../src/data/cache';
import { useQuery } from '../../src/data/query';
import { closeDb } from '../../src/sync/outbox';
import { StateFrame } from '../../src/ui/StateFrame';

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T11:05:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  closeDb();
});

let mode: 'ok' | 'server' | 'network' = 'ok';

/** A page the way tasks/index.tsx draws it: the last good data is kept by the page, the frame gets the failure as
 *  `error` over a stale copy, with the time the hook kept. */
function Page({ queryKey }: { queryKey: string }) {
  const query = useQuery<string[]>(queryKey, async () => {
    if (mode === 'server') throw Object.assign(new Error('HTTP 500'), { status: 500 });
    if (mode === 'network') throw new TypeError('Failed to fetch');
    return ['مهمة أولى'];
  });
  const good = useRef<string[] | undefined>(undefined);
  if (query.data !== undefined) good.current = query.data;
  const failed = query.state === 'error' && good.current !== undefined;
  return (
    <>
      <button type="button" onClick={query.reload}>
        تحديث
      </button>
      <span data-testid="cached-at">{query.cachedAt ?? ''}</span>
      <StateFrame
        state={failed ? 'error' : query.state}
        stale={query.stale || failed}
        cachedAt={query.cachedAt}
        emptyText="لا شيء"
        onRetry={query.reload}
      >
        <ul>{(good.current ?? []).map((item) => <li key={item}>{item}</li>)}</ul>
      </StateFrame>
    </>
  );
}

describe('useQuery().cachedAt', () => {
  it('a good load, then a failed retry: the content stays, the time is the one of the good load, and the banner says so', async () => {
    mode = 'ok';
    render(<Page queryKey="cached-at-1" />);
    expect(await screen.findByText('مهمة أولى')).toBeTruthy();
    expect(screen.getByTestId('cached-at').textContent).toBe('2026-12-15T11:05:00.000Z');
    // later, the server fails on the retry
    vi.setSystemTime(new Date('2026-12-15T13:30:00Z'));
    mode = 'server';
    fireEvent.click(screen.getByRole('button', { name: 'تحديث' }));
    const banner = await screen.findByRole('alert');
    expect(screen.getByText('مهمة أولى')).toBeTruthy();
    // 11:05 UTC is 14:05 in the person's zone: the time of the good load, not of the failure (16:30)
    expect(banner.textContent).toContain('آخر نسخة 14:05');
    expect(banner.textContent).not.toContain('16:30');
    expect(screen.getByTestId('cached-at').textContent).toBe('2026-12-15T11:05:00.000Z');
    // «إعادة المحاولة» asks again and, when it answers, the banner goes and the time is the new one
    vi.setSystemTime(new Date('2026-12-15T13:31:00Z'));
    mode = 'ok';
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    await vi.waitFor(() => expect(screen.getByTestId('cached-at').textContent).toMatch(/^2026-12-15T13:31:00\.\d{3}Z$/));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('offline, the time is when the saved copy was saved, not now', async () => {
    mode = 'network';
    vi.setSystemTime(new Date('2026-12-10T08:00:00Z'));
    await writeCache('cached-at-2', ['نسخة قديمة'], scopeTicket());
    vi.setSystemTime(new Date('2026-12-15T13:30:00Z'));
    render(<Page queryKey="cached-at-2" />);
    await vi.waitFor(() => expect(screen.getByTestId('cached-at').textContent).toBe('2026-12-10T08:00:00.000Z'));
  });

  it('with no saved copy and no answer there is no time to show', async () => {
    mode = 'network';
    render(<Page queryKey="cached-at-3" />);
    await vi.waitFor(() => expect(screen.getByTestId('cached-at').textContent).toBe(''));
    expect(screen.queryByText(/آخر نسخة/)).toBeNull();
  });
});
