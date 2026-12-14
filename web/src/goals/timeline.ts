// The roadmap of the goals page (V2-P6, D-158 item 5): one group of rows per category (the `track` a person gave a
// big goal), each goal a bar from the plan's start to the end of its target day, its milestones points on its row,
// and today a line, on a scale the person picks (day, month, quarter, year). A goal has no start day of its own in
// the contract, so its bar starts where its pace line does: the plan's start (`planSpan`, the first day of the first
// cycle, else today). Pure geometry: every position here is an offset in CSS px from the inline start of the plot
// (the right edge in RTL); the page flips it once, through charts/rtl.ts.

import { dayOfMonthOf, fromOrdinal, toOrdinal } from '../domain/days';
import type { Day } from '../domain/types';
import { fmt } from '../lib/format';
import { planSpan } from './span';
import type { CardFull, GoalOutcome, GoalsOut, MilestoneFull } from './types';

export type Scale = 'day' | 'month' | 'quarter' | 'year';

export const SCALES: readonly { value: Scale; label: string }[] = [
  { value: 'day', label: 'يومي' },
  { value: 'month', label: 'شهري' },
  { value: 'quarter', label: 'ربعي' },
  { value: 'year', label: 'سنوي' },
];

export const DEFAULT_SCALE: Scale = 'month';

/** The scale written in `?scale=`, or the default for anything else. */
export const parseScale = (raw: string | undefined): Scale => SCALES.find((s) => s.value === raw)?.value ?? DEFAULT_SCALE;

/** How wide one day is on each scale: a day's number fits its slot, a month's name, a quarter's, a year's. */
export const PX_PER_DAY: Readonly<Record<Scale, number>> = { day: 32, month: 4, quarter: 1.4, year: 0.5 };

/** The heights of the bands, in CSS px. roadmap.css repeats them (`--rm-axis`, `--rm-group`, `--rm-row`): the side
 *  column of names is HTML and the plot is SVG, and their rows line up only while the two agree. */
export const AXIS_H = 80;
export const GROUP_H = 36;
export const ROW_H = 44;

/** A bar is never thinner than this, so a goal of one day (or one that ends before the plan) can still be seen. */
const MIN_BAR = 8;
/** A context label at the very start of the plot is dropped when the next one is closer than this. */
const LABEL_GAP = 120;

export type DotState = 'done' | 'open' | 'late';

/** Where a day outside the plot is held: -1 at its start (earlier), 1 at its end (later), 0 inside it. */
export type Held = -1 | 0 | 1;

export interface RoadmapDot {
  id: string;
  title: string;
  due: Day;
  state: DotState;
  /** The middle of its day, held inside the plot. */
  at: number;
  /** Up or down from the middle of its row, so marks that would touch stand apart: 0, -8 or 8. */
  dy: number;
  /** Its day is outside the plot and it is held at an end: -1 the start, 1 the end, 0 not held. */
  clamped: Held;
}

export interface RoadmapCycle {
  no: number;
  theme: string;
  start: Day;
  end: Day;
  /** The start of its first day, held inside the plot. */
  at: number;
  /** Today is one of its days. */
  current: boolean;
}

export interface RoadmapGoal {
  kind: 'outcome' | 'card';
  id: string;
  title: string;
  href: string;
  /** The category as the person wrote it, trimmed; empty when there is none. */
  track: string;
}

export interface GoalRow extends RoadmapGoal {
  kind: 'outcome' | 'card';
  /** 0 for a big goal, 1 for a card drawn under its big goal. */
  depth: 0 | 1;
  start: Day;
  target: Day;
  /** The bar, from the start of its first day to the end of its last. */
  from: number;
  to: number;
  /** The goal ends before the plan starts: the bar is a short mark at its target day. */
  inverted: boolean;
  /** Its target day is outside the plot and the bar is held at an end: -1 the start, 1 the end, 0 not held. */
  clamped: Held;
  /** 0 to 1, or `null` when there is nothing to measure. */
  progress: number | null;
  milestones: RoadmapDot[];
  y: number;
}

export interface GroupRow {
  kind: 'group';
  label: string;
  /** How many goals are drawn under it. */
  count: number;
  y: number;
}

export type RoadmapRow = GroupRow | GoalRow;

export interface Tick {
  day: Day;
  at: number;
  label: string;
}

export interface Roadmap {
  scale: Scale;
  start: Day;
  end: Day;
  /** CSS px per day: the scale's, or more when the plot is stretched to fill its panel. */
  ppd: number;
  width: number;
  height: number;
  /** The middle of today. */
  today: number;
  /** The unit labels (each day, month, quarter or year) and the context above them (the month, the year). */
  minor: Tick[];
  major: Tick[];
  rows: RoadmapRow[];
  /** The goals with no day to draw them on, in the order they come. */
  undated: RoadmapGoal[];
  /** The milestones not drawn: no due day, no big goal, or a big goal that is not drawn. */
  hiddenMilestones: number;
  /** The cycles with a day on the plot, in order. */
  cycles: RoadmapCycle[];
  /** All milestones and the done ones, drawn or not: what the board says it holds. */
  totalMilestones: number;
  doneMilestones: number;
}

export const NO_CATEGORY = 'بلا فئة';

const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'] as const;

const ordinalOf = (day: string | null | undefined): number | null => {
  if (day === null || day === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  try {
    return toOrdinal(day);
  } catch {
    return null;
  }
};

const yearText = (year: number): string => fmt.num(year, { useGrouping: false });
const yearOf = (ordinal: number): number => Number(fromOrdinal(ordinal).slice(0, 4));
/** The month of the year, 0 to 11. */
const monthOf = (ordinal: number): number => Number(fromOrdinal(ordinal).slice(5, 7)) - 1;
const dayOn = (year: number, month: number, date = 1): number => toOrdinal(`${year}-${String(month + 1).padStart(2, '0')}-${String(date).padStart(2, '0')}`);

/** The first day of the unit of `scale` that holds `ordinal`. */
function unitStart(scale: Scale, ordinal: number): number {
  if (scale === 'day') return ordinal;
  const year = yearOf(ordinal);
  if (scale === 'year') return dayOn(year, 0);
  const month = monthOf(ordinal);
  return dayOn(year, scale === 'quarter' ? month - (month % 3) : month);
}

/** The first day of the unit after the one that starts on `start`. */
function nextUnit(scale: Scale, start: number): number {
  if (scale === 'day') return start + 1;
  const year = yearOf(start);
  if (scale === 'year') return dayOn(year + 1, 0);
  const month = monthOf(start) + (scale === 'quarter' ? 3 : 1);
  return month >= 12 ? dayOn(year + 1, month - 12) : dayOn(year, month);
}

/** The plot's days: whole units of the scale around `first` and `last`; a day scale keeps three days either side. */
function padded(scale: Scale, first: number, last: number): { start: number; end: number } {
  if (scale === 'day') return { start: first - 3, end: last + 3 };
  return { start: unitStart(scale, first), end: nextUnit(scale, unitStart(scale, last)) - 1 };
}

const STATE_RANK: Record<DotState, number> = { late: 0, open: 1, done: 2 };

function dotState(m: MilestoneFull, today: number): DotState {
  if (m.done) return 'done';
  return (ordinalOf(m.due_date) ?? today) < today ? 'late' : 'open';
}

const finite = (n: number | null | undefined): number | null => (n !== null && n !== undefined && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : null);

function outcomeProgress(o: GoalOutcome): number | null {
  return finite(o.aggregate?.completion ?? null) ?? finite(o.completion);
}

function cardProgress(c: CardFull): number | null {
  return c.milestones_total > 0 ? finite(c.milestones_done / c.milestones_total) : null;
}

interface Placed {
  goal: RoadmapGoal;
  depth: 0 | 1;
  target: number | null;
  progress: number | null;
  milestones: MilestoneFull[];
}

/** What a goal with no title is called: never its code or page id, which mean nothing to the person. */
export const UNTITLED = 'بلا عنوان';

const titleOf = (title: string): string => (title.trim() === '' ? UNTITLED : title.trim());

/** The goals in drawing order, grouped by category: each big goal, then the cards whose first big goal it is; the
 *  cards with no known big goal last, under «بلا فئة». */
function placeGoals(goals: GoalsOut): Map<string, Placed[]> {
  const groups = new Map<string, Placed[]>();
  const add = (track: string, placed: Placed): void => {
    const label = track === '' ? NO_CATEGORY : track;
    groups.set(label, [...(groups.get(label) ?? []), placed]);
  };
  const known = new Map(goals.outcomes.map((o) => [o.code, o]));
  const cardsOf = new Map<string, CardFull[]>();
  const loose: CardFull[] = [];
  for (const c of goals.cards) {
    const owner = c.outcome_codes.find((code) => known.has(code));
    if (owner === undefined) loose.push(c);
    else cardsOf.set(owner, [...(cardsOf.get(owner) ?? []), c]);
  }
  const placeCard = (c: CardFull, track: string, depth: 0 | 1): Placed => ({
    goal: { kind: 'card', id: c.page_id, title: titleOf(c.title), href: `/goals/${encodeURIComponent(c.page_id)}`, track },
    depth,
    target: ordinalOf(c.target_date),
    progress: cardProgress(c),
    milestones: [],
  });
  const seen = new Set<string>();
  for (const o of goals.outcomes) {
    if (seen.has(o.code)) continue;
    seen.add(o.code);
    const track = o.track.trim();
    add(track, {
      goal: { kind: 'outcome', id: o.code, title: titleOf(o.title), href: `/goals/${encodeURIComponent(o.code)}`, track },
      depth: 0,
      target: ordinalOf(o.target_date),
      progress: outcomeProgress(o),
      milestones: goals.milestones.filter((m) => m.outcome_code === o.code),
    });
    for (const c of cardsOf.get(o.code) ?? []) add(track, placeCard(c, track, 1));
  }
  for (const c of loose) add('', placeCard(c, '', 0));
  return groups;
}

/** The unit labels of the plot, one at the start of each unit. */
function minorTicks(scale: Scale, start: number, end: number, at: (o: number) => number): Tick[] {
  const out: Tick[] = [];
  for (let o = unitStart(scale, start); o <= end; o = nextUnit(scale, o)) {
    if (o < start) continue;
    out.push({ day: fromOrdinal(o), at: at(o), label: minorLabel(scale, o) });
  }
  return out;
}

function minorLabel(scale: Scale, o: number): string {
  if (scale === 'day') return fmt.num(dayOfMonthOf(o));
  if (scale === 'month') return MONTHS[monthOf(o)] ?? '';
  if (scale === 'quarter') return `الربع ${fmt.num(Math.floor(monthOf(o) / 3) + 1)}`;
  return yearText(yearOf(o));
}

/** The context above the unit labels: the month and year of a day scale, the year of a month or quarter scale. It
 *  starts at the plot's first day too, unless the next label is too close to it. A year scale has none. */
function majorTicks(scale: Scale, start: number, end: number, at: (o: number) => number): Tick[] {
  if (scale === 'year') return [];
  const unit: Scale = scale === 'day' ? 'month' : 'year';
  const label = (o: number): string => (scale === 'day' ? `${MONTHS[monthOf(o)] ?? ''} ${yearText(yearOf(o))}` : yearText(yearOf(o)));
  const out: Tick[] = [];
  for (let o = nextUnit(unit, unitStart(unit, start)); o <= end; o = nextUnit(unit, o)) out.push({ day: fromOrdinal(o), at: at(o), label: label(o) });
  if (unitStart(unit, start) === start || out.length === 0 || (out[0]?.at ?? 0) - at(start) >= LABEL_GAP) {
    out.unshift({ day: fromOrdinal(start), at: at(start), label: label(start) });
  }
  return out;
}

/** Every day the plot must hold: the plan's start, each drawn target and milestone, and today. */
function extent(groups: Map<string, Placed[]>, planStart: number, today: number, hold: (o: number) => number): { first: number; last: number } {
  const days = [planStart, today];
  for (const placed of [...groups.values()].flat()) {
    if (placed.target === null) continue;
    days.push(hold(placed.target));
    for (const m of placed.milestones) {
      const due = ordinalOf(m.due_date);
      if (due !== null) days.push(hold(due));
    }
  }
  return { first: Math.min(...days), last: Math.max(...days) };
}

/** The days the plot can reach: half a year before the plan's start (or today, the earlier) to six years after the
 *  later of the two. A day outside is held at the nearest end, so one stray date never stretches the plot to 2099. */
function holder(planStart: number, today: number): (o: number) => number {
  const lo = Math.min(planStart, today) - 183;
  const hi = Math.max(planStart, today) + 6 * 366;
  return (o) => Math.min(hi, Math.max(lo, o));
}

/** Which end `hold` held `o` at, if it held it. */
const heldAt = (hold: (o: number) => number, o: number): Held => Math.sign(o - hold(o)) as Held;

/** Marks of one row closer than this (in px) would touch. */
const CLUSTER_PX = 13;
const MARK_SLOTS = [0, -8, 8] as const;

/** The height offset of each mark of a row (sorted by `at`): a mark alone sits on the middle; marks that would touch
 *  take the middle, then above, then below, the late ones first, so an overdue mark is never hidden. */
function spread(dots: RoadmapDot[]): RoadmapDot[] {
  const out: RoadmapDot[] = [];
  let cluster: RoadmapDot[] = [];
  const close = (): void => {
    const ranked = [...cluster].sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || a.at - b.at || a.id.localeCompare(b.id));
    ranked.forEach((d, i) => out.push({ ...d, dy: MARK_SLOTS[i % MARK_SLOTS.length] ?? 0 }));
    cluster = [];
  };
  let last = Number.NEGATIVE_INFINITY;
  for (const d of dots) {
    if (d.at - last >= CLUSTER_PX) close();
    cluster.push(d);
    last = d.at;
  }
  close();
  return out.sort((a, b) => a.at - b.at || STATE_RANK[a.state] - STATE_RANK[b.state] || a.id.localeCompare(b.id));
}

/** The cycles with a day between `start` and `end`, placed. */
function placeCycles(goals: GoalsOut, start: number, end: number, today: number, at: (o: number) => number): RoadmapCycle[] {
  return goals.cycles
    .flatMap((c): RoadmapCycle[] => {
      const from = ordinalOf(c.start_date);
      const to = ordinalOf(c.end_date);
      if (from === null || to === null || to < start || from > end) return [];
      return [{ no: c.cycle_no, theme: c.theme, start: c.start_date, end: c.end_date, at: at(Math.max(from, start)), current: from <= today && today <= to }];
    })
    .sort((a, b) => a.at - b.at);
}

interface RowsOut {
  rows: RoadmapRow[];
  undated: RoadmapGoal[];
  drawnMilestones: number;
}

interface Placing {
  planStart: number;
  today: number;
  at: (o: number) => number;
  ppd: number;
  hold: (o: number) => number;
}

function buildRows(groups: Map<string, Placed[]>, place: Placing): RowsOut {
  const rows: RoadmapRow[] = [];
  const undated: RoadmapGoal[] = [];
  let y = AXIS_H;
  let drawnMilestones = 0;
  for (const [label, members] of groups) {
    const dated = members.filter((p) => p.target !== null);
    undated.push(...members.filter((p) => p.target === null).map((p) => p.goal));
    if (dated.length === 0) continue;
    rows.push({ kind: 'group', label, count: dated.length, y });
    y += GROUP_H;
    for (const p of dated) {
      const row = goalRow(p, place, y);
      drawnMilestones += row.milestones.length;
      rows.push(row);
      y += ROW_H;
    }
  }
  return { rows, undated, drawnMilestones };
}

function goalRow(p: Placed, place: Placing, y: number): GoalRow {
  const { planStart, today, at, ppd, hold } = place;
  const target = p.target as number;
  const inverted = target < planStart;
  const from = at(hold(inverted ? target : planStart));
  const to = Math.max(at(hold(target) + 1), from + MIN_BAR);
  const milestones = spread(
    p.milestones
      .flatMap((m): RoadmapDot[] => {
        const due = ordinalOf(m.due_date);
        if (due === null) return [];
        return [{ id: m.page_id, title: m.title, due: fromOrdinal(due), state: dotState(m, today), at: at(hold(due)) + ppd / 2, dy: 0, clamped: heldAt(hold, due) }];
      })
      .sort((a, b) => a.at - b.at),
  );
  return {
    ...p.goal,
    depth: p.depth,
    start: fromOrdinal(inverted ? target : planStart),
    target: fromOrdinal(target),
    from,
    to,
    inverted,
    clamped: heldAt(hold, target),
    progress: p.progress,
    milestones,
    y,
  };
}

/** The roadmap of `goals` on `scale`, as of `today`. `minWidth` is the width of the panel the plot sits in: a plot
 *  that would be narrower is stretched to fill it, so a short plan on a coarse scale never leaves a gap. */
export function buildRoadmap(goals: GoalsOut, today: Day, scale: Scale, minWidth = 0): Roadmap {
  const now = toOrdinal(today);
  const planStart = toOrdinal(planSpan(goals, today).start);
  const groups = placeGoals(goals);
  const hold = holder(planStart, now);
  const { first, last } = extent(groups, planStart, now, hold);
  const { start, end } = padded(scale, first, last);
  const days = end - start + 1;
  const ppd = Math.max(PX_PER_DAY[scale], minWidth > 0 ? minWidth / days : 0);
  const at = (o: number): number => (o - start) * ppd;
  const { rows, undated, drawnMilestones } = buildRows(groups, { planStart, today: now, at, ppd, hold });
  const last_ = rows[rows.length - 1];
  return {
    scale,
    start: fromOrdinal(start),
    end: fromOrdinal(end),
    ppd,
    width: days * ppd,
    height: last_ === undefined ? AXIS_H : last_.y + (last_.kind === 'group' ? GROUP_H : ROW_H),
    today: at(now) + ppd / 2,
    minor: minorTicks(scale, start, end, at),
    major: majorTicks(scale, start, end, at),
    rows,
    undated,
    hiddenMilestones: goals.milestones.length - drawnMilestones,
    cycles: placeCycles(goals, start, end, now, at),
    totalMilestones: goals.milestones.length,
    doneMilestones: goals.milestones.filter((m) => m.done).length,
  };
}
