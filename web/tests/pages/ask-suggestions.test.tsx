// @vitest-environment happy-dom
// V3-10A fix round 1, item 4: the lines under the suggestions read what the answer reads (api/yawmi/ai/grounding.py):
// late milestones by the server's own rule, the nearest one inside its 14-day window, and the habits of today with a
// word for logs that have not reached the server. The hooks are stubbed: these are the rules, not the reading.
import { render, screen } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';

import type { UseHabitsToday } from '../../src/habits/useHabitsToday';
import { lateMilestones, nearestMilestone, Suggestions } from '../../src/pages/ask/Suggestions';
import { milestone } from '../helpers/goals-fixtures';

const TODAY = '2026-12-18';

const habits = vi.hoisted(() => ({ value: {} as Partial<UseHabitsToday> }));
vi.mock('../../src/habits/useHabitsToday', () => ({ useHabitsToday: () => habits.value }));
vi.mock('../../src/lib/use-today', () => ({ useToday: () => '2026-12-18' }));
vi.mock('../../src/tasks/useTasks', () => ({ useTasks: () => ({ state: 'ready', items: [] }) }));
vi.mock('../../src/goals/data', () => ({
  useGoals: () => ({ data: { outcomes: [], milestones: [], cards: [], cycles: [] }, state: 'ready' }),
}));

const item = (code: string, unsent = false) => ({ habit: { code }, unsent }) as unknown as UseHabitsToday['allItems'][number];

describe('the rules the suggestions share with the answer', () => {
  it('late: open and due before today, the oldest first; a done one or one due today is not late', () => {
    const rows = [
      milestone('b', 'ب', { due_date: '2026-12-17' }),
      milestone('a', 'أ', { due_date: '2026-12-10' }),
      milestone('c', 'ج', { due_date: '2026-12-01', done: true }),
      milestone('d', 'د', { due_date: TODAY }),
      milestone('e', 'هـ', { due_date: null }),
    ];
    expect(lateMilestones(rows, TODAY).map((m) => m.page_id)).toEqual(['a', 'b']);
  });

  it('nearest: open, from today to today + 14 days (the window the answer reads ahead), the earliest', () => {
    expect(nearestMilestone([milestone('x', 'س', { due_date: '2027-01-01' })], TODAY)?.page_id).toBe('x'); // 14 days
    expect(nearestMilestone([milestone('y', 'ص', { due_date: '2027-01-02' })], TODAY)).toBeNull(); // 15 days
    expect(nearestMilestone([milestone('z', 'ع', { due_date: TODAY })], TODAY)?.page_id).toBe('z');
    expect(nearestMilestone([milestone('w', 'و', { due_date: '2026-12-20', done: true })], TODAY)).toBeNull();
  });
});

describe('the habits line', () => {
  it('counts the habits of today', () => {
    habits.value = { loaded: true, allItems: [item('walk'), item('read')], done: 1, due: 2 };
    render(<Suggestions disabled={false} onAsk={() => undefined} />);
    expect(screen.getByRole('list').textContent).toContain('عادات اليوم: 1 من 2 منجزة');
    expect(screen.getByRole('list').textContent).not.toContain('لم يُرسل');
  });

  it('says when a log in the count has not reached the server yet: the answer does not read it', () => {
    habits.value = { loaded: true, allItems: [item('walk', true), item('read')], done: 1, due: 2 };
    render(<Suggestions disabled={false} onAsk={() => undefined} />);
    expect(screen.getByRole('list').textContent).toContain('عادات اليوم: 1 من 2 منجزة، منها ما لم يُرسل بعد');
  });

  it('a list that is not known yet is not «no habits»: no first-run cards before the habits are read', () => {
    habits.value = { loaded: false, allItems: [], done: 0, due: 0 };
    render(<Suggestions disabled={false} onAsk={() => undefined} />);
    expect(screen.getAllByRole('button')).toHaveLength(4);
  });
});
