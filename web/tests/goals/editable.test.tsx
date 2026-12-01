// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { act, renderHook, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readCache } from '../../src/data/cache';
import { goalsQueryKey } from '../../src/goals/data';
import { useEditableGoals } from '../../src/goals/editable';
import { useGoalChanges } from '../../src/goals/edits';
import { closeDb } from '../../src/sync/outbox';
import { type GoalsOut, goals } from '../helpers/goals-fixtures';

const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const named = (title: string): GoalsOut => ({ ...goals(), cards: [{ ...goals().cards[0]!, title }] });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  closeDb();
  vi.unstubAllGlobals();
});

const titleOf = (data: GoalsOut | undefined): string | undefined => data?.cards[0]?.title;

describe('useEditableGoals: the newest response always wins (M-5)', () => {
  it('a reload after an edit reaches the screen, not the copy the edit made', async () => {
    fetchMock.mockImplementation(async () => json(named('الأولى')));
    const { result } = renderHook(() => useEditableGoals());
    await waitFor(() => expect(titleOf(result.current.data)).toBe('الأولى'));
    act(() => result.current.replaceMilestone({ ...result.current.data!.milestones[0]!, title: 'معدّلة' }));
    expect(result.current.data?.milestones[0]?.title).toBe('معدّلة');
    fetchMock.mockImplementation(async () => json(named('الثانية')));
    act(() => result.current.reload());
    await waitFor(() => expect(titleOf(result.current.data)).toBe('الثانية'));
  });

  it('of two readings of the plan, the one asked for last stays, even when the first answers last', async () => {
    fetchMock.mockImplementation(async () => json(named('الأولى')));
    const { result } = renderHook(() => useEditableGoals());
    await waitFor(() => expect(titleOf(result.current.data)).toBe('الأولى'));

    let release: () => void = () => undefined;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(json(named('قديمة')));
        }),
    );
    fetchMock.mockImplementationOnce(async () => json(named('أحدث')));
    let slow: Promise<void> = Promise.resolve();
    act(() => {
      slow = result.current.refetch();
    });
    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(() => expect(titleOf(result.current.data)).toBe('أحدث'));
    await act(async () => {
      release();
      await slow;
    });
    expect(titleOf(result.current.data)).toBe('أحدث');
  });
});

describe('the saved copy follows what the screen shows (R-handover M-6)', () => {
  it('a refetch writes the plan it read to the saved copy, so /goals offline shows it', async () => {
    fetchMock.mockImplementation(async () => json(named('الأولى')));
    const { result } = renderHook(() => useEditableGoals());
    await waitFor(() => expect(titleOf(result.current.data)).toBe('الأولى'));
    fetchMock.mockImplementation(async () => json(named('بعد التعديل')));
    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(async () => expect(titleOf((await readCache<GoalsOut>(goalsQueryKey))?.value)).toBe('بعد التعديل'));
  });

  it('an edit laid over the plan is in the saved copy too', async () => {
    fetchMock.mockImplementation(async () => json(named('الأولى')));
    const { result } = renderHook(() => useEditableGoals());
    await waitFor(() => expect(titleOf(result.current.data)).toBe('الأولى'));
    act(() => result.current.replaceMilestone({ ...result.current.data!.milestones[0]!, title: 'معدّلة' }));
    await waitFor(async () =>
      expect((await readCache<GoalsOut>(goalsQueryKey))?.value.milestones[0]?.title).toBe('معدّلة'),
    );
  });
});

describe('useGoalChanges: a reload is newer than an earlier refresh (R-handover M-6)', () => {
  const change = (id: string) => ({
    id,
    target_kind: 'milestone',
    target_id: 'p',
    field: 'title',
    old_value: 'أ',
    new_value: 'ب',
    note: '',
    at: '2026-11-01T00:00:00Z',
    undone_at: null,
    undoable: true,
  });
  it('after refresh() then reload(), the rows of the reload are shown', async () => {
    fetchMock.mockImplementation(async () => json({ items: [change('first')] }));
    const { result } = renderHook(() => useGoalChanges());
    await waitFor(() => expect(result.current.items?.map((e) => e.id)).toEqual(['first']));
    fetchMock.mockImplementation(async () => json({ items: [change('refreshed')] }));
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.items?.map((e) => e.id)).toEqual(['refreshed']);
    fetchMock.mockImplementation(async () => json({ items: [change('reloaded')] }));
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.items?.map((e) => e.id)).toEqual(['reloaded']));
  });
});
