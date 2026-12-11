import './timeline.css';
import { toOrdinal } from '../domain/days';
import type { Day } from '../domain/types';
import { counted } from '../lib/counts';
import { fmt } from '../lib/format';
import { byCodeUnit } from '../lib/sort';
import type { CycleOut, MilestoneFull } from '../goals/types';
import { timelineSpan } from '../goals/span';
import { x } from './rtl';
import { emptyLabel } from './scale';

export interface TimelineProps {
  cycles: CycleOut[];
  milestones: MilestoneFull[];
  today: Day;
  /** What the chart shows, in Arabic. */
  label: string;
  /** `year`: the plan year that holds today (365 days from the start of the plan, at most), so the
   *  cycles and the milestones have room; `full` (default): the whole plan. The plan is the span of
   *  the cycles and the milestones themselves. */
  range?: 'year' | 'full';
  /** The title the person gave each outcome, by its code: what a point says of its goal. The code is an
   *  internal id and is never printed; with no title the point says nothing of its goal. */
  titles?: ReadonlyMap<string, string>;
}

// Geometry. The plan runs from its first day (the right edge of the plot, where reading starts) to
// its last (the left edge), both read from the data. A right gutter holds the outcome codes of the lanes.
const W = 920;
const GUTTER = 64;
const PAD_END = 24;
const PLOT = W - GUTTER - PAD_END;
const AXIS_H = 56;
const CYCLE_H = 20;
// A lane holds three rows of marks (centre, above, below), so marks of one lane that fall on the same
// days stand apart instead of one over the other (R-handover M-17).
const LANE_H = 30;
const MARK_SLOTS = [0, -8, 8] as const;
/** Marks closer than this (a mark is 12 across) are one cluster and share the rows of their lane. */
const CLUSTER_PX = 13;
const TOP = AXIS_H + CYCLE_H + 14;

interface Window {
  /** The ordinal of the first day drawn, and how many days after it the last one is. */
  start: number;
  span: number;
}

/** The days the chart draws: the whole plan (`plan`, as ordinals), or the plan year that holds `today`. */
function windowOf(plan: Window, range: 'year' | 'full', today: Day): Window {
  if (range === 'full') return plan;
  const year = Math.min(Math.floor(Math.max(0, toOrdinal(today) - plan.start) / 365), Math.floor(plan.span / 365));
  const start = plan.start + year * 365;
  return { start, span: Math.min(plan.start + plan.span, start + 364) - start };
}

/** The horizontal position of a day: every day of the window is one slot of the plot, slot 0 at the
 *  start (the right), through x() of rtl.ts. Days outside it are held at the nearest end. */
function xIn(win: Window, day: Day): number {
  const index = Math.min(win.span, Math.max(0, toOrdinal(day) - win.start));
  return PAD_END + x(index, win.span + 1, PLOT);
}

const inside = (win: Window, day: Day): boolean => toOrdinal(day) >= win.start && toOrdinal(day) <= win.start + win.span;

type PointState = 'done' | 'open' | 'late';

const STATE_WORDS: Record<PointState, string> = { done: 'منجزة', open: 'مفتوحة', late: 'متأخرة' };
const STATES: PointState[] = ['done', 'open', 'late'];

function stateOf(m: MilestoneFull, today: Day): PointState {
  if (m.done) return 'done';
  return m.due_date !== null && toOrdinal(m.due_date) < toOrdinal(today) ? 'late' : 'open';
}

/** One milestone's symbol: a filled circle (done), a hollow circle (open), a diamond (late). */
function Mark({ state, cx, cy }: { state: PointState; cx: number; cy: number }) {
  if (state === 'done') return <circle class="tl-done" cx={cx} cy={cy} r="5" />;
  if (state === 'open') return <circle class="tl-open" fill="none" cx={cx} cy={cy} r="4.5" />;
  return <path class="tl-late" fill="none" d={`M${cx} ${cy - 6}L${cx + 6} ${cy}L${cx} ${cy + 6}L${cx - 6} ${cy}Z`} />;
}

const hijriCache = new Map<string, { day: Day; year: string }[]>();

/** The first day of each Umm al-Qura year inside the plan (`plan`, as ordinals), found by reading
 *  the days once; the answer is kept per plan. */
function hijriYearStarts(plan: Window): { day: Day; year: string }[] {
  const key = `${plan.start}:${plan.span}`;
  const known = hijriCache.get(key);
  if (known) return known;
  const format = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    timeZone: 'UTC',
  });
  const found: { day: Day; year: string }[] = [];
  // A Hijri year is 354 or 355 days, so after a start the next one is not looked for in the 340 days
  // that follow: about 30 readings a year of the plan, not one per day (R-handover m-18).
  for (let ord = plan.start; ord <= plan.start + plan.span; ord += 1) {
    const date = new Date(ord * 86_400_000);
    const parts = format.formatToParts(date); // once per day, not once per part
    const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
    if (part('month') === '1' && part('day') === '1') {
      found.push({ day: date.toISOString().slice(0, 10), year: part('year') });
      ord += 340;
    }
  }
  hijriCache.set(key, found);
  return found;
}

/** A year label in the digits the person chose, without a thousands separator. */
function yearText(year: string): string {
  return fmt.num(Number(year), { useGrouping: false });
}

/** Each Gregorian year after the first starts on 1 January. */
function gregorianYearStarts(first: Day, last: Day): { day: Day; year: string }[] {
  const out: { day: Day; year: string }[] = [];
  for (let y = Number(first.slice(0, 4)) + 1; y <= Number(last.slice(0, 4)); y += 1) out.push({ day: `${y}-01-01`, year: String(y) });
  return out;
}

/** «دورة واحدة»، «دورتان»، «5 دورات»، «21 دورة». */
function cyclesText(n: number): string {
  return n === 1 ? 'دورة واحدة' : fmt.count(n, 'cycle');
}

const WEIGHT: Record<PointState, number> = { late: 0, open: 1, done: 2 };

/** The vertical offset of each mark from the centre of its lane: a mark alone sits at the centre;
 *  marks that would touch (same lane, within `CLUSTER_PX` of the one before) take the centre, then
 *  the row above, then the row below, the late ones first, so an overdue diamond is never hidden. */
export function markOffsets(marks: readonly { id: string; lane: string; cx: number; state: PointState }[]): Map<string, number> {
  const out = new Map<string, number>();
  const byLane = new Map<string, typeof marks[number][]>();
  for (const m of marks) byLane.set(m.lane, [...(byLane.get(m.lane) ?? []), m]);
  for (const lane of byLane.values()) {
    const sorted = [...lane].sort((a, b) => a.cx - b.cx);
    let cluster: typeof sorted = [];
    const close = (): void => {
      cluster
        .sort((a, b) => WEIGHT[a.state] - WEIGHT[b.state] || a.cx - b.cx || a.id.localeCompare(b.id))
        .forEach((m, i) => out.set(m.id, MARK_SLOTS[i % MARK_SLOTS.length] ?? 0));
      cluster = [];
    };
    let last = Number.NEGATIVE_INFINITY;
    for (const m of sorted) {
      if (m.cx - last >= CLUSTER_PX) close();
      cluster.push(m);
      last = m.cx;
    }
    close();
  }
  return out;
}

/** The title of the outcome a point belongs to, or `null` when none is known (the code is not shown). */
function goalTitle(code: string | null, titles: ReadonlyMap<string, string> | undefined): string | null {
  return code === null ? null : (titles?.get(code) ?? null);
}

/** The plan on one time axis: the cycles as bars, one lane per outcome with its milestones as points,
 *  years in both calendars, and today as a line. Horizontal order follows the reading direction. */
export function Timeline({ cycles, milestones, today, label, range = 'full', titles }: TimelineProps) {
  const bounds = timelineSpan({ cycles, milestones }, today);
  const plan: Window = { start: toOrdinal(bounds.start), span: toOrdinal(bounds.end) - toOrdinal(bounds.start) };
  const win = windowOf(plan, range, today);
  const xOf = (day: Day): number => xIn(win, day);
  if (cycles.length === 0 && milestones.length === 0) {
    return <svg class="chart timeline" role="img" aria-label={emptyLabel(label)} viewBox={`0 0 ${W} 40`} focusable="false" />;
  }

  const dated = milestones.filter((m) => m.due_date !== null && (range === 'full' || inside(win, m.due_date)));
  const undated = milestones.filter((m) => m.due_date === null).length;
  const codes = [...new Set(dated.map((m) => m.outcome_code ?? ''))].sort((a, b) => {
    if (a === '' || b === '') return a === '' ? 1 : -1;
    return byCodeUnit(a, b);
  });
  const lanes = new Map(codes.map((code, i) => [code, i]));
  const offsets = markOffsets(dated.map((m) => ({ id: m.page_id, lane: m.outcome_code ?? '', cx: xOf(m.due_date as Day), state: stateOf(m, today) })));
  const height = TOP + Math.max(1, codes.length) * LANE_H + 8;
  const done = milestones.filter((m) => m.done).length;
  const todayX = xOf(today);
  const years = gregorianYearStarts(bounds.start, bounds.end).filter((y) => inside(win, y.day));
  const hijri = hijriYearStarts(plan).filter((y) => inside(win, y.day));
  const sentence =
    `${label}: ${cyclesText(cycles.length)}، ${fmt.num(done)} من ${fmt.num(milestones.length)} محطة منجزة، ` +
    `اليوم ${fmt.day(today)} (${fmt.hijri(today)})`;
  const current = cycles.find((c) => toOrdinal(today) >= toOrdinal(c.start_date) && toOrdinal(today) <= toOrdinal(c.end_date));

  return (
    <div class="timeline-wrap">
      <section class="timeline-scroll" aria-label={`${label}، قابل للتمرير`} tabIndex={0}>
        {/* The outcome codes of the lanes stay at the start of the view while the chart scrolls. */}
        <div class="timeline-lanes" aria-hidden="true" style={{ '--lanes-h': `${height}px` }}>
          {codes.map((code, i) => (
            <span key={code} class="timeline-lane-code" data-lane={code} style={{ '--lane-y': `${TOP + i * LANE_H + LANE_H / 2 - 9}px` }}>
              {code === '' ? '—' : code}
            </span>
          ))}
        </div>
        <svg
          class="chart timeline"
          role="img"
          aria-label={sentence}
          viewBox={`0 0 ${W} ${height}`}
          width={W}
          height={height}
          focusable="false"
        >
          {years.map((y) => (
            <line key={y.year} class="timeline-grid" x1={xOf(y.day)} x2={xOf(y.day)} y1={AXIS_H - 6} y2={height} />
          ))}
          {years.map((y) => (
            <text key={`g${y.year}`} class="timeline-year" x={xOf(y.day)} y="14" text-anchor="middle" direction="rtl">
              {yearText(y.year)}
            </text>
          ))}
          {hijri.map((y) => (
            <text key={`h${y.year}`} class="timeline-hijri" x={xOf(y.day)} y="31" text-anchor="middle" direction="rtl">
              {`${yearText(y.year)} هـ`}
            </text>
          ))}

          {cycles.filter((c) => toOrdinal(c.end_date) >= win.start && toOrdinal(c.start_date) <= win.start + win.span).map((c) => {
            const right = xOf(c.start_date);
            const left = xOf(c.end_date);
            const isNow = current?.cycle_no === c.cycle_no;
            const width = Math.max(2, right - left - 1);
            return (
              <g key={c.cycle_no}>
                <rect
                  class={isNow ? 'timeline-cycle timeline-cycle-now' : 'timeline-cycle'}
                  data-cycle={c.cycle_no}
                  x={left}
                  y={AXIS_H}
                  width={width}
                  height={CYCLE_H}
                  rx="4"
                >
                  <title>{`الدورة ${fmt.num(c.cycle_no)} · ${c.theme} · ${fmt.day(c.start_date)} (${fmt.hijri(c.start_date)}) إلى ${fmt.day(c.end_date)} (${fmt.hijri(c.end_date)})`}</title>
                </rect>
                <line class="timeline-cycle-tick" x1={right} x2={right} y1={AXIS_H - 2} y2={AXIS_H + CYCLE_H + 2} />
                {width >= 18 && (
                  <text
                    class={isNow ? 'timeline-cycle-no timeline-cycle-no-now' : 'timeline-cycle-no'}
                    x={left + width / 2}
                    y={AXIS_H + CYCLE_H / 2 + 4}
                    text-anchor="middle"
                    direction="rtl"
                  >
                    {fmt.num(c.cycle_no)}
                  </text>
                )}
              </g>
            );
          })}

          {codes.map((code, i) => (
            <g key={code}>
              <line class="timeline-lane" x1={PAD_END} x2={W - GUTTER + 8} y1={TOP + i * LANE_H + LANE_H / 2} y2={TOP + i * LANE_H + LANE_H / 2} />
            </g>
          ))}

          <g class="timeline-today" data-x={todayX}>
            <title>{`اليوم: ${fmt.day(today)} (${fmt.hijri(today)})`}</title>
            <line class="timeline-today-line" x1={todayX} x2={todayX} y1={AXIS_H - 6} y2={height} />
            <text class="timeline-today-label" x={todayX} y={AXIS_H - 10} text-anchor="middle" direction="rtl">
              اليوم
            </text>
          </g>

          {dated.map((m) => {
            const state = stateOf(m, today);
            const cx = xOf(m.due_date as Day);
            const cy = TOP + (lanes.get(m.outcome_code ?? '') ?? 0) * LANE_H + LANE_H / 2 + (offsets.get(m.page_id) ?? 0);
            return (
              <g key={m.page_id} data-milestone={m.page_id} data-state={state} data-x={cx} data-y={cy}>
                <title>{[m.title, goalTitle(m.outcome_code, titles), STATE_WORDS[state], `${fmt.day(m.due_date as Day)} (${fmt.hijri(m.due_date as Day)})`].filter((part) => part !== null).join(' · ')}</title>
                <Mark state={state} cx={cx} cy={cy} />
              </g>
            );
          })}

        </svg>
      </section>
      <ul class="timeline-key">
        {STATES.map((s) => (
          <li key={s}>
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
              <Mark state={s} cx={8} cy={8} />
            </svg>
            {STATE_WORDS[s]}
          </li>
        ))}
      </ul>
      {undated > 0 && <p class="timeline-note">{`${counted(undated, 'milestone', 'بلا موعد', 'بلا موعد')} لا تظهر على الخط.`}</p>}
    </div>
  );
}
