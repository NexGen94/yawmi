// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { render, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readAllPages, RETRIES_AFTER_429, RETRY_AFTER_429_MS } from '../../src/api/pages';
import { HttpError } from '../../src/api/unwrap';
import { useBreathSessions } from '../../src/breath/data';
import { useFocusSessions } from '../../src/focus/data';
import { useGoalTasks } from '../../src/goals/tasks';
import { useTasks } from '../../src/tasks/useTasks';
import { clearOutbox, closeDb } from '../../src/sync/outbox';
import { json, stubServer } from '../helpers/ai-fixtures';

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await clearOutbox();
});

const task = (id: string) => ({ id, goal_ref: null, title: `مهمة ${id}`, due_day: null, done_at: null, position: 0, archived: false });

describe('readAllPages', () => {
  it('follows next_cursor to the end and sends no limit', async () => {
    const seen: (string | undefined)[] = [];
    const pages = new Map<string | undefined, { items: number[]; next_cursor?: string | null }>([
      [undefined, { items: [1, 2], next_cursor: 'a' }],
      ['a', { items: [3], next_cursor: 'b' }],
      ['b', { items: [4], next_cursor: null }],
    ]);
    const all = await readAllPages<number>(async (cursor) => {
      seen.push(cursor);
      return pages.get(cursor)!;
    });
    expect(all).toEqual([1, 2, 3, 4]);
    expect(seen).toEqual([undefined, 'a', 'b']);
  });

  it('stops at once when the first page has no next_cursor', async () => {
    const fetchPage = vi.fn(async () => ({ items: [1] }));
    expect(await readAllPages<number>(fetchPage)).toEqual([1]);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('throws after maxPages instead of looping for ever', async () => {
    const fetchPage = vi.fn(async () => ({ items: [1], next_cursor: 'again' }));
    await expect(readAllPages<number>(fetchPage, 3)).rejects.toThrow(/3 pages/);
    expect(fetchPage).toHaveBeenCalledTimes(3);
  });

  it('asks again for a page that got 429, with the same cursor, after a pause', async () => {
    vi.useFakeTimers();
    let second = 0;
    const calls: (string | undefined)[] = [];
    const read = readAllPages<number>(async (cursor) => {
      calls.push(cursor);
      if (cursor === undefined) return { items: [1], next_cursor: 'c2' };
      second += 1;
      if (second === 1) throw new HttpError(429);
      return { items: [2], next_cursor: null };
    });
    await vi.advanceTimersByTimeAsync(RETRY_AFTER_429_MS);
    expect(await read).toEqual([1, 2]);
    expect(calls).toEqual([undefined, 'c2', 'c2']);
  });

  it('gives up after the retries: the read fails, with no further request', async () => {
    vi.useFakeTimers();
    const fetchPage = vi.fn(async (cursor?: string) => {
      if (cursor === undefined) return { items: [1], next_cursor: 'c2' };
      throw new HttpError(429);
    });
    const read = readAllPages<number>(fetchPage);
    const settled = read.then(
      () => 'ok',
      (e: unknown) => e,
    );
    await vi.advanceTimersByTimeAsync(RETRY_AFTER_429_MS * (RETRIES_AFTER_429 + 1));
    const error = await settled;
    expect(error).toBeInstanceOf(HttpError);
    expect(fetchPage).toHaveBeenCalledTimes(1 + 1 + RETRIES_AFTER_429); // page 1, then page 2 four times
  });

  it('does not retry any other failure', async () => {
    const fetchPage = vi.fn(async () => {
      throw new HttpError(500);
    });
    await expect(readAllPages<number>(fetchPage)).rejects.toBeInstanceOf(HttpError);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });
});

describe('readAllPages and an AbortSignal', () => {
  it('hands the signal to every page request', async () => {
    const controller = new AbortController();
    const seen: (AbortSignal | undefined)[] = [];
    await readAllPages<number>(
      async (cursor, signal) => {
        seen.push(signal);
        return cursor === undefined ? { items: [1], next_cursor: 'a' } : { items: [2], next_cursor: null };
      },
      1000,
      controller.signal,
    );
    expect(seen).toEqual([controller.signal, controller.signal]);
  });

  it('asks for no page at all when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchPage = vi.fn(async () => ({ items: [1] }));
    await expect(readAllPages<number>(fetchPage, 1000, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it('asks for no further page once the signal aborts, and fails with the reason', async () => {
    const controller = new AbortController();
    const fetchPage = vi.fn(async (cursor?: string) => {
      if (cursor === undefined) {
        controller.abort(new DOMException('left the page', 'AbortError'));
        return { items: [1], next_cursor: 'c2' };
      }
      return { items: [2], next_cursor: null };
    });
    await expect(readAllPages<number>(fetchPage, 1000, controller.signal)).rejects.toMatchObject({ message: 'left the page' });
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('does not ask again after a 429 when the signal aborted during the wait', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const fetchPage = vi.fn(async () => {
      throw new HttpError(429);
    });
    const settled = readAllPages<number>(fetchPage, 1000, controller.signal).then(
      () => 'ok',
      (e: unknown) => e,
    );
    await vi.advanceTimersByTimeAsync(RETRY_AFTER_429_MS / 2);
    controller.abort();
    await vi.advanceTimersByTimeAsync(RETRY_AFTER_429_MS * (RETRIES_AFTER_429 + 1));
    expect(await settled).toMatchObject({ name: 'AbortError' });
    expect(fetchPage).toHaveBeenCalledTimes(1); // the first request only: the pause ended the read
  });

  it('works as before without a signal', async () => {
    expect(await readAllPages<number>(async () => ({ items: [7] }))).toEqual([7]);
  });
});

function Probe(props: { read: () => { length: number } | undefined }) {
  const items = props.read();
  return <p data-testid="n">{items === undefined ? 'none' : String(items.length)}</p>;
}

const twoPages = (path: string, make: (id: string) => unknown) => ({
  [`GET ${path}`]: (call: { search: string }) =>
    new URL(call.search, 'http://x').searchParams.get('cursor') === 'next'
      ? json({ items: [make('3')], next_cursor: null })
      : json({ items: [make('1'), make('2')], next_cursor: 'next' }),
});

describe('a paged list that is left stops reading', () => {
  const holdFirstPage = (path: string, make: (id: string) => unknown) => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const routes = {
      [`GET ${path}`]: (call: { search: string }) =>
        new URL(call.search, 'http://x').searchParams.get('cursor') === 'next'
          ? json({ items: [make('3')], next_cursor: null })
          : gate.then(() => json({ items: [make('1'), make('2')], next_cursor: 'next' })),
    };
    return { routes, release };
  };
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 50));

  it('GET /v1/tasks: no second page after the page was left', async () => {
    const held = holdFirstPage('/v1/tasks', task);
    const server = stubServer(held.routes);
    const view = render(<Probe read={() => useTasks().items} />);
    await waitFor(() => expect(server.of('GET', '/v1/tasks')).toHaveLength(1));
    view.unmount();
    await settle(); // the page's cleanup (the abort) runs a tick after the unmount
    held.release();
    await settle();
    expect(server.of('GET', '/v1/tasks')).toHaveLength(1);
  });

  it('GET /v1/goals/{ref}/tasks: no second page after the page was left', async () => {
    const held = holdFirstPage('/v1/goals/O1/tasks', task);
    const server = stubServer(held.routes);
    const view = render(<Probe read={() => useGoalTasks('O1').items} />);
    await waitFor(() => expect(server.of('GET', '/v1/goals/O1/tasks')).toHaveLength(1));
    view.unmount();
    await settle(); // the page's cleanup (the abort) runs a tick after the unmount
    held.release();
    await settle();
    expect(server.of('GET', '/v1/goals/O1/tasks')).toHaveLength(1);
  });

  it('GET /v1/focus/sessions: no second page after the page was left', async () => {
    const session = (id: string) => ({ id, day: '2026-11-10', started_at: '2026-11-10T08:00:00Z', ended_at: null, planned_minutes: 25, actual_minutes: 25, goal_ref: null, habit_code: null, focus_rating: null, next_step: null });
    const held = holdFirstPage('/v1/focus/sessions', session);
    const server = stubServer(held.routes);
    const view = render(<Probe read={() => useFocusSessions('2026-11-10').sessions} />);
    await waitFor(() => expect(server.of('GET', '/v1/focus/sessions')).toHaveLength(1));
    view.unmount();
    await settle(); // the page's cleanup (the abort) runs a tick after the unmount
    held.release();
    await settle();
    expect(server.of('GET', '/v1/focus/sessions')).toHaveLength(1);
  });

  it('GET /v1/breath/sessions: no second page after the page was left', async () => {
    const session = (id: string) => ({ id, day: '2026-11-10', started_at: '2026-11-10T08:00:00Z', ended_at: null, pattern: 'calm', breaths_per_min: null, duration_seconds: 300, completed: true, feeling: null, kind: 'breath' });
    const held = holdFirstPage('/v1/breath/sessions', session);
    const server = stubServer(held.routes);
    const view = render(<Probe read={() => useBreathSessions('2026-11-10').data} />);
    await waitFor(() => expect(server.of('GET', '/v1/breath/sessions')).toHaveLength(1));
    view.unmount();
    await settle(); // the page's cleanup (the abort) runs a tick after the unmount
    held.release();
    await settle();
    expect(server.of('GET', '/v1/breath/sessions')).toHaveLength(1);
  });
});

describe('the four paged lists show every page', () => {
  it('GET /v1/tasks (useTasks)', async () => {
    const server = stubServer(twoPages('/v1/tasks', task));
    const view = render(<Probe read={() => useTasks().items} />);
    await waitFor(() => expect(view.getByTestId('n').textContent).toBe('3'));
    const calls = server.of('GET', '/v1/tasks');
    expect(calls).toHaveLength(2);
    expect(calls[1]?.search).toContain('cursor=next');
    expect(calls[0]?.search).not.toContain('limit');
  });

  it('GET /v1/goals/{ref}/tasks (useGoalTasks)', async () => {
    const server = stubServer(twoPages('/v1/goals/O1/tasks', task));
    const view = render(<Probe read={() => useGoalTasks('O1').items} />);
    await waitFor(() => expect(view.getByTestId('n').textContent).toBe('3'));
    expect(server.of('GET', '/v1/goals/O1/tasks')[1]?.search).toContain('cursor=next');
  });

  it('GET /v1/focus/sessions (useFocusSessions)', async () => {
    const session = (id: string) => ({ id, day: '2026-11-10', started_at: '2026-11-10T08:00:00Z', ended_at: null, planned_minutes: 25, actual_minutes: 25, goal_ref: null, habit_code: null, focus_rating: null, next_step: null });
    const server = stubServer(twoPages('/v1/focus/sessions', session));
    const view = render(<Probe read={() => useFocusSessions('2026-11-10').sessions} />);
    await waitFor(() => expect(view.getByTestId('n').textContent).toBe('3'));
    expect(server.of('GET', '/v1/focus/sessions')[1]?.search).toContain('cursor=next');
  });

  it('GET /v1/breath/sessions (useBreathSessions) keeps the kind filter on every page', async () => {
    const session = (id: string) => ({ id, day: '2026-11-10', started_at: '2026-11-10T08:00:00Z', ended_at: null, pattern: 'calm', breaths_per_min: null, duration_seconds: 300, completed: true, feeling: null, kind: 'breath' });
    const server = stubServer(twoPages('/v1/breath/sessions', session));
    const view = render(<Probe read={() => useBreathSessions('2026-11-10').data} />);
    await waitFor(() => expect(view.getByTestId('n').textContent).toBe('3'));
    const calls = server.of('GET', '/v1/breath/sessions');
    expect(calls).toHaveLength(2);
    expect(calls.every((c) => c.search.includes('kind=breath'))).toBe(true);
    expect(calls[1]?.search).toContain('cursor=next');
  });
});
