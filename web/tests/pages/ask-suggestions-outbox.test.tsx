// @vitest-environment happy-dom
// V3-10A fix round 1, item 4, with the real outbox: a habit ticked on this device and not sent yet is in the count of
// the suggestions, and the line says so (the answer reads only what reached the server).
import 'fake-indexeddb/auto';

import { act, render, screen, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useHabitsToday } from '../../src/habits/useHabitsToday';
import { userToday } from '../../src/lib/today';
import { Suggestions } from '../../src/pages/ask/Suggestions';
import { closeDb } from '../../src/sync/outbox';
import { json, settings, stubServer } from '../helpers/ai-fixtures';
import { due, habit, todayOut } from '../helpers/today-fixtures';

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(), // nothing is sent: the tick stays in the outbox
}));

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
});

afterEach(() => {
  closeDb();
  vi.unstubAllGlobals();
});

let tick: (code: string) => Promise<void> = async () => undefined;
function Ticker() {
  tick = useHabitsToday().tick;
  return null;
}

it('a tick still in the outbox is counted and labelled', async () => {
  const habits = [habit('walk', 'المشي'), habit('read', 'القراءة')];
  stubServer({
    'GET /v1/settings': () => json(settings()),
    'GET /v1/today': () => json(todayOut(habits, { day: userToday(), habits_due: habits.map(due) })),
    'GET /v1/habits': () => json(habits),
    'GET /v1/habit-logs': () => json({ logs: [] }),
    'GET /v1/goals': () => json({ outcomes: [], milestones: [], cards: [], cycles: [] }),
  });
  render(
    <>
      <Ticker />
      <Suggestions disabled={false} range="7d" onAsk={() => undefined} />
    </>,
  );
  const list = await screen.findByRole('list', { name: 'مقترحات من بيانات اليوم' });
  await waitFor(() => expect(list.textContent).toContain('عادات اليوم: 0 من 2 منجزة'));
  expect(list.textContent).not.toContain('لم يُرسل');
  await act(async () => tick('walk'));
  await waitFor(() => expect(list.textContent).toContain('عادات اليوم: 1 من 2 منجزة، منها ما لم يُرسل بعد'));
});
