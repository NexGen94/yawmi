// «خط اليوم» of the day board (V3-05, plan section 3.2): what goes on the hour grid, what goes in the
// «طوال اليوم» group (an appointment without a start, never drawn at 00:00: section 8), which hours are drawn,
// and the «الآن · التالي» line. Pure: the board reads `GET /v1/calendar` for today and passes the items in.

import type { components } from '../../api/schema';
import type { Day } from '../../domain/types';

type CalendarItem = components['schemas']['CalendarItem'];

/** The five monochrome shapes of the legend («عادة · مهمة · موعد · جلسة · راحة»). */
export type Shape = 'circle' | 'square' | 'cal' | 'timer' | 'leaf';

export interface Block {
  id: string;
  kind: CalendarItem['kind'];
  shape: Shape;
  title: string;
  /** Minutes of the day on the person's clock. */
  start: number;
  end: number;
  /** Where the item itself ends: its end on the clock, or its start when it has none (`end` gives it a length
   *  to draw). */
  until: number;
  done: boolean;
  /** Where a press on the block leads: the item itself. */
  href: string;
}

export interface DayLayout {
  /** Appointments without a start: one group above the hours. */
  allDay: CalendarItem[];
  /** Timed items, by start. */
  blocks: Block[];
}

/** The hours drawn by default: 06:00 to midnight. An item outside them widens the range. */
export const FIRST_HOUR = 6;
export const LAST_HOUR = 24;

/** A block with no end of its own: an appointment or a task lasts this long on the grid. */
const DEFAULT_MINUTES = 30;
/** A habit is a moment, drawn short. */
const HABIT_MINUTES = 15;

const SHAPE: Partial<Record<CalendarItem['kind'], Shape>> = {
  habit: 'circle',
  task: 'square',
  milestone: 'square',
  appointment: 'cal',
  focus: 'timer',
  breath: 'timer',
  meditation: 'timer',
};

const DONE: ReadonlySet<CalendarItem['status']> = new Set(['done', 'stopped']);

/** `HH:MM` as minutes of the day, or null for anything else. */
export function toMinutes(hhmm: string | null | undefined): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm ?? '');
  if (m === null) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h < 24 && min < 60 ? h * 60 + min : null;
}

/** `HH:MM` of minutes of the day. */
export function hhmm(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function hrefOf(item: CalendarItem): string {
  const ref = encodeURIComponent(item.source_ref ?? '');
  switch (item.kind) {
    case 'habit':
      return `/habits/${ref}`;
    case 'task':
      return `/tasks?task=${ref}`;
    case 'focus':
      return '/focus';
    case 'breath':
      return '/breath';
    case 'meditation':
      return '/meditate';
    case 'milestone':
      return item.goal_ref ? `/goals/${encodeURIComponent(item.goal_ref)}` : '/goals';
    default:
      // the appointment itself: the calendar opens it in its sheet (`?appointment=<id>`)
      return item.source_ref ? `/calendar?view=week&day=${item.day}&appointment=${ref}` : `/calendar?view=week&day=${item.day}`;
  }
}

function lengthOf(item: CalendarItem, start: number): number {
  const end = toMinutes(item.end);
  if (end !== null && end > start) return end - start;
  if (item.minutes !== null && item.minutes > 0) return item.minutes;
  return item.kind === 'habit' ? HABIT_MINUTES : DEFAULT_MINUTES;
}

/** The items of `day`, split into the all-day group and the timed blocks. Untimed tasks and habits are not
 *  drawn (the cards beside the line list them), and a journal is not an activity of the day. */
export function layoutDay(items: readonly CalendarItem[], day: Day): DayLayout {
  const allDay: CalendarItem[] = [];
  const blocks: Block[] = [];
  for (const item of items) {
    if (item.day !== day) continue;
    const shape = SHAPE[item.kind];
    if (shape === undefined) continue;
    const start = toMinutes(item.start);
    if (start === null) {
      if (item.kind === 'appointment') allDay.push(item);
      continue;
    }
    blocks.push({
      id: item.id,
      kind: item.kind,
      shape,
      title: item.title,
      start,
      end: Math.min(start + lengthOf(item, start), 24 * 60),
      until: Math.max(start, toMinutes(item.end) ?? start),
      done: DONE.has(item.status),
      href: hrefOf(item),
    });
  }
  blocks.sort((a, b) => a.start - b.start || a.end - b.end || (a.id < b.id ? -1 : 1));
  return { allDay, blocks };
}

/** The hours drawn: 06:00 to midnight, earlier when an item starts before six. */
export function hourRange(blocks: readonly Block[]): { from: number; to: number } {
  const earliest = blocks.reduce((min, b) => Math.min(min, Math.floor(b.start / 60)), FIRST_HOUR);
  return { from: earliest, to: LAST_HOUR };
}

export interface Live {
  /** The item that holds the current minute, if any. */
  now: Block | null;
  /** The next item still to come (a done one is not next). */
  next: Block | null;
  /** Free time lasts until this minute (the start of the next item), when nothing holds the current minute. */
  freeUntil: number | null;
}

/** «الآن · التالي» at minute `at` of the day. */
export function liveLine(blocks: readonly Block[], at: number): Live {
  const now = blocks.find((b) => b.start <= at && at < b.end && !b.done) ?? null;
  const next = blocks.find((b) => b.start > at && !b.done && b !== now) ?? null;
  return { now, next, freeUntil: now === null && next !== null ? next.start : null };
}

/** «جديد» of the calendar for today, the hour filled in (`?new=event&time=HH:MM`, the calendar's own entry).
 *  V3-02 brings the shell's «جديد» menu; once it is on main this is the one place to point at it. */
export function newAtHour(hour: number): string {
  return `/calendar?new=event&time=${hhmm(hour * 60)}`;
}

/** The least a block is drawn on the 60px hour, in minutes: the 44px target, its 1px top offset and a 1px gap
 *  (board.css, `.tl-ev-slot`). */
export const DRAWN_MINUTES = 46;

/** Where a block ends on screen: its real end, or lower when it is drawn taller than it lasts. */
export function drawnEnd(block: Pick<Block, 'start' | 'end'>): number {
  return Math.max(block.end, block.start + DRAWN_MINUTES);
}

/** The runs of blocks that overlap on screen (by their drawn extent), each block in the first lane free at its
 *  start. `blocks` come by start. */
function runsOf(blocks: readonly Block[]): { block: Block; lane: number }[][] {
  const runs: { block: Block; lane: number }[][] = [];
  let run: { block: Block; lane: number }[] = [];
  let runEnd = -1;
  for (const block of blocks) {
    if (block.start >= runEnd && run.length > 0) {
      runs.push(run);
      run = [];
    }
    const busy = new Set(run.filter((r) => drawnEnd(r.block) > block.start).map((r) => r.lane));
    let lane = 0;
    while (busy.has(lane)) lane += 1;
    run.push({ block, lane });
    runEnd = run.length === 1 ? drawnEnd(block) : Math.max(runEnd, drawnEnd(block));
  }
  if (run.length > 0) runs.push(run);
  return runs;
}

/** Lanes for blocks that overlap on screen: a run of overlapping blocks shares the width between its lanes. */
export function lanesOf(blocks: readonly Block[]): Map<string, { lane: number; of: number }> {
  const out = new Map<string, { lane: number; of: number }>();
  for (const run of runsOf(blocks)) {
    const of = run.reduce((max, r) => Math.max(max, r.lane + 1), 1);
    for (const r of run) out.set(r.block.id, { lane: r.lane, of });
  }
  return out;
}

/** The width a lane takes: a 44px target and a 4px gap (board.css, `.tl-ev-slot`). */
export const LANE_PX = 48;

/** How many lanes the items' width holds, each a whole target; no cap while the width is not known (0). */
export function lanesFor(width: number): number {
  return width > 0 ? Math.max(1, Math.floor(width / LANE_PX)) : Number.POSITIVE_INFINITY;
}

/** «+N»: the items that found every lane full, drawn as one link in the last lane from the start of the first of
 *  them to the end of the last (`end`, on screen), so the lane is seen taken for as long as it is. */
export interface MoreLane {
  id: string;
  start: number;
  end: number;
  lane: number;
  of: number;
  items: Block[];
}

/** The name of a «+N»: how many, and the span from its start to the latest real end of its items (`until`, not
 *  the height they are drawn); one moment is «عند» (last fix before merge). */
export function moreLabel(more: MoreLane): string {
  const to = more.items.reduce((latest, b) => Math.max(latest, b.until), more.start);
  const when = to > more.start ? `من ${hhmm(more.start)} إلى ${hhmm(to)}` : `عند ${hhmm(more.start)}`;
  return `${more.items.length} أخرى ${when} · في التقويم`;
}

/** The lanes of `lanesOf`, folded to `maxLanes` (re-review of ae9b8270: no lane under a target). A run that fits
 *  is as `lanesOf` draws it. A run that needs more lanes is laid again over `maxLanes` lanes: each item takes the
 *  first lane free at its start; when none is free it folds into a «+N» in the last lane, which takes the item
 *  that was there and holds the lane until its items end (round 7: only what overlaps while the lanes are full
 *  folds, a later item takes a lane that freed, and each such cluster has its own «+N» at its own start). */
export function foldLanes(blocks: readonly Block[], maxLanes: number): { placed: Map<string, { lane: number; of: number }>; more: MoreLane[] } {
  const placed = new Map<string, { lane: number; of: number }>();
  const more: MoreLane[] = [];
  for (const run of runsOf(blocks)) {
    const need = run.reduce((max, r) => Math.max(max, r.lane + 1), 1);
    if (need <= maxLanes) {
      for (const r of run) placed.set(r.block.id, { lane: r.lane, of: need });
      continue;
    }
    const last = maxLanes - 1;
    // what holds each lane now: a block or a «+N», and where it ends on screen
    const lanes: ({ end: number; block: Block } | { end: number; more: MoreLane })[] = [];
    for (const { block } of run) {
      let lane = 0;
      while (lane < maxLanes && (lanes[lane]?.end ?? -1) > block.start) lane += 1;
      if (lane < maxLanes) {
        placed.set(block.id, { lane, of: maxLanes });
        lanes[lane] = { end: drawnEnd(block), block };
        continue;
      }
      const held = lanes[last]!;
      if ('more' in held) {
        held.more.items.push(block);
        held.more.end = Math.max(held.more.end, drawnEnd(block));
        held.end = held.more.end;
        continue;
      }
      placed.delete(held.block.id);
      const fold: MoreLane = {
        id: `more-${held.block.id}`,
        start: held.block.start,
        end: Math.max(held.end, drawnEnd(block)),
        lane: last,
        of: maxLanes,
        items: [held.block, block],
      };
      more.push(fold);
      lanes[last] = { end: fold.end, more: fold };
    }
  }
  return { placed, more };
}
