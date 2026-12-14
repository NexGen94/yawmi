// «الخارطة» of the goals page (V2-P6, D-158 item 5): the goals on one time axis, grouped by category, on a scale the
// person picks and keeps in ?scale=. The plot is SVG (positions are geometry, not inline styles); the column of
// category and goal names beside it is HTML that stays at the start of the panel while the plot scrolls under it.
// Each goal is a link: a click or Enter opens it; the goals are one keyboard stop, the arrows move between them.
// A table of the same data is there for a screen reader.

import './roadmap.css';
import type { TargetedKeyboardEvent, TargetedMouseEvent } from 'preact';
import { useLocation } from 'preact-iso';
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';

import { flip } from '../../../charts/rtl';
import type { Day } from '../../../domain/types';
import { buildRoadmap, type GoalRow, type GroupRow, parseScale, ROW_H, type Roadmap as RoadmapModel, type Scale, SCALES } from '../../../goals/timeline';
import type { GoalsOut } from '../../../goals/types';
import { Segmented } from '../../../ui/Segmented';
import { rowStep } from '../../../ui/direction';
import { centre, reveal, usePlotRoom } from './board';
import { RoadmapAxis, RoadmapDots, RoadmapKey } from './parts';
import { RoadmapTable } from './RoadmapTable';
import { barName, hiddenNote } from './words';

export interface RoadmapProps {
  goals: GoalsOut;
  today: Day;
}

/** The category each goal row sits under. */
function categories(map: RoadmapModel): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  let current = '';
  for (const row of map.rows) {
    if (row.kind === 'group') current = row.label;
    else out.set(row.id, current);
  }
  return out;
}

const goalRows = (map: RoadmapModel): GoalRow[] => map.rows.flatMap((r) => (r.kind === 'group' ? [] : [r]));

/** The key that moves the focus from goal `index` of `count`, or `null` for a key that does not. */
function nextIndex(event: TargetedKeyboardEvent<Element>, index: number, count: number): number | null {
  if (event.key === 'Home') return 0;
  if (event.key === 'End') return count - 1;
  const step = rowStep(event.key, event.currentTarget);
  if (step === 0) return null;
  return Math.min(count - 1, Math.max(0, index + step));
}

/** A click that opens a goal in this tab: no modifier, the main button. The others are the browser's. */
const plainClick = (event: TargetedMouseEvent<Element>): boolean => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

export function Roadmap({ goals, today }: RoadmapProps) {
  const location = useLocation();
  const scale = parseScale(location.query?.scale);
  const panel = useRef<HTMLDivElement>(null);
  const side = useRef<HTMLDivElement>(null);
  const todayLine = useRef<SVGLineElement>(null);
  // The plot at the scale's own width; stretched to the panel when the panel is wider.
  const base = useMemo(() => buildRoadmap(goals, today, scale), [goals, today, scale]);
  const room = usePlotRoom(panel, side, base.rows.length > 0);
  const map = useMemo(() => (room > base.width ? buildRoadmap(goals, today, scale, room) : base), [base, goals, today, scale, room]);
  const rows = goalRows(map);
  const [active, setActive] = useState(0);
  const focused = Math.min(active, Math.max(0, rows.length - 1));

  // Today in the middle of the free part of the panel, on the first drawing and on each change of scale.
  useLayoutEffect(() => {
    if (panel.current && todayLine.current) centre(panel.current, side.current, todayLine.current);
  }, [scale, map.width]);

  const choose = (next: Scale): void => location.route(`/goals?view=timeline&scale=${next}`, true);

  const focusGoal = (index: number): void => {
    setActive(index);
    const el = panel.current?.querySelectorAll<SVGElement>('[data-goal]')[index];
    if (!el) return;
    el.focus();
    if (panel.current) reveal(panel.current, side.current, el);
  };

  const onKeyDown = (event: TargetedKeyboardEvent<Element>, index: number, href: string): void => {
    if (event.key === 'Enter') {
      event.preventDefault();
      location.route(href);
      return;
    }
    const next = nextIndex(event, index, rows.length);
    if (next === null) return;
    event.preventDefault();
    focusGoal(next);
  };

  const onClick = (event: TargetedMouseEvent<Element>, href: string): void => {
    if (!plainClick(event)) return;
    event.preventDefault();
    location.route(href);
  };

  const names = categories(map);
  const notes = hiddenNote(map.undated, map.hiddenMilestones);
  const x = (offset: number): number => flip(offset, map.width);

  return (
    <div class="rm">
      <div class="rm-controls">
        <Segmented label="المقياس" options={SCALES} value={scale} onChange={choose} />
      </div>
      {map.rows.length === 0 ? (
        <p class="rm-empty">لا أهداف لها موعد تظهر به على الخارطة بعد.</p>
      ) : (
        <section class="rm-board" data-scale={scale} data-scroller="" ref={panel} aria-label="الخارطة، تمرَّر أفقياً">
          <div class="rm-inner">
            <div class="rm-side" ref={side} aria-hidden="true">
              <div class="rm-side-axis" />
              {map.rows.map((row) =>
                row.kind === 'group' ? (
                  <SideGroup key={`g:${row.label}`} row={row} />
                ) : (
                  <div key={row.id} class={row.depth === 1 ? 'rm-side-goal rm-side-card' : 'rm-side-goal'} title={row.title}>
                    {row.title}
                  </div>
                ),
              )}
            </div>
            <svg class="rm-plot" width={map.width} height={map.height} viewBox={`0 0 ${map.width} ${map.height}`} focusable="false">
              <RoadmapAxis map={map} x={x} />
              <g class="rm-today" aria-hidden="true">
                <line ref={todayLine} class="rm-today-line" x1={x(map.today)} x2={x(map.today)} y1={14} y2={map.height} />
              </g>
              {rows.map((row, index) => (
                <a
                  key={row.id}
                  class={row.kind === 'card' ? 'rm-goal rm-goal-card' : 'rm-goal'}
                  href={row.href}
                  data-goal={row.id}
                  data-inverted={row.inverted ? 'true' : 'false'}
                  tabindex={index === focused ? 0 : -1}
                  aria-label={barName(row, names.get(row.id) ?? '')}
                  onClick={(event) => onClick(event, row.href)}
                  onKeyDown={(event) => onKeyDown(event, index, row.href)}
                  onFocus={() => setActive(index)}
                >
                  <Bar row={row} x={x} />
                </a>
              ))}
              <RoadmapDots rows={rows} x={x} />
            </svg>
          </div>
        </section>
      )}
      {map.rows.length > 0 && <RoadmapKey />}
      {notes.length > 0 && (
        <p class="rm-note">
          {notes.map((line) => (
            <span key={line}>{line}</span>
          ))}
        </p>
      )}
      <RoadmapTable map={map} today={today} />
    </div>
  );
}

function SideGroup({ row }: { row: GroupRow }) {
  return (
    <div class="rm-side-group" title={row.label}>
      <span class="rm-side-group-name">{row.label}</span>
    </div>
  );
}

/** Half the height of a big goal's bar and of a card's; the hit area of either is the whole row. */
const BAR_HALF = { outcome: 10, card: 7 } as const;
const HIT_MIN = 44;

/** A goal's bar: its whole span, the part done over it, and a hit area the height of its row (44 px at least wide). */
function Bar({ row, x }: { row: GoalRow; x: (offset: number) => number }) {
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
    </>
  );
}
