// The roadmap of the goals page (V2-P6): one row per category (the `track` of a big goal), the goals as bars from
// the plan's start to their target day, the milestones as points on their goal's row, and today as a line, on a
// scale the person picks. Pure geometry: every position is an offset from the inline start of the plot (the right
// edge in RTL), in CSS px; the page flips it once, through charts/rtl.ts.
import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it } from 'vitest';

import { toOrdinal } from '../src/domain/days';
import {
  AXIS_H,
  buildRoadmap,
  DEFAULT_SCALE,
  GROUP_H,
  parseScale,
  PX_PER_DAY,
  ROW_H,
  SCALES,
  type Scale,
} from '../src/goals/timeline';
import { setDigits } from '../src/lib/format';
import { card, cycles, EMPTY_GOALS, goals, milestone, outcome, type GoalsOut } from './helpers/goals-fixtures';

const TODAY = '2026-11-10';

/** A small plan: one cycle from 2026-10-31, two categories, three big goals, one card. */
function plan(over: Partial<GoalsOut> = {}): GoalsOut {
  return {
    cycles: [cycles()[0]!],
    outcomes: [
      outcome('G-00000001', { title: 'اللياقة', track: 'الصحة', target_date: '2027-06-30' }),
      outcome('G-00000002', { title: 'الترقية', track: 'العمل', target_date: '2027-03-31' }),
      outcome('G-00000003', { title: 'النوم', track: 'الصحة', target_date: '2026-12-31' }),
    ],
    milestones: [
      milestone('m-1', 'فحص', { outcome_code: 'G-00000001', due_date: '2026-11-12' }),
      milestone('m-2', 'سباق', { outcome_code: 'G-00000001', due_date: '2026-11-01', done: true }),
      milestone('m-3', 'مقابلة', { outcome_code: 'G-00000002', due_date: '2026-11-05' }),
      milestone('m-4', 'بلا موعد', { outcome_code: 'G-00000002', due_date: null }),
    ],
    cards: [card('c-1', 'خطة الجري', { outcome_codes: ['G-00000001'], target_date: '2027-01-31' })],
    ...over,
  };
}

const ord = (day: string): number => toOrdinal(day);
const goalRows = (map: ReturnType<typeof buildRoadmap>) => map.rows.flatMap((r) => (r.kind === 'group' ? [] : [r]));
const bar = (map: ReturnType<typeof buildRoadmap>, id: string) => {
  const found = goalRows(map).find((r) => r.id === id);
  if (!found) throw new Error(`no row ${id}`);
  return found;
};

afterEach(() => setDigits('latn'));

describe('the scale', () => {
  it('has four steps in order, daily to yearly, each with its Arabic name', () => {
    expect(SCALES.map((s) => s.value)).toEqual(['day', 'month', 'quarter', 'year']);
    expect(SCALES.map((s) => s.label)).toEqual(['يومي', 'شهري', 'ربعي', 'سنوي']);
  });

  it('reads ?scale= and falls back to the default for anything else', () => {
    expect(parseScale('quarter')).toBe('quarter');
    expect(parseScale('year')).toBe('year');
    expect(parseScale(undefined)).toBe(DEFAULT_SCALE);
    expect(parseScale('weekly')).toBe(DEFAULT_SCALE);
    expect(parseScale('')).toBe(DEFAULT_SCALE);
    expect(DEFAULT_SCALE).toBe('month');
  });

  it('a finer scale gives a day more room', () => {
    expect(PX_PER_DAY.day).toBeGreaterThan(PX_PER_DAY.month);
    expect(PX_PER_DAY.month).toBeGreaterThan(PX_PER_DAY.quarter);
    expect(PX_PER_DAY.quarter).toBeGreaterThan(PX_PER_DAY.year);
  });
});

describe('the span of the plot', () => {
  it('pads to whole units of the scale around the plan start, every target, every drawn milestone and today', () => {
    // earliest: the plan start 2026-10-31; latest: the target 2027-06-30
    expect(buildRoadmap(plan(), TODAY, 'month')).toMatchObject({ start: '2026-10-01', end: '2027-06-30' });
    expect(buildRoadmap(plan(), TODAY, 'quarter')).toMatchObject({ start: '2026-10-01', end: '2027-06-30' });
    expect(buildRoadmap(plan(), TODAY, 'year')).toMatchObject({ start: '2026-01-01', end: '2027-12-31' });
    expect(buildRoadmap(plan(), TODAY, 'day')).toMatchObject({ start: '2026-10-28', end: '2027-07-03' });
  });

  it('is as wide as its days on the scale, and stretched to fill a wider panel', () => {
    for (const scale of ['day', 'month', 'quarter', 'year'] as Scale[]) {
      const map = buildRoadmap(plan(), TODAY, scale);
      const days = ord(map.end) - ord(map.start) + 1;
      expect(map.ppd).toBe(PX_PER_DAY[scale]);
      expect(map.width).toBeCloseTo(days * PX_PER_DAY[scale], 6);
    }
    const narrow = buildRoadmap(plan(), TODAY, 'year');
    const wide = buildRoadmap(plan(), TODAY, 'year', narrow.width * 3);
    expect(wide.width).toBeCloseTo(narrow.width * 3, 6);
    expect(wide.ppd).toBeCloseTo(narrow.ppd * 3, 6);
    // a panel narrower than the plot never shrinks it
    expect(buildRoadmap(plan(), TODAY, 'day', 10).ppd).toBe(PX_PER_DAY.day);
  });
});

describe('positions on every scale', () => {
  for (const scale of ['day', 'month', 'quarter', 'year'] as Scale[]) {
    it(`${scale}: a bar runs from the plan start to the end of its target day, a point sits mid-day, today mid-day`, () => {
      const map = buildRoadmap(plan(), TODAY, scale);
      const at = (day: string): number => (ord(day) - ord(map.start)) * map.ppd;
      const g1 = bar(map, 'G-00000001');
      expect(g1.from).toBeCloseTo(at('2026-10-31'), 6);
      expect(g1.to).toBeCloseTo(at('2027-06-30') + map.ppd, 6);
      expect(g1.inverted).toBe(false);
      const fit = g1.milestones.find((m) => m.id === 'm-1');
      expect(fit?.at).toBeCloseTo(at('2026-11-12') + map.ppd / 2, 6);
      expect(map.today).toBeCloseTo(at(TODAY) + map.ppd / 2, 6);
    });
  }
});

describe('rows', () => {
  it('one group per category in the order the big goals come, each goal under it, a card under its big goal', () => {
    const map = buildRoadmap(plan(), TODAY, 'month');
    expect(map.rows.map((r) => (r.kind === 'group' ? `#${r.label}` : r.id))).toEqual([
      '#الصحة',
      'G-00000001',
      'c-1',
      'G-00000003',
      '#العمل',
      'G-00000002',
    ]);
    expect(bar(map, 'c-1')).toMatchObject({ kind: 'card', depth: 1, href: '/goals/c-1' });
    expect(bar(map, 'G-00000001')).toMatchObject({ kind: 'outcome', depth: 0, href: '/goals/G-00000001', track: 'الصحة' });
  });

  it('stacks the rows below the axis: a group header is GROUP_H tall, a goal ROW_H', () => {
    const map = buildRoadmap(plan(), TODAY, 'month');
    expect(map.rows.map((r) => r.y)).toEqual([
      AXIS_H,
      AXIS_H + GROUP_H,
      AXIS_H + GROUP_H + ROW_H,
      AXIS_H + GROUP_H + 2 * ROW_H,
      AXIS_H + GROUP_H + 3 * ROW_H,
      AXIS_H + 2 * GROUP_H + 3 * ROW_H,
    ]);
    expect(map.height).toBe(AXIS_H + 2 * GROUP_H + 4 * ROW_H);
  });

  it('a blank category is «بلا فئة», and a card with no big goal goes there too', () => {
    const map = buildRoadmap(
      plan({
        outcomes: [outcome('G-00000001', { track: '   ', target_date: '2027-01-31' })],
        milestones: [],
        cards: [card('c-9', 'بطاقة حرة', { target_date: '2027-02-01' })],
      }),
      TODAY,
      'month',
    );
    expect(map.rows.map((r) => (r.kind === 'group' ? `#${r.label}` : r.id))).toEqual(['#بلا فئة', 'G-00000001', 'c-9']);
  });

  it('a milestone is a point on its big goal, in the shape of its state', () => {
    const map = buildRoadmap(plan(), TODAY, 'month');
    const g1 = bar(map, 'G-00000001');
    expect(g1.milestones.map((m) => [m.id, m.state])).toEqual([
      ['m-2', 'done'],
      ['m-1', 'open'],
    ]);
    expect(bar(map, 'G-00000002').milestones.map((m) => [m.id, m.state])).toEqual([['m-3', 'late']]);
  });

  it('progress: the roll-up of the big goal, else its own ratio; a card by its milestones', () => {
    const map = buildRoadmap(
      plan({
        outcomes: [
          outcome('G-00000001', { track: 'أ', completion: 0.25 }),
          outcome('G-00000002', { track: 'أ', completion: 0.1, aggregate: { ...outcome('x').aggregate, completion: 0.6 } }),
        ],
        cards: [card('c-1', 'بطاقة', { outcome_codes: ['G-00000001'], target_date: '2027-01-31', milestones_done: 1, milestones_total: 4 })],
      }),
      TODAY,
      'month',
    );
    expect(bar(map, 'G-00000001').progress).toBe(0.25);
    expect(bar(map, 'G-00000002').progress).toBe(0.6);
    expect(bar(map, 'c-1').progress).toBe(0.25);
  });
});

describe('the edges', () => {
  it('a goal with no date is not drawn, and is counted and listed', () => {
    const map = buildRoadmap(
      plan({
        cards: [card('c-1', 'بلا موعد', { outcome_codes: ['G-00000001'], target_date: null })],
        outcomes: [outcome('G-00000001', { track: 'الصحة', target_date: 'not-a-day' }), outcome('G-00000002', { track: 'العمل', target_date: '2027-03-31' })],
      }),
      TODAY,
      'month',
    );
    expect(goalRows(map).map((r) => r.id)).toEqual(['G-00000002']);
    expect(map.undated.map((g) => g.id).sort()).toEqual(['G-00000001', 'c-1']);
    // its milestones are not drawn either: m-1 and m-2 belong to G-00000001, m-4 has no day
    expect(map.hiddenMilestones).toBe(3);
  });

  it('a goal that ends before the plan starts is a short bar at its target day, marked so', () => {
    const map = buildRoadmap(plan({ outcomes: [outcome('G-00000001', { track: 'الصحة', target_date: '2026-09-15' })] }), TODAY, 'month');
    const g = bar(map, 'G-00000001');
    const at = (day: string): number => (ord(day) - ord(map.start)) * map.ppd;
    expect(map.start).toBe('2026-09-01');
    expect(g.inverted).toBe(true);
    expect(g.from).toBeCloseTo(at('2026-09-15'), 6);
    expect(g.to - g.from).toBeGreaterThan(0);
    expect(g.to).toBeLessThan(at('2026-10-31'));
  });

  it('with no cycle the plan starts today, so every bar starts on today', () => {
    const map = buildRoadmap(plan({ cycles: [] }), TODAY, 'day');
    const at = (day: string): number => (ord(day) - ord(map.start)) * map.ppd;
    expect(bar(map, 'G-00000002').from).toBeCloseTo(at(TODAY), 6);
  });

  it('nothing to draw: no rows, a plot of the scale around today', () => {
    const map = buildRoadmap(EMPTY_GOALS, TODAY, 'month');
    expect(map.rows).toEqual([]);
    expect(map).toMatchObject({ start: '2026-11-01', end: '2026-11-30', height: AXIS_H });
  });

  it('a milestone with no big goal is counted with the hidden ones', () => {
    const map = buildRoadmap(plan({ milestones: [milestone('m-x', 'حرة', { outcome_code: null, due_date: '2026-11-20' })] }), TODAY, 'month');
    expect(map.hiddenMilestones).toBe(1);
  });
});

describe('the axis', () => {
  it('month: a tick at the first of each month named, the year above at the start and at each January', () => {
    const map = buildRoadmap(plan(), TODAY, 'month');
    expect(map.minor.slice(0, 4).map((t) => [t.day, t.label])).toEqual([
      ['2026-10-01', 'أكتوبر'],
      ['2026-11-01', 'نوفمبر'],
      ['2026-12-01', 'ديسمبر'],
      ['2027-01-01', 'يناير'],
    ]);
    expect(map.major.map((t) => [t.day, t.label])).toEqual([
      ['2026-10-01', '2026'],
      ['2027-01-01', '2027'],
    ]);
    expect(map.minor[1]?.at).toBeCloseTo((ord('2026-11-01') - ord('2026-10-01')) * map.ppd, 6);
  });

  it('quarter: one tick per quarter, numbered within its year', () => {
    const map = buildRoadmap(plan(), TODAY, 'quarter');
    expect(map.minor.map((t) => [t.day, t.label])).toEqual([
      ['2026-10-01', 'الربع 4'],
      ['2027-01-01', 'الربع 1'],
      ['2027-04-01', 'الربع 2'],
    ]);
  });

  it('year: one tick per year, and no line above', () => {
    const map = buildRoadmap(plan(), TODAY, 'year');
    expect(map.minor.map((t) => t.label)).toEqual(['2026', '2027']);
    expect(map.major).toEqual([]);
  });

  it('day: every day by its number, the month and year above at the start and at each first', () => {
    const map = buildRoadmap(plan(), TODAY, 'day');
    expect(map.minor.slice(0, 5).map((t) => t.label)).toEqual(['28', '29', '30', '31', '1']);
    expect(map.major.slice(0, 2).map((t) => [t.day, t.label])).toEqual([
      ['2026-10-28', 'أكتوبر 2026'],
      ['2026-11-01', 'نوفمبر 2026'],
    ]);
  });

  it('drops the start label when the next one would crowd it', () => {
    const map = buildRoadmap(plan({ cycles: [], outcomes: [outcome('G-00000001', { track: 'أ', target_date: '2026-12-10' })], milestones: [], cards: [] }), '2026-12-01', 'day');
    expect(map.start).toBe('2026-11-28');
    expect(map.major[0]?.day).toBe('2026-12-01');
  });

  it('numbers follow the digits the person chose', () => {
    setDigits('arab');
    expect(buildRoadmap(plan(), TODAY, 'year').minor.map((t) => t.label)).toEqual(['٢٠٢٦', '٢٠٢٧']);
  });
});

describe('the whole fixture plan', () => {
  it('draws twelve big goals and both cards, with no gap and no overlap in the rows', () => {
    const map = buildRoadmap(goals(), TODAY, 'quarter');
    const rows = goalRows(map);
    expect(rows.filter((r) => r.kind === 'outcome')).toHaveLength(12);
    expect(map.undated.map((g) => g.id)).toEqual(['c-english']);
    for (let i = 1; i < map.rows.length; i += 1) {
      const prev = map.rows[i - 1]!;
      expect(map.rows[i]!.y).toBe(prev.y + (prev.kind === 'group' ? GROUP_H : ROW_H));
    }
  });
});

describe('the heights the page repeats', () => {
  it('roadmap.css holds the same axis, group and row heights as the geometry', () => {
    const css = readFileSync(new URL('../src/pages/goals/timeline/roadmap.css', import.meta.url), 'utf8');
    expect(css).toContain(`--rm-axis: ${AXIS_H}px;`);
    expect(css).toContain(`--rm-group: ${GROUP_H}px;`);
    expect(css).toContain(`--rm-row: ${ROW_H}px;`);
  });
});

// What charts/Timeline held and the roadmap now holds (lead ruling on V2-P6: the roadmap replaces it).
describe('the cycles', () => {
  it('lists each cycle on the plot, in order, with its days and the one that holds today', () => {
    const map = buildRoadmap(goals(), TODAY, 'month');
    expect(map.cycles.map((c) => c.no)).toEqual(Array.from({ length: 21 }, (_, i) => i + 1));
    expect(map.cycles[0]).toMatchObject({ no: 1, theme: 'التأسيس', start: '2026-10-31', current: true });
    expect(map.cycles.filter((c) => c.current)).toHaveLength(1);
    for (let i = 1; i < map.cycles.length; i += 1) expect(map.cycles[i]!.at).toBeGreaterThan(map.cycles[i - 1]!.at);
    expect(map.cycles).toHaveLength(21);
  });

  it('a person with no cycles has none, and nothing is current', () => {
    const map = buildRoadmap(plan({ cycles: [] }), TODAY, 'month');
    expect(map.cycles).toEqual([]);
    expect(map.cycles).toHaveLength(0);
  });
});

describe('marks that would touch stand apart', () => {
  const near = plan({
    milestones: [
      milestone('a-done', 'منجزة', { outcome_code: 'G-00000001', due_date: '2026-11-02', done: true }),
      milestone('b-late', 'متأخرة', { outcome_code: 'G-00000001', due_date: '2026-11-03' }),
      milestone('c-done', 'منجزة أخرى', { outcome_code: 'G-00000001', due_date: '2026-11-03', done: true }),
    ],
  });

  it('three marks of one goal on nearly the same days take three heights, the overdue one in the middle', () => {
    const dots = bar(buildRoadmap(near, TODAY, 'month'), 'G-00000001').milestones;
    const dy = new Map(dots.map((d) => [d.id, d.dy]));
    const sorted = [...dy.values()].sort((p, q) => p - q);
    expect(new Set(sorted).size).toBe(3);
    expect(sorted[1]! - sorted[0]!).toBeGreaterThanOrEqual(8);
    expect(sorted[2]! - sorted[1]!).toBeGreaterThanOrEqual(8);
    expect(dy.get('b-late')).toBe(0);
  });

  it('marks far apart stay on the centre of their row, and on the day scale near ones do too', () => {
    const far = plan({
      milestones: [
        milestone('far-1', 'أولى', { outcome_code: 'G-00000001', due_date: '2026-11-02', done: true }),
        milestone('far-2', 'ثانية', { outcome_code: 'G-00000001', due_date: '2027-06-02', done: true }),
      ],
    });
    expect(bar(buildRoadmap(far, TODAY, 'month'), 'G-00000001').milestones.map((d) => d.dy)).toEqual([0, 0]);
    // a day is 32 px wide on the day scale: a day apart is far enough
    const day = bar(buildRoadmap(near, TODAY, 'day'), 'G-00000001').milestones;
    expect(day.find((d) => d.id === 'a-done')?.dy).toBe(0);
  });
});

describe('a day far outside the plan', () => {
  it('is held at the nearest end of the plot, which does not stretch to reach it', () => {
    const wild = plan({
      milestones: [
        milestone('early', 'سابق', { outcome_code: 'G-00000001', due_date: '2000-01-01' }),
        milestone('late', 'لاحق', { outcome_code: 'G-00000001', due_date: '2099-12-31' }),
      ],
    });
    const map = buildRoadmap(wild, TODAY, 'year');
    const dots = bar(map, 'G-00000001').milestones;
    const early = dots.find((d) => d.id === 'early')!;
    const late = dots.find((d) => d.id === 'late')!;
    expect(early.at).toBeGreaterThanOrEqual(0);
    expect(late.at).toBeLessThanOrEqual(map.width);
    expect(early.at).toBeLessThan(late.at);
    // its own day is kept for the words
    expect(late.due).toBe('2099-12-31');
    // the plan's six years and a half, and a unit of padding at each end: nine years at most
    expect(map.width).toBeLessThanOrEqual(9 * 366 * PX_PER_DAY.year);
  });

  it('a goal far in the future is drawn to the end of the plot, its own day kept', () => {
    const map = buildRoadmap(plan({ outcomes: [outcome('G-00000001', { title: 'بعيد', track: 'الصحة', target_date: '2099-12-31' })], milestones: [], cards: [] }), TODAY, 'year');
    const row = bar(map, 'G-00000001');
    expect(row.to).toBeLessThanOrEqual(map.width);
    expect(map.width).toBeLessThanOrEqual(9 * 366 * PX_PER_DAY.year);
    expect(row.target).toBe('2099-12-31');
  });

  it('says which end a held bar or mark is held at, so the page can mark it; one inside the plot is not held', () => {
    const wild = plan({
      outcomes: [
        outcome('G-00000001', { title: 'بعيد', track: 'الصحة', target_date: '2099-12-31' }),
        outcome('G-00000002', { title: 'قريب', track: 'العمل', target_date: '2027-03-31' }),
        outcome('G-00000003', { title: 'قديم جداً', track: 'العمل', target_date: '2000-01-01' }),
      ],
      milestones: [
        milestone('early', 'سابق', { outcome_code: 'G-00000002', due_date: '2000-01-01' }),
        milestone('late', 'لاحق', { outcome_code: 'G-00000002', due_date: '2099-12-31' }),
        milestone('near', 'قريبة', { outcome_code: 'G-00000002', due_date: '2026-11-12' }),
      ],
      cards: [],
    });
    const map = buildRoadmap(wild, TODAY, 'year');
    expect(bar(map, 'G-00000001').clamped).toBe(1);
    expect(bar(map, 'G-00000002').clamped).toBe(0);
    expect(bar(map, 'G-00000003').clamped).toBe(-1);
    const dots = new Map(bar(map, 'G-00000002').milestones.map((d) => [d.id, d.clamped]));
    expect(Object.fromEntries(dots)).toEqual({ early: -1, late: 1, near: 0 });
  });
});

describe('a goal with no title', () => {
  it('is called «بلا عنوان», never by its code or its page id', () => {
    const map = buildRoadmap(
      plan({
        outcomes: [outcome('G-00000001', { title: '   ', track: 'الصحة', target_date: '2027-06-30' })],
        cards: [card('c-1', '', { outcome_codes: ['G-00000001'], target_date: '2027-01-31' }), card('c-2', ' ', { outcome_codes: [] })],
        milestones: [],
      }),
      TODAY,
      'month',
    );
    expect(bar(map, 'G-00000001').title).toBe('بلا عنوان');
    expect(bar(map, 'c-1').title).toBe('بلا عنوان');
    expect(map.undated.map((g) => g.title)).toEqual(['بلا عنوان']);
  });
});

describe('the counts the board says', () => {
  it('counts every milestone and the done ones, dated or not', () => {
    const map = buildRoadmap(plan(), TODAY, 'month');
    expect(map.totalMilestones).toBe(4);
    expect(map.doneMilestones).toBe(1);
  });
});
