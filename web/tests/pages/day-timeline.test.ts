// V3-05: the pure part of «خط اليوم» on the day board: which items go on the hour grid, which go in the
// «طوال اليوم» group, the hours drawn, and the «الآن · التالي» line.
import { describe, expect, it } from 'vitest';

import type { components } from '../../src/api/schema';
import { drawnEnd, foldLanes, hourRange, lanesFor, lanesOf, layoutDay, liveLine, moreLabel, newAtHour, toMinutes } from '../../src/pages/day/timeline';

type CalendarItem = components['schemas']['CalendarItem'];

const DAY = '2026-12-15';

const item = (over: Partial<CalendarItem>): CalendarItem => ({
  category: null,
  day: DAY,
  end: null,
  goal_ref: null,
  rest: false,
  id: `x:${Math.random()}`,
  kind: 'task',
  minutes: null,
  part: null,
  source_ref: 'r1',
  start: null,
  status: 'open',
  title: 'عنصر',
  ...over,
});

describe('toMinutes', () => {
  it('reads HH:MM as minutes of the day, and refuses anything else', () => {
    expect(toMinutes('09:30')).toBe(570);
    expect(toMinutes('00:00')).toBe(0);
    expect(toMinutes('23:59')).toBe(1439);
    expect(toMinutes('24:00')).toBeNull();
    expect(toMinutes('9:5')).toBeNull();
    expect(toMinutes(null)).toBeNull();
  });
});

describe('layoutDay', () => {
  it('puts an appointment without a start in «طوال اليوم», never on the hour 00:00', () => {
    const allDay = item({ kind: 'appointment', title: 'إجازة رسمية', start: null, source_ref: 'a1' });
    const out = layoutDay([allDay], DAY);
    expect(out.allDay.map((i) => i.title)).toEqual(['إجازة رسمية']);
    expect(out.blocks).toEqual([]);
  });

  it('leaves untimed tasks and habits off the grid (they are in the tasks and habits cards) and drops journals', () => {
    const out = layoutDay(
      [
        item({ kind: 'task', start: null }),
        item({ kind: 'habit', start: null, status: 'none' }),
        item({ kind: 'journal', start: null, status: 'written', part: 'morning' }),
        item({ kind: 'journal', start: '08:00', status: 'written', part: 'morning' }),
      ],
      DAY,
    );
    expect(out.blocks).toEqual([]);
    expect(out.allDay).toEqual([]);
  });

  it('draws timed items in order of their start, with their shape, their end and their link', () => {
    const out = layoutDay(
      [
        item({ kind: 'appointment', title: 'اجتماع', start: '14:00', end: '15:00', source_ref: 'a2' }),
        item({ kind: 'task', title: 'إرسال العرض', start: '10:00', source_ref: 't9' }),
        item({ kind: 'focus', title: 'تركيز', start: '09:00', minutes: 50, status: 'done', source_ref: 's1' }),
        item({ kind: 'habit', title: 'المشي', start: '07:30', source_ref: 'walk', status: 'done' }),
      ],
      DAY,
    );
    expect(out.blocks.map((b) => [b.title, b.start, b.end, b.shape, b.done])).toEqual([
      ['المشي', 450, 465, 'circle', true],
      ['تركيز', 540, 590, 'timer', true],
      ['إرسال العرض', 600, 630, 'square', false],
      ['اجتماع', 840, 900, 'cal', false],
    ]);
    expect(out.blocks.map((b) => b.href)).toEqual(['/habits/walk', '/focus', `/tasks?task=t9`, `/calendar?view=week&day=${DAY}&appointment=a2`]);
  });

  it('keeps only the items of the day asked for', () => {
    const out = layoutDay([item({ kind: 'appointment', start: '10:00', day: '2026-12-16' })], DAY);
    expect(out.blocks).toEqual([]);
  });

  it('an end before the start (or missing) falls back to a short block, never a negative one', () => {
    const out = layoutDay([item({ kind: 'appointment', start: '10:00', end: '09:00' })], DAY);
    expect(out.blocks[0]?.end).toBe(630);
  });
});

describe('hourRange', () => {
  it('draws 06:00 to 24:00 by default', () => {
    expect(hourRange([])).toEqual({ from: 6, to: 24 });
  });

  it('starts earlier when an item starts before 06:00, so nothing is out of reach', () => {
    const { blocks } = layoutDay([item({ kind: 'appointment', start: '04:30', end: '05:00' })], DAY);
    expect(hourRange(blocks)).toEqual({ from: 4, to: 24 });
  });
});

describe('liveLine', () => {
  const { blocks } = layoutDay(
    [
      item({ kind: 'focus', title: 'تركيز', start: '09:00', minutes: 50, status: 'done' }),
      item({ kind: 'appointment', title: 'اجتماع الربع', start: '13:30', end: '14:30' }),
      item({ kind: 'task', title: 'إرسال العرض', start: '16:00' }),
    ],
    DAY,
  );

  it('between items: free time until the next one, and the next one named', () => {
    expect(liveLine(blocks, 640)).toEqual({ now: null, next: blocks[1], freeUntil: 810 });
  });

  it('inside an item: that item is «الآن», and the one after is next', () => {
    expect(liveLine(blocks, 830)).toEqual({ now: blocks[1], next: blocks[2], freeUntil: null });
  });

  it('after the last item: nothing next, the rest of the day free', () => {
    expect(liveLine(blocks, 1200)).toEqual({ now: null, next: null, freeUntil: null });
  });

  it('a done item is not «التالي»', () => {
    const done = layoutDay([item({ kind: 'task', title: 'منجزة', start: '18:00', status: 'done' })], DAY).blocks;
    expect(liveLine(done, 600).next).toBeNull();
  });
});

describe('newAtHour', () => {
  it('opens «جديد» of the calendar on today with the hour filled in', () => {
    expect(newAtHour(9)).toBe('/calendar?new=event&time=09:00');
    expect(newAtHour(14)).toBe('/calendar?new=event&time=14:00');
  });
});

// The «now» label on the line: dark text needs the light warm fill under it (the pair contrast.test checks,
// `--c-on-warm` on `--c-warm`); on `--warm` itself it failed axe's contrast check at 1440 (V3-05 e2e).
describe('the now label of the line', () => {
  it('is set in --on-warm on --warm-fill', async () => {
    const { readFileSync } = await import('node:fs');
    const { join, resolve } = await import('node:path');
    const css = readFileSync(join(resolve(import.meta.dirname, '..', '..'), 'src', 'pages', 'day', 'board.css'), 'utf8');
    const rule = /\.tl-now-t\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/background:\s*var\(--warm-fill\)/);
    expect(rule).toMatch(/color:\s*var\(--on-warm\)/);
  });
});

// GPT review r1 #3: a block is drawn at least the height of a target (44px of a 60px hour), so the lanes are
// shared by the drawn extent, not the real end: two short blocks 5 minutes apart must not overlap on screen.
describe('the lanes of the line', () => {
  const block = (id: string, start: string, end: string) =>
    layoutDay([item({ kind: 'appointment', title: id, start, end, source_ref: id })], DAY).blocks[0]!;

  it('draws a block at least 46 minutes tall (44px target, the 1px top offset and a 1px gap)', () => {
    expect(drawnEnd(block('a', '10:15', '10:25'))).toBe(toMinutes('11:01'));
    expect(drawnEnd(block('b', '10:00', '11:30'))).toBe(toMinutes('11:30'));
  });

  it('puts 10:15–10:25 and 10:30–10:35 side by side, and blocks an hour apart in one lane', () => {
    const a = block('a', '10:15', '10:25');
    const b = { ...block('b', '10:30', '10:35'), id: 'b' };
    const near = lanesOf([{ ...a, id: 'a' }, b]);
    expect(near.get('a')).toEqual({ lane: 0, of: 2 });
    expect(near.get('b')).toEqual({ lane: 1, of: 2 });
    const apart = lanesOf([
      { ...block('c', '10:00', '10:30'), id: 'c' },
      { ...block('d', '11:00', '11:30'), id: 'd' },
    ]);
    expect([...apart.values()]).toEqual([
      { lane: 0, of: 1 },
      { lane: 0, of: 1 },
    ]);
  });
});

// Re-review of ae9b8270: a lane's link is a whole 44px target, so a run of items has no more lanes than the width
// holds at 48px each (44 and a 4px gap); the items past the last lane fold into one «+N» in that lane.
describe('the lanes folded to the width', () => {
  const at = (id: string, start: string, end: string) => ({
    ...layoutDay([item({ kind: 'appointment', title: id, start, end, source_ref: id })], DAY).blocks[0]!,
    id,
  });
  const six = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => at(id, '09:00', '09:20'));

  it('holds as many lanes as fit 48px each, and no cap while the width is unknown', () => {
    expect(lanesFor(222)).toBe(4);
    expect(lanesFor(191)).toBe(3);
    expect(lanesFor(40)).toBe(1);
    expect(lanesFor(0)).toBe(Number.POSITIVE_INFINITY);
  });

  it('keeps every item when the run fits', () => {
    const out = foldLanes(six.slice(0, 3), 4);
    expect([...out.placed.keys()]).toEqual(['a', 'b', 'c']);
    expect(out.placed.get('c')).toEqual({ lane: 2, of: 3 });
    expect(out.more).toEqual([]);
  });

  it('folds the items past the last lane into «+N» in that lane, at the run start', () => {
    const out = foldLanes(six, 4);
    expect([...out.placed.keys()]).toEqual(['a', 'b', 'c']);
    expect(out.placed.get('a')).toEqual({ lane: 0, of: 4 });
    expect(out.more).toHaveLength(1);
    expect(out.more[0]).toMatchObject({ lane: 3, of: 4, start: six[0]!.start });
    expect(out.more[0]!.items.map((b) => b.id)).toEqual(['d', 'e', 'f']);
  });

  it('with one lane, «+N» stands for the whole run', () => {
    const out = foldLanes(six.slice(0, 2), 1);
    expect(out.placed.size).toBe(0);
    expect(out.more[0]).toMatchObject({ lane: 0, of: 1 });
    expect(out.more[0]!.items).toHaveLength(2);
  });

  // round 7 (MUST): a run is a chain of overlaps; only the items past the lanes while they are full fold, and a
  // later item takes a lane that is free again
  it('folds only while the lanes are full: a later item in the same run takes the lane that freed', () => {
    const out = foldLanes([at('a', '09:00', '12:00'), at('b', '09:00', '09:20'), at('c', '09:10', '09:30'), at('d', '11:00', '11:30')], 2);
    expect(out.placed.get('a')).toEqual({ lane: 0, of: 2 });
    expect(out.placed.get('d')).toEqual({ lane: 1, of: 2 });
    expect(out.more).toHaveLength(1);
    expect(out.more[0]).toMatchObject({ lane: 1, of: 2, start: toMinutes('09:00'), end: toMinutes('09:10')! + 46 });
    expect(out.more[0]!.items.map((b) => b.id)).toEqual(['b', 'c']);
  });

  it('gives each cluster over the lanes its own «+N», at its own start', () => {
    const out = foldLanes(
      [at('a', '09:00', '13:00'), at('b', '09:00', '09:20'), at('c', '09:10', '09:30'), at('d', '11:00', '11:20'), at('e', '11:10', '11:30')],
      2,
    );
    expect([...out.placed.keys()]).toEqual(['a']);
    expect(out.more.map((m) => [m.start, m.items.map((b) => b.id)])).toEqual([
      [toMinutes('09:00'), ['b', 'c']],
      [toMinutes('11:00'), ['d', 'e']],
    ]);
    expect(new Set(out.more.map((m) => m.id)).size).toBe(2);
  });

  it('a «+N» holds its lane for as long as its items last, so an item under it folds in', () => {
    const out = foldLanes([at('a', '09:00', '12:00'), at('x', '09:00', '12:00'), at('y', '10:30', '10:40')], 2);
    expect(out.placed.get('a')).toEqual({ lane: 0, of: 2 });
    expect(out.more).toHaveLength(1);
    expect(out.more[0]).toMatchObject({ lane: 1, start: toMinutes('09:00'), end: toMinutes('12:00') });
    expect(out.more[0]!.items.map((b) => b.id)).toEqual(['x', 'y']);
  });

  // last fix before merge: the name of a «+N» is its span, from its start to the real end of the last item
  // (an item with no end counts at its start); one moment is «عند»
  describe('the name of «+N»', () => {
    const fold = (list: ReturnType<typeof at>[]) => foldLanes(list, 1).more[0]!;
    it('a span: from its start to the latest real end of its items', () => {
      expect(moreLabel(fold([at('x', '09:00', '12:00'), at('y', '10:30', '10:40')]))).toBe('2 أخرى من 09:00 إلى 12:00 · في التقويم');
    });
    it('the real end, not the 44px a short item is drawn', () => {
      expect(moreLabel(fold([at('x', '09:00', '09:05'), at('y', '09:00', '09:10')]))).toBe('2 أخرى من 09:00 إلى 09:10 · في التقويم');
    });
    it('items without an end count at their start: one moment is «عند»', () => {
      const bare = (id: string) => ({ ...layoutDay([item({ kind: 'appointment', title: id, start: '09:00', end: null, source_ref: id })], DAY).blocks[0]!, id });
      expect(moreLabel(fold([bare('x'), bare('y')]))).toBe('2 أخرى عند 09:00 · في التقويم');
    });
  });

  it('folds each run on its own: a later run that fits is untouched', () => {
    const late = at('z', '15:00', '15:30');
    const out = foldLanes([...six, late], 4);
    expect(out.placed.get('z')).toEqual({ lane: 0, of: 1 });
    expect(out.more).toHaveLength(1);
  });
});
