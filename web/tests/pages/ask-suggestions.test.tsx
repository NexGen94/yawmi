// @vitest-environment happy-dom
// V3-10A fix round 1, item 4: the lines under the suggestions read what the answer reads (api/yawmi/ai/grounding.py):
// late milestones by the server's own rule, the nearest one inside its 14-day window, and the habits of today with a
// word for logs that have not reached the server. The hooks are stubbed: these are the rules, not the reading.
import { render, screen } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';

import type { UseHabitsToday } from '../../src/habits/useHabitsToday';
import { answerMilestones, lateMilestones, nearestMilestone, Suggestions } from '../../src/pages/ask/Suggestions';
import { milestone } from '../helpers/goals-fixtures';

const TODAY = '2026-12-18';

const habits = vi.hoisted(() => ({ value: {} as Partial<UseHabitsToday> }));
vi.mock('../../src/habits/useHabitsToday', () => ({ useHabitsToday: () => habits.value }));
vi.mock('../../src/lib/use-today', () => ({ useToday: () => '2026-12-18' }));
vi.mock('../../src/tasks/useTasks', () => ({ useTasks: () => ({ state: 'ready', items: [] }) }));
const goals = vi.hoisted(() => ({ milestones: [] as unknown[] }));
vi.mock('../../src/goals/data', () => ({
  useGoals: () => ({ data: { outcomes: [], milestones: goals.milestones, cards: [], cycles: [] }, state: 'ready' }),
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
    render(<Suggestions disabled={false} range="7d" onAsk={() => undefined} />);
    expect(screen.getByRole('list').textContent).toContain('عادات اليوم: 1 من 2 منجزة');
    expect(screen.getByRole('list').textContent).not.toContain('لم يُرسل');
  });

  it('says when a log in the count has not reached the server yet: the answer does not read it', () => {
    habits.value = { loaded: true, allItems: [item('walk', true), item('read')], done: 1, due: 2 };
    render(<Suggestions disabled={false} range="7d" onAsk={() => undefined} />);
    expect(screen.getByRole('list').textContent).toContain('عادات اليوم: 1 من 2 منجزة، منها ما لم يُرسل بعد');
  });

  it('a list that is not known yet is not «no habits»: no first-run cards before the habits are read', () => {
    habits.value = { loaded: false, allItems: [], done: 0, due: 0 };
    render(<Suggestions disabled={false} range="7d" onAsk={() => undefined} />);
    expect(screen.getAllByRole('button')).toHaveLength(4);
  });
});

/** A day `n` days from TODAY. */
const shift = (n: number): string => {
  const d = new Date(`${TODAY}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// Review round 2: the server sends the 12 milestones closest to today among the open late ones and those due from the
// span's start to today + 14, done ones included (api/yawmi/ai/grounding.py, `_milestones`). The card names only one
// the answer will see.
describe('the milestones the answer is sent', () => {
  it('the same selection as the server: eligible, the 12 nearest to today (then by date, then by id)', () => {
    const first = shift(-6); // 7d
    const near = Array.from({ length: 13 }, (_, i) => milestone(`n${String(i).padStart(2, '0')}`, `قريبة ${i}`, { due_date: shift(i) }));
    const rows = [
      milestone('old-late', 'متأخرة قديمة', { due_date: shift(-20) }), // open and late: eligible, but far
      milestone('done-in', 'منجزة في المدى', { due_date: shift(-1), done: true }), // done inside the span: eligible
      milestone('done-out', 'منجزة قبل المدى', { due_date: shift(-10), done: true }), // done before the span: not
      milestone('far', 'بعيدة', { due_date: shift(15) }), // past today + 14: not
      milestone('undated', 'بلا موعد'),
      ...near,
    ];
    const sent = answerMilestones(rows, TODAY, first).map((m) => m.page_id);
    expect(sent).toHaveLength(12);
    expect(sent).not.toContain('old-late');
    expect(sent).not.toContain('done-out');
    expect(sent).not.toContain('far');
    expect(sent).toContain('done-in');
    // 14 candidates at 0, 1 (done-in), 1, 2 .. 12 days: the 12 nearest stop at n10, so n11 and n12 are not sent; date order
    expect(sent).not.toContain('n11');
    expect(sent).not.toContain('n12');
    expect(sent.slice(0, 3)).toEqual(['done-in', 'n00', 'n01']);
  });

  it('with fewer candidates a late one far back is still sent', () => {
    const rows = [milestone('old-late', 'متأخرة قديمة', { due_date: shift(-20) }), milestone('n', 'قريبة', { due_date: shift(2) })];
    expect(answerMilestones(rows, TODAY, shift(-6)).map((m) => m.page_id)).toEqual(['old-late', 'n']);
  });

  // Review round 3: with late ones outside the 12 sent, the inside count is not the total and the oldest inside is not
  // the first, so the card says these are some of the late ones, with no count and no «أولها».
  it('the late card never names a milestone the answer is not sent, nor gives the ones sent as all the late ones', () => {
    habits.value = { loaded: true, allItems: [], done: 0, due: 0 };
    goals.milestones = [
      milestone('old-late', 'متأخرة قديمة', { due_date: shift(-20) }),
      milestone('late-1', 'متأخرة قريبة', { due_date: shift(-1) }),
      ...Array.from({ length: 12 }, (_, i) => milestone(`n${String(i).padStart(2, '0')}`, `قريبة ${i}`, { due_date: shift(i) })),
    ];
    render(<Suggestions disabled={false} range="7d" onAsk={() => undefined} />);
    const text = screen.getByRole('list').textContent ?? '';
    expect(text).toContain('من المتأخر: متأخرة قريبة');
    expect(text).not.toContain('المتأخر: محطة واحدة');
    expect(text).not.toContain('أولها');
    expect(text).not.toContain('متأخرة قديمة');
    goals.milestones = [];
  });

  it('when every late one falls outside what is sent, the card names none and counts none', () => {
    habits.value = { loaded: true, allItems: [], done: 0, due: 0 };
    goals.milestones = [
      milestone('old-late', 'متأخرة قديمة', { due_date: shift(-20) }),
      ...Array.from({ length: 12 }, (_, i) => milestone(`n${String(i).padStart(2, '0')}`, `قريبة ${i}`, { due_date: shift(i) })),
    ];
    render(<Suggestions disabled={false} range="7d" onAsk={() => undefined} />);
    const text = screen.getByRole('list').textContent ?? '';
    expect(text).not.toContain('متأخرة قديمة');
    expect(text).not.toContain('لا محطات متأخرة');
    expect(text).not.toMatch(/المتأخر: /);
    goals.milestones = [];
  });

  it('the span follows the chosen range: with 30 days a done milestone of three weeks ago is sent', () => {
    const rows = [milestone('done-3w', 'منجزة', { due_date: shift(-21), done: true })];
    expect(answerMilestones(rows, TODAY, shift(-6))).toHaveLength(0);
    expect(answerMilestones(rows, TODAY, shift(-29))).toHaveLength(1);
  });
});
