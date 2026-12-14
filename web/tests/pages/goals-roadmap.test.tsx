// @vitest-environment happy-dom
// «الخارطة» of the goals page (V2-P6): the scale switch and its ?scale=, a bar per goal that opens the goal, one
// keyboard stop with the arrows moving between the goals, a readable name on every bar, and a table of the same
// data for a screen reader, hidden from the eye.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, describe, expect, it } from 'vitest';

import { Roadmap } from '../../src/pages/goals/timeline/Roadmap';
import { setDigits } from '../../src/lib/format';
import { card, cycles, goals, milestone, outcome, type GoalsOut } from '../helpers/goals-fixtures';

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

// The cases charts/Timeline held, now held by the roadmap that replaces it on the goals page (lead ruling, V2-P6).
const board = (): HTMLElement => document.querySelector('.rm-board') as HTMLElement;
const xOf = (el: Element | null): number => Number(el?.getAttribute('x') ?? el?.getAttribute('x1'));

describe('what the board says it holds', () => {
  it('its name says the cycles, the milestones done of all, and today', () => {
    open('/goals?view=timeline', plan({ cycles: cycles(), milestones: [...plan().milestones, milestone('m-5', 'تمّت', { outcome_code: 'G-00000001', due_date: '2026-11-02', done: true })] }));
    const name = board().getAttribute('aria-label') ?? '';
    expect(name).toMatch(/^الخارطة/);
    expect(name).toContain('21 دورة');
    expect(name).toContain('1 من 4 محطة منجزة');
    expect(name).toContain('الثلاثاء، 10 نوفمبر 2026');
  });
});

describe('the cycles on the axis', () => {
  it('each is a tick and a number, the first at the start (the right) and the last nearest the end', () => {
    // the whole plan of the fixture: its goals reach the last cycle, so every cycle has a day on the plot
    open('/goals?view=timeline&scale=year', goals());
    const ticks = [...document.querySelectorAll('line.rm-cycle-tick')];
    expect(ticks).toHaveLength(21);
    const tick = (n: number): Element | null => document.querySelector(`[data-cycle="${n}"] line.rm-cycle-tick`);
    expect(xOf(tick(1))).toBeGreaterThan(xOf(tick(2)));
    expect(xOf(tick(2))).toBeGreaterThan(xOf(tick(21)));
    expect(document.querySelector('[data-cycle="2"] title')?.textContent).toContain('الدورة 2');
  });

  it('marks the current cycle apart by more than colour: a frame round its number', () => {
    open('/goals?view=timeline', plan({ cycles: cycles() }));
    const now = document.querySelectorAll('[data-cycle-now]');
    expect(now).toHaveLength(1);
    expect(now[0]?.getAttribute('data-cycle')).toBe('1');
    expect(now[0]?.querySelector('rect.rm-cycle-frame')).not.toBeNull();
    expect(document.querySelectorAll('rect.rm-cycle-frame')).toHaveLength(1);
  });
});

describe('today', () => {
  it('is a line with a label «اليوم» and a title with the day, between the start and the end, under the marks', () => {
    open();
    const mark = document.querySelector('.rm-today') as Element;
    expect(mark.querySelector('title')?.textContent).toBe('اليوم: الثلاثاء، 10 نوفمبر 2026');
    expect(mark.querySelector('text')?.textContent).toBe('اليوم');
    expect(document.querySelector('line[aria-label], text[aria-label]')).toBeNull();
    const x = xOf(mark.querySelector('line'));
    const svg = document.querySelector('svg.rm-plot') as Element;
    expect(x).toBeGreaterThan(0);
    expect(x).toBeLessThan(Number(svg.getAttribute('width')));
    const all = [...svg.querySelectorAll('*')];
    expect(all.indexOf(mark)).toBeLessThan(all.indexOf(document.querySelector('[data-milestone]') as Element));
  });
});

describe('the years', () => {
  it('labels each Gregorian year after the first, from the start towards the end, and no Hijri year', () => {
    open('/goals?view=timeline&scale=month', plan({ cycles: cycles() }));
    const years = [...document.querySelectorAll('text.rm-major')];
    expect(years.map((t) => t.textContent)).toEqual(['2026', '2027']);
    expect(xOf(years[0]!)).toBeGreaterThan(xOf(years.at(-1)!));
    const texts = [...document.querySelectorAll('text, title')].map((t) => t.textContent ?? '');
    expect(texts.filter((t) => t.includes('هـ'))).toEqual([]);
  });

  it('writes them in the digits the person chose', () => {
    setDigits('arab');
    open('/goals?view=timeline&scale=month');
    const years = [...document.querySelectorAll('text.rm-major')].map((t) => t.textContent ?? '');
    expect(years.length).toBeGreaterThan(0);
    for (const label of years) expect(label).toMatch(/^[٠-٩]{4}$/);
  });

  it('every <text> has an explicit text-anchor and direction="rtl"', () => {
    open('/goals?view=timeline', plan({ cycles: cycles() }));
    const texts = [...document.querySelectorAll('svg.rm-plot text')];
    expect(texts.length).toBeGreaterThan(10);
    for (const text of texts) {
      expect(text.getAttribute('text-anchor'), text.outerHTML).toMatch(/^(start|middle|end)$/);
      expect(text.getAttribute('direction'), text.outerHTML).toBe('rtl');
    }
  });
});

describe('the milestones', () => {
  const states = plan({
    milestones: [
      milestone('m-done', 'سباق', { outcome_code: 'G-00000001', due_date: '2026-11-01', done: true }),
      milestone('m-open', 'فحص الدم السنوي', { outcome_code: 'G-00000001', due_date: '2026-11-12' }),
      milestone('m-late', 'مقابلة', { outcome_code: 'G-00000002', due_date: '2026-11-05' }),
    ],
  });

  it('done, open and late are told apart by shape, with a key of the three', () => {
    open('/goals?view=timeline', states);
    const tag = (id: string): string => (document.querySelector(`[data-milestone="${id}"] > :not(title)`) as Element).tagName;
    expect(document.querySelector('[data-milestone="m-done"]')?.getAttribute('data-state')).toBe('done');
    expect(document.querySelector('[data-milestone="m-open"]')?.getAttribute('data-state')).toBe('open');
    expect(document.querySelector('[data-milestone="m-late"]')?.getAttribute('data-state')).toBe('late');
    expect(new Set([tag('m-done'), tag('m-open'), tag('m-late')]).size).toBeGreaterThanOrEqual(2);
    expect(document.querySelector('[data-milestone="m-done"] circle')?.getAttribute('class')).not.toBe(document.querySelector('[data-milestone="m-open"] circle')?.getAttribute('class'));
    expect([...document.querySelectorAll('.rm-key li')].map((li) => li.textContent)).toEqual(expect.arrayContaining(['محطة منجزة', 'محطة مفتوحة', 'محطة متأخرة']));
  });

  it('each point has a title with the milestone, its goal by the title given, its state and its date, never a code', () => {
    open('/goals?view=timeline', states);
    const title = document.querySelector('[data-milestone="m-open"] title')?.textContent ?? '';
    expect(title).toContain('فحص الدم السنوي');
    expect(title).toContain('اللياقة');
    expect(title).toContain('مفتوحة');
    expect(title).toContain('12 نوفمبر 2026');
    const everything = [...document.querySelectorAll('title, text, [aria-label]')].map((e) => `${e.textContent} ${e.getAttribute('aria-label') ?? ''}`).join(' ');
    expect(everything).not.toMatch(/G-[0-9a-f]{8}/);
  });

  it('a point is part of its goal\'s link, so a click on it opens the goal', () => {
    open('/goals?view=timeline', states);
    expect(document.querySelector('[data-milestone="m-open"]')?.closest('a')?.getAttribute('data-goal')).toBe('G-00000001');
  });

  it('the count of milestones not drawn agrees with its noun', () => {
    const undated = (n: number) => Array.from({ length: n }, (_, i) => milestone(`u${i}`, 'م', { outcome_code: 'G-00000001', due_date: null }));
    const note = (n: number): string => {
      document.body.innerHTML = '';
      open('/goals?view=timeline', plan({ milestones: undated(n) }));
      return document.querySelector('.rm-note')?.textContent ?? '';
    };
    expect(note(1)).toContain('محطة واحدة لا تظهر');
    expect(note(2)).toContain('محطتان لا تظهران');
    expect(note(3)).toContain('3 محطات لا تظهر');
    expect(note(12)).toContain('12 محطة لا تظهر');
  });
});
