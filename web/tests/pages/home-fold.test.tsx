// @vitest-environment happy-dom
// The habits card of the home board folds the groups that are not «الآن» when it would be taller than nine rows
// (V2-P2, the fold of the sample's HabitsCard), and links to the whole list.
import { fireEvent, render, screen, within } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';

import type { PeriodProgress } from '../../src/domain/types';
import type { HabitGroup, HabitTodayItem } from '../../src/habits/useHabitsToday';
import { DueHabits } from '../../src/pages/home/DueHabits';
import { habit } from '../helpers/today-fixtures';

const progress: PeriodProgress = { done: 0, target: 1, completion: 0, reached: false, expected: 1, onTrack: true, needPerDay: 1 };

function items(counts: Record<HabitGroup, number>): HabitTodayItem[] {
  const out: HabitTodayItem[] = [];
  for (const group of Object.keys(counts) as HabitGroup[]) {
    for (let i = 0; i < counts[group]; i += 1) {
      out.push({
        habit: habit(`${group}_${i}`, `عادة ${group} ${i}`, { anchor: group }),
        progress,
        statusToday: null,
        valueToday: null,
        group,
        state: 'active',
        dueToday: true,
      });
    }
  }
  return out;
}

function draw(counts: Record<HabitGroup, number>, columns?: 1 | 2): void {
  const props = { onTick: vi.fn(), onAdd: vi.fn(), onUntick: vi.fn(), onSkip: vi.fn() };
  render(<DueHabits items={items(counts)} current="free" strengths={new Map()} columns={columns} {...props} />);
}

const rowCount = (): number => document.querySelectorAll('.habit-row').length;

describe('home habits: the fold', () => {
  it('shows every group when the card is nine rows tall or less', () => {
    draw({ after_wake: 3, free: 3, before_sleep: 3 });
    expect(rowCount()).toBe(9);
    expect(screen.queryByRole('button', { name: /بعد الاستيقاظ/ })).toBeNull();
  });

  it('folds the groups that are not «الآن» above nine rows: a button each, with how many are done of how many', () => {
    draw({ after_wake: 4, free: 4, before_sleep: 3 });
    // only the current group's rows are drawn
    expect(rowCount()).toBe(4);
    const wake = screen.getByRole('button', { name: /بعد الاستيقاظ/ });
    expect(wake.getAttribute('aria-expanded')).toBe('false');
    expect(wake.textContent).toContain('0 من 4');
    expect(screen.getByRole('button', { name: /قبل النوم/ }).textContent).toContain('0 من 3');
    // the current group has no fold button, and keeps its tag
    expect(screen.queryByRole('button', { name: /خلال اليوم/ })).toBeNull();
    expect(screen.getByText('الآن')).toBeTruthy();
  });

  it('a folded group opens and closes with its button', () => {
    draw({ after_wake: 4, free: 4, before_sleep: 3 });
    const wake = screen.getByRole('button', { name: /بعد الاستيقاظ/ });
    fireEvent.click(wake);
    expect(wake.getAttribute('aria-expanded')).toBe('true');
    expect(rowCount()).toBe(8);
    expect(document.getElementById(wake.getAttribute('aria-controls') ?? '')).toBeTruthy();
    fireEvent.click(wake);
    expect(rowCount()).toBe(4);
  });

  it('counts rows as they are drawn: two columns halve the count, so 12 habits in two columns are not folded', () => {
    draw({ after_wake: 4, free: 4, before_sleep: 4 }, 2);
    expect(rowCount()).toBe(12);
    expect(screen.queryByRole('button', { name: /بعد الاستيقاظ/ })).toBeNull();
  });

  it('«عرض الكل» links to the habits page, folded or not', () => {
    draw({ after_wake: 1, free: 1, before_sleep: 1 });
    const card = screen.getByRole('region', { name: 'العادات المستحقة' });
    expect(within(card).getByRole('link', { name: 'عرض الكل' }).getAttribute('href')).toBe('/habits');
  });

  it('keeps what the person opened when the page holds the state: a card drawn again (a refetch) opens as it was left', () => {
    const props = { onTick: vi.fn(), onAdd: vi.fn(), onUntick: vi.fn(), onSkip: vi.fn() };
    const onOpenChange = vi.fn();
    const first = render(
      <DueHabits items={items({ before_sleep: 4, free: 5, after_wake: 4 })} current="free" strengths={new Map()} {...props} open={{}} onOpenChange={onOpenChange} />,
    );
    const toggles = screen.getAllByRole('button', { name: /من/ });
    fireEvent.click(toggles[0] as HTMLElement);
    expect(onOpenChange).toHaveBeenCalledTimes(1);
    // the toggle is an update of the latest state, not of the render it was drawn in
    const update = onOpenChange.mock.calls[0]?.[0] as (open: Partial<Record<HabitGroup, boolean>>) => Partial<Record<HabitGroup, boolean>>;
    const opened = update({});
    expect(Object.values(opened)).toContain(true);
    expect(Object.values(update(opened))).not.toContain(true);
    first.unmount();
    render(<DueHabits items={items({ before_sleep: 4, free: 5, after_wake: 4 })} current="free" strengths={new Map()} {...props} open={opened} onOpenChange={onOpenChange} />);
    expect(screen.getAllByRole('button', { name: /من/ }).some((b) => b.getAttribute('aria-expanded') === 'true')).toBe(true);
  });
});
