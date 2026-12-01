// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { cleanup, render, screen, within } from '@testing-library/preact';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { toDomainLogs } from '../src/data/pending';
import { strength } from '../src/domain/habits';
import { HabitRow } from '../src/habits/HabitRow';
import { habitSpecOf } from '../src/habits/spec';
import { strengthWords } from '../src/habits/strength-words';
import type { HabitTodayItem } from '../src/habits/useHabitsToday';
import HomePage from '../src/pages/home/index';
import { closeDb } from '../src/sync/outbox';
import { DAY, habit, NOON_RIYADH, READ, routeFetch, STORY_HABITS, STORY_LOGS, WAKE_1 } from './helpers/today-fixtures';

vi.mock('../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));
vi.mock('../src/push/subscribe', () => ({ setBadge: vi.fn(async () => undefined) }));

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const rowOf = (title: string): HTMLElement =>
  within(screen.getByRole('region', { name: 'العادات المستحقة' })).getByText(title).closest('li') as HTMLElement;

describe('home strength line (m1)', () => {
  it('shows one quiet line per row whose words equal strength() on the same logs the late list reads', async () => {
    // a habit with a long perfect run: a high strength, in the bucket «ثابتة»
    const steady = habit('steady', 'ثابتة الاختبار', { anchor: 'free', start_day: '2026-09-01' });
    const logs = [
      ...STORY_LOGS,
      ...Array.from({ length: 50 }, (_, i) => {
        const d = new Date(Date.UTC(2026, 10, 9 - i));
        return { habit_code: 'steady', day: d.toISOString().slice(0, 10), status: 'done' as const, value: null };
      }),
    ];
    routeFetch(fetchMock, { habits: [...STORY_HABITS, steady], logs });
    render(<HomePage />);
    await screen.findByText(/من 7$/);
    for (const h of [...STORY_HABITS, steady]) {
      const expected = strengthWords(strength(habitSpecOf(h), toDomainLogs(logs, h.code), DAY, 'sun'));
      const line = rowOf(h.title_ar).querySelector('.habit-strength');
      expect(line?.textContent, h.title_ar).toBe(expected);
    }
    expect(rowOf('ثابتة الاختبار').querySelector('.habit-strength')?.textContent).toMatch(/^ثابتة بنسبة \d+%$/);
    expect(rowOf('القراءة').querySelector('.habit-strength')?.textContent).toBe('جديدة: تتكوّن مع الأيام');
  });

  it('isolates the percentage left to right so its sign never lands on the wrong side', async () => {
    routeFetch(fetchMock, { habits: [WAKE_1, READ], logs: STORY_LOGS });
    render(<HomePage />);
    await screen.findByText(/من 2$/);
    const line = rowOf('شرب الماء').querySelector('.habit-strength') as HTMLElement;
    expect(line.querySelector('bdi[dir="ltr"]')?.textContent).toMatch(/^\d+%$/);
  });

  it('makes no new request for it: no /progress call from home', async () => {
    routeFetch(fetchMock, { habits: [WAKE_1], logs: STORY_LOGS });
    render(<HomePage />);
    await screen.findByText(/من 1$/);
    const urls = fetchMock.mock.calls.map((c) => new URL((c[0] as Request).url).pathname);
    expect(urls.some((u) => /\/progress$/.test(u))).toBe(false);
  });
});

describe('the habits page row has no strength line (the prop is off by default)', () => {
  const item = (): HabitTodayItem =>
    ({
      habit: WAKE_1,
      progress: { done: 0, target: 1, reached: false, needPerDay: 1, expected: 1, completion: 0, onTrack: true },
      statusToday: null,
      valueToday: null,
      group: 'after_wake',
      state: 'active',
      dueToday: true,
    }) as unknown as HabitTodayItem;
  const noop = (): void => undefined;

  it('draws nothing without the prop, and the line with it', () => {
    const { container, rerender } = render(<ul><HabitRow item={item()} onTick={noop} onAdd={noop} onUntick={noop} onSkip={noop} /></ul>);
    expect(container.querySelector('.habit-strength')).toBeNull();
    rerender(<ul><HabitRow item={item()} strength={0.77} onTick={noop} onAdd={noop} onUntick={noop} onSkip={noop} /></ul>);
    expect(container.querySelector('.habit-strength')?.textContent).toBe('قوية بنسبة 77%');
  });

  it('the habits pages do not pass it (W10 turns its own variant on)', () => {
    const root = resolve(import.meta.dirname, '..', 'src', 'pages', 'habits');
    for (const file of ['index.tsx', 'HabitsList.tsx']) {
      try {
        expect(readFileSync(join(root, file), 'utf8'), file).not.toMatch(/strength=/);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
  });
});
