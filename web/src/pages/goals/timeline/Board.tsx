// The roadmap's panel: the column of category and goal names (HTML, sticky at the panel's inline start, hidden from
// a screen reader, which reads the bars' names) beside the plot (SVG: the axis with the cycles, the line of today,
// the goals as links with their milestones as points inside them). Only the panel scrolls sideways; today is brought to
// the middle of the part the column leaves free on the first drawing and on each change of scale. A bar or a point
// whose day is beyond the plot is held at its end with a small mark pointing on past it.

import type { RefObject } from 'preact';
import { useLayoutEffect, useMemo, useRef } from 'preact/hooks';

import { flip } from '../../../charts/rtl';
import { type GoalRow, type Roadmap, ROW_H, type Scale } from '../../../goals/timeline';
import { centre } from './scroll';
import { useGoalNavigation } from './navigation';
import { EdgeMark, RoadmapAxis, RoadmapToday, RowMarks } from './parts';
import { barName, boardName, categoriesOf } from './words';

type X = (offset: number) => number;

export interface BoardProps {
  map: Roadmap;
  today: string;
  scale: Scale;
  panel: RefObject<HTMLElement | null>;
  side: RefObject<HTMLDivElement | null>;
}

export function Board({ map, today, scale, panel, side }: BoardProps) {
  const todayLine = useRef<SVGLineElement>(null);
  const rows = map.rows.flatMap((r) => (r.kind === 'group' ? [] : [r]));
  const nav = useGoalNavigation(panel, side, rows.length);
  const names = categoriesOf(map.rows);
  const x: X = (offset) => flip(offset, map.width);
  // The axis is the heaviest part (a label a day on the day scale); a move between the goals leaves it as it is.
  const axis = useMemo(() => <RoadmapAxis map={map} x={(offset) => flip(offset, map.width)} />, [map]);

  useLayoutEffect(() => {
    if (panel.current && todayLine.current) centre(panel.current, side.current, todayLine.current);
  }, [scale, map.width]);

  return (
    <section
      class="rm-board"
      data-scale={scale}
      data-scroller=""
      ref={panel}
      aria-label={boardName(map, today)}
      onPointerDown={nav.onPointerDown}
      onPointerUp={nav.onPointerUp}
      onPointerCancel={nav.onPointerUp}
    >
      <div class="rm-inner">
        <SideColumn map={map} side={side} />
        <svg class="rm-plot" width={map.width} height={map.height} viewBox={`0 0 ${map.width} ${map.height}`} focusable="false">
          {axis}
          <RoadmapToday map={map} x={x} today={today} line={todayLine} />
          {rows.map((row, index) => (
            <a
              key={row.id}
              class={row.kind === 'card' ? 'rm-goal rm-goal-card' : 'rm-goal'}
              href={row.href}
              data-goal={row.id}
              data-inverted={row.inverted ? 'true' : 'false'}
              tabindex={index === nav.focused ? 0 : -1}
              aria-label={barName(row, names.get(row.id) ?? '')}
              onClick={(event) => nav.onClick(event, row.href)}
              onKeyDown={(event) => nav.onKeyDown(event, index, row.href)}
              onFocus={(event) => nav.onFocus(event, index)}
            >
              <Bar row={row} x={x} />
              <RowMarks row={row} x={x} />
            </a>
          ))}
        </svg>
      </div>
    </section>
  );
}

/** The names beside the plot: a band per category and a line per goal, a card set in under its big goal. */
function SideColumn({ map, side }: { map: Roadmap; side: RefObject<HTMLDivElement | null> }) {
  return (
    <div class="rm-side" ref={side} aria-hidden="true">
      <div class="rm-side-axis" />
      {map.rows.map((row) =>
        row.kind === 'group' ? (
          <div key={`g:${row.label}`} class="rm-side-group" title={row.label}>
            <span class="rm-side-group-name">{row.label}</span>
          </div>
        ) : (
          <div key={row.id} class={row.depth === 1 ? 'rm-side-goal rm-side-card' : 'rm-side-goal'} title={row.title}>
            {row.title}
          </div>
        ),
      )}
    </div>
  );
}

/** Half the height of a big goal's bar and of a card's; the hit area of either is the whole row. */
const BAR_HALF = { outcome: 10, card: 7 } as const;
const HIT_MIN = 44;

/** A goal's bar: its whole span, the part done over it, and a hit area the height of its row (44 px at least wide). */
function Bar({ row, x }: { row: GoalRow; x: X }) {
  const right = x(row.from);
  const left = x(row.to);
  const width = right - left;
  const mid = row.y + ROW_H / 2;
  const half = BAR_HALF[row.kind];
  const hitWidth = Math.max(width, HIT_MIN);
  const done = row.progress === null ? 0 : width * row.progress;
  return (
    <>
      <rect class="rm-hit" x={right - hitWidth + (hitWidth - width) / 2} y={row.y} width={hitWidth} height={ROW_H} />
      <rect class={row.inverted ? 'rm-span rm-span-early' : 'rm-span'} x={left} y={mid - half} width={width} height={half * 2} rx={4} />
      {done > 0 && <rect class="rm-done" x={right - done} y={mid - half} width={done} height={half * 2} rx={4} />}
      {row.clamped !== 0 && <EdgeMark held={row.clamped} base={row.clamped === 1 ? left - 2 : right + 2} y={mid} />}
    </>
  );
}
