// @vitest-environment happy-dom
// The minutes of breathing and meditation in the strip are read for the week up to the day shown: when the day turns
// (the page stays open past midnight), the week is read again up to the new day, not kept from the day before.
import 'fake-indexeddb/auto';

import { render, screen, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { closeDb } from '../src/sync/outbox';
import { loadScope } from '../src/sync/scope';
import { useMindfulWeek } from '../src/pages/home/useStripData';
import type { Day } from '../src/domain/types';

let fetchMock: ReturnType<typeof vi.fn>;

const json = (body: unknown): Response =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

const session = (day: string, seconds: number) => ({
  id: `s-${day}`,
  kind: 'breath',
  pattern: 'calm',
  day,
  completed: true,
  duration_seconds: seconds,
});

function Probe({ day }: { day: Day }) {
  const { data } = useMindfulWeek(day, 'sat');
  return <p>{data === undefined ? '…' : `${day}: ${data.breath}`}</p>;
}

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const to = new URL((input as Request).url).searchParams.get('to');
    const items = [session('2026-11-08', 300), ...(to === '2026-11-10' ? [session('2026-11-10', 120)] : [])];
    return json({ items, next_cursor: null });
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  closeDb();
  vi.unstubAllGlobals();
  localStorage.clear();
  loadScope();
});

it('reads the week again up to the new day when the day turns within the same week', async () => {
  const { rerender } = render(<Probe day="2026-11-09" />);
  await screen.findByText('2026-11-09: 5', undefined, { timeout: 1500 });
  rerender(<Probe day="2026-11-10" />);
  await screen.findByText('2026-11-10: 7', undefined, { timeout: 1500 });
  await waitFor(() => {
    const asked = fetchMock.mock.calls.map(([input]) => new URL((input as Request).url).searchParams.get('to'));
    expect(asked).toEqual(['2026-11-09', '2026-11-10']);
  });
});
