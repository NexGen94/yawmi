// @vitest-environment happy-dom
// «الخارطة» of the goals page (V2-P6): the scale switch and its ?scale=, a bar per goal that opens the goal, one
// keyboard stop with the arrows moving between the goals, a readable name on every bar, and a table of the same
// data for a screen reader, hidden from the eye.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, describe, expect, it } from 'vitest';

import { Roadmap } from '../../src/pages/goals/timeline/Roadmap';
import { setDigits } from '../../src/lib/format';
import { card, cycles, milestone, outcome, type GoalsOut } from '../helpers/goals-fixtures';

const TODAY = '2026-11-10';

function plan(over: Partial<GoalsOut> = {}): GoalsOut {
  return {
    cycles: [cycles()[0]!],
    outcomes: [
      outcome('G-00000001', { title: 'اللياقة', track: 'الصحة', target_date: '2027-06-30', completion: 0.5 }),
      outcome('G-00000002', { title: 'الترقية', track: 'العمل', target_date: '2027-03-31' }),
      outcome('G-00000003', { title: 'النوم', track: 'الصحة', target_date: '2026-09-30' }),
    ],
    milestones: [
      milestone('m-1', 'فحص', { outcome_code: 'G-00000001', due_date: '2026-11-12' }),
      milestone('m-3', 'مقابلة', { outcome_code: 'G-00000002', due_date: '2026-11-05' }),
      milestone('m-4', 'بلا موعد', { outcome_code: 'G-00000002', due_date: null }),
    ],
    cards: [card('c-1', 'خطة الجري', { outcome_codes: ['G-00000001'], target_date: '2027-01-31' }), card('c-2', 'بطاقة بلا موعد', { outcome_codes: ['G-00000002'] })],
    ...over,
  };
}

function open(url = '/goals?view=timeline', goals: GoalsOut = plan()) {
  history.replaceState(null, '', url);
  return render(
    <LocationProvider>
      <Roadmap goals={goals} today={TODAY} />
    </LocationProvider>,
  );
}

const bars = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-goal]')];

afterEach(() => setDigits('latn'));

describe('the scale', () => {
  it('opens on the month, and each choice is written in ?scale= with the view kept', async () => {
    open();
    const group = screen.getByRole('radiogroup', { name: 'المقياس' });
    expect(within(group).getAllByRole('radio').map((r) => r.textContent)).toEqual(['يومي', 'شهري', 'ربعي', 'سنوي']);
    expect(screen.getByRole('radio', { name: 'شهري' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: 'سنوي' }));
    await waitFor(() => expect(location.search).toContain('scale=year'));
    expect(location.search).toContain('view=timeline');
    expect(screen.getByRole('radio', { name: 'سنوي' }).getAttribute('aria-checked')).toBe('true');
    expect(document.querySelector('.rm-board')?.getAttribute('data-scale')).toBe('year');
  });

  it('reads the scale from the address, and falls back to the month for one it does not know', () => {
    open('/goals?view=timeline&scale=quarter');
    expect(screen.getByRole('radio', { name: 'ربعي' }).getAttribute('aria-checked')).toBe('true');
    open('/goals?view=timeline&scale=weekly');
    expect(screen.getAllByRole('radio', { name: 'شهري' }).at(-1)?.getAttribute('aria-checked')).toBe('true');
  });

  it('the unit labels follow the scale', async () => {
    open('/goals?view=timeline&scale=quarter');
    expect(document.querySelector('.rm-axis')?.textContent).toContain('الربع 4');
    fireEvent.click(screen.getByRole('radio', { name: 'شهري' }));
    await waitFor(() => expect(document.querySelector('.rm-axis')?.textContent).toContain('نوفمبر'));
  });
});

describe('the bars', () => {
  it('one link per drawn goal, to its page, named with its category, its days and its progress', () => {
    open();
    expect(bars().map((b) => b.getAttribute('data-goal'))).toEqual(['G-00000001', 'c-1', 'G-00000003', 'G-00000002']);
    const first = bars()[0]!;
    expect(first.getAttribute('href')).toBe('/goals/G-00000001');
    const name = first.getAttribute('aria-label') ?? '';
    expect(name).toContain('اللياقة');
    expect(name).toContain('الصحة');
    expect(name).toContain('السبت، 31 أكتوبر 2026');
    expect(name).toContain('الأربعاء، 30 يونيو 2027');
    expect(name).toContain('50%');
    expect(name).toContain('محطة واحدة');
  });

  it('says when a goal ends before the plan starts', () => {
    open();
    const ended = bars().find((b) => b.getAttribute('data-goal') === 'G-00000003');
    expect(ended?.getAttribute('aria-label')).toContain('ينتهي قبل بداية الخطة');
    expect(ended?.getAttribute('data-inverted')).toBe('true');
  });

  it('the category names stay in a side column, one per group, beside the goal names', () => {
    open();
    const side = document.querySelector('.rm-side') as HTMLElement;
    expect([...side.querySelectorAll('.rm-side-group')].map((g) => g.textContent)).toEqual([expect.stringContaining('الصحة'), expect.stringContaining('العمل')]);
    expect([...side.querySelectorAll('.rm-side-goal')].map((g) => g.textContent)).toEqual(['اللياقة', 'خطة الجري', 'النوم', 'الترقية']);
  });

  it('clicking a bar opens its goal', async () => {
    open();
    fireEvent.click(bars()[1]!);
    await waitFor(() => expect(location.pathname).toBe('/goals/c-1'));
  });
});

describe('the keyboard', () => {
  it('one stop: the first goal; the arrows move between the goals, Home and End jump, Enter opens', async () => {
    open();
    expect(bars().map((b) => b.getAttribute('tabindex'))).toEqual(['0', '-1', '-1', '-1']);
    bars()[0]!.focus();
    fireEvent.keyDown(bars()[0]!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(bars()[1]);
    expect(bars().map((b) => b.getAttribute('tabindex'))).toEqual(['-1', '0', '-1', '-1']);
    // in a right-to-left page ArrowLeft goes forward, ArrowRight back
    fireEvent.keyDown(bars()[1]!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(bars()[2]);
    fireEvent.keyDown(bars()[2]!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(bars()[1]);
    fireEvent.keyDown(bars()[1]!, { key: 'End' });
    expect(document.activeElement).toBe(bars()[3]);
    fireEvent.keyDown(bars()[3]!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(bars()[3]);
    fireEvent.keyDown(bars()[3]!, { key: 'Home' });
    expect(document.activeElement).toBe(bars()[0]);
    fireEvent.keyDown(bars()[0]!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(bars()[0]);
    fireEvent.keyDown(bars()[0]!, { key: 'Enter' });
    await waitFor(() => expect(location.pathname).toBe('/goals/G-00000001'));
  });
});

describe('the table for a screen reader', () => {
  it('holds every goal, the dated and the undated, with its category, days and milestones, and no link', () => {
    open();
    const table = screen.getByRole('table', { name: 'الخارطة جدولاً' });
    expect(table.closest('.visually-hidden')).not.toBeNull();
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.querySelector('th')?.textContent)).toEqual(['اللياقة', 'خطة الجري', 'النوم', 'الترقية', 'بطاقة بلا موعد']);
    expect(rows[0]?.textContent).toContain('الصحة');
    expect(rows[0]?.textContent).toContain('فحص');
    expect(rows[2]?.textContent).toContain('ينتهي قبل بداية الخطة');
    expect(rows[4]?.textContent).toContain('بلا موعد');
    expect(within(table).queryAllByRole('link')).toEqual([]);
  });
});

describe('what is not drawn', () => {
  it('a note counts the goals and the milestones with no day on the board', () => {
    open();
    const note = document.querySelector('.rm-note')?.textContent ?? '';
    expect(note).toContain('بطاقة بلا موعد');
    expect(note).toContain('محطة واحدة');
  });

  it('nothing dated: a sentence instead of an empty board', () => {
    open('/goals?view=timeline', plan({ outcomes: [], cards: [], milestones: [] }));
    expect(document.querySelector('.rm-board')).toBeNull();
    expect(screen.getByText('لا أهداف لها موعد تظهر به على الخارطة بعد.')).toBeTruthy();
  });
});
