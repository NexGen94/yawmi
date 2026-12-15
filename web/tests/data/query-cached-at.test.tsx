// @vitest-environment happy-dom
// V3-03 review: the dated cached-error state of StateFrame («تعذّر التحديث · آخر نسخة 14:05») needs a caller. useQuery
// keeps the time of the data it last showed through a failed refresh, and reads it from the saved copy offline, so a page
// can keep its content and say how old it is.
import 'fake-indexeddb/auto';

import { fireEvent, render, screen } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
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

let mode: 'ok' | 'server' | 'network' | 'wait' = 'ok';
let release: (() => void) | null = null;

/** A page the way tasks/index.tsx draws it: `keepOnError` keeps the last good data (or the saved copy of a fresh visit)
 *  under a server failure, and the frame gets the failure as `error` over a stale copy, with the time the hook kept. */
function Page({ queryKey }: { queryKey: string }) {
  const query = useQuery<string[]>(
    queryKey,
    async () => {
      if (mode === 'wait') await new Promise<void>((resolve) => (release = resolve));
      if (mode === 'server') throw Object.assign(new Error('HTTP 500'), { status: 500 });
      if (mode === 'network') throw new TypeError('Failed to fetch');
      return ['مهمة أولى'];
    },
    { keepOnError: true },
  );
  return (
    <>
      <button type="button" onClick={query.reload}>
        تحديث
      </button>
      <span data-testid="cached-at">{query.cachedAt ?? ''}</span>
      <span data-testid="state">{`${query.state}${query.stale ? ' stale' : ''}`}</span>
      <StateFrame state={query.state} stale={query.stale} cachedAt={query.cachedAt} emptyText="لا شيء" onRetry={query.reload}>
        <h2>المهام</h2>
        <ul>{(query.data ?? []).map((item) => <li key={item}>{item}</li>)}</ul>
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

  it('with no saved copy and no answer there is no time to show: it waits for the offline answer first', async () => {
    mode = 'network';
    render(<Page queryKey="cached-at-3" />);
    // the answer has come: no copy, offline. Only then is the absence of a time a fact and not the state before it
    expect(await screen.findByText('لا نسخة محفوظة بعد')).toBeTruthy();
    expect(screen.getByTestId('state').textContent).toBe('offline');
    expect(screen.getByTestId('cached-at').textContent).toBe('');
    expect(screen.queryByText(/آخر نسخة/)).toBeNull();
  });

  it('a fresh visit that gets HTTP 500 shows the saved copy under the dated banner, and Retry brings the new answer', async () => {
    mode = 'server';
    vi.setSystemTime(new Date('2026-12-10T08:00:00Z'));
    await writeCache('cached-at-4', ['نسخة الأمس'], scopeTicket());
    vi.setSystemTime(new Date('2026-12-15T13:30:00Z'));
    render(<Page queryKey="cached-at-4" />);
    const banner = await screen.findByRole('alert');
    expect(screen.getByText('نسخة الأمس')).toBeTruthy();
    // 08:00 UTC is 11:00 in the person's zone: the time the copy was saved, not the time of the failure
    expect(banner.textContent).toContain('آخر نسخة 11:00');
    expect(screen.getByTestId('state').textContent).toBe('error stale');
    mode = 'ok';
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    expect(await screen.findByText('مهمة أولى')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('نسخة الأمس')).toBeNull();
  });

  it('a fresh visit that gets HTTP 500 with no saved copy shows the failure alone', async () => {
    mode = 'server';
    render(<Page queryKey="cached-at-5" />);
    expect(await screen.findByText('تعذّر التحميل')).toBeTruthy();
    expect(screen.getByTestId('state').textContent).toBe('error');
    expect(screen.queryByRole('heading', { name: 'المهام' })).toBeNull();
    expect(screen.getByTestId('cached-at').textContent).toBe('');
  });
});

describe('the focus around «إعادة المحاولة»', () => {
  it('after a good load and a failure, a retry that succeeds puts the focus on the heading of the content that came', async () => {
    mode = 'ok';
    render(<Page queryKey="cached-at-6" />);
    expect(await screen.findByText('مهمة أولى')).toBeTruthy();
    mode = 'server';
    fireEvent.click(screen.getByRole('button', { name: 'تحديث' }));
    await screen.findByRole('alert');
    const retry = screen.getByRole('button', { name: 'إعادة المحاولة' });
    retry.focus();
    mode = 'wait';
    fireEvent.click(retry);
    await vi.waitFor(() => expect(release).not.toBeNull());
    mode = 'ok';
    release?.();
    await vi.waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'المهام' })));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('when the retry fails again the focus goes to the retry button that is there then, not to <body>', async () => {
    mode = 'server';
    render(<Page queryKey="cached-at-7" />);
    const retry = await screen.findByRole('button', { name: 'إعادة المحاولة' });
    retry.focus();
    fireEvent.click(retry);
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'إعادة المحاولة' })).toBeTruthy());
    await vi.waitFor(() => expect(document.activeElement?.textContent).toContain('إعادة المحاولة'));
  });

  it('a person who went to another control is not pulled back', async () => {
    mode = 'ok';
    render(<Page queryKey="cached-at-8" />);
    await screen.findByText('مهمة أولى');
    mode = 'server';
    fireEvent.click(screen.getByRole('button', { name: 'تحديث' }));
    const retry = await screen.findByRole('button', { name: 'إعادة المحاولة' });
    mode = 'wait';
    fireEvent.click(retry);
    await vi.waitFor(() => expect(release).not.toBeNull());
    const other = screen.getByRole('button', { name: 'تحديث' });
    other.focus();
    mode = 'ok';
    release?.();
    await vi.waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(document.activeElement).toBe(other);
  });
});
