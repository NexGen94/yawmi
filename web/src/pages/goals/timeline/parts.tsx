// The drawn parts of «الخارطة» besides the bars: the axis (the context, the unit labels, the cycles, and the bands
// and rules of the rows), the line of today, the milestones of a row as points, and the key. The axis is for the eye;
// a screen reader reads the board's name, the bars' names and the table.

import type { RefObject } from 'preact';

import { AXIS_H, type DotState, GROUP_H, type GoalRow, type Held, type Roadmap, type RoadmapCycle, ROW_H } from '../../../goals/timeline';
import { fmt } from '../../../lib/format';
import { pointTitle, STATE_WORDS } from './words';

type X = (offset: number) => number;

/** The rows of the axis, top to bottom: the context (year, or month and year), the units, the cycles, «اليوم». */
const MAJOR_Y = 16;
const MINOR_Y = 34;
const CYCLE_TOP = 42;
const CYCLE_Y = 55;
const TODAY_Y = 72;
/** The labels sit just inside the start of their unit (to its left, in RTL); a day's number is centred on its day. */
const INSET = 4;
/** A cycle this wide (px) or more is named «الدورة N»; a narrower one shows its number alone. */
const CYCLE_NAMED = 84;

export function RoadmapAxis({ map, x }: { map: Roadmap; x: X }) {
  const day = map.scale === 'day';
  return (
    <g class="rm-axis" aria-hidden="true">
      {map.rows.map((row) =>
        row.kind === 'group' ? (
          <rect key={`b:${row.label}`} class="rm-band" x={0} y={row.y} width={map.width} height={GROUP_H} />
        ) : (
          <line key={`l:${row.id}`} class="rm-rule" x1={0} x2={map.width} y1={row.y + ROW_H} y2={row.y + ROW_H} />
        ),
      )}
      {map.minor.map((t) => (
        <line key={`t:${t.day}`} class="rm-grid" x1={x(t.at)} x2={x(t.at)} y1={AXIS_H} y2={map.height} />
      ))}
      {map.major.map((t) => (
        <text key={`M:${t.day}`} class="rm-major" x={x(t.at) - INSET} y={MAJOR_Y} text-anchor="start" direction="rtl">
          {t.label}
        </text>
      ))}
      {map.minor.map((t) => (
        <text
          key={`m:${t.day}`}
          class="rm-minor"
          x={day ? x(t.at + map.ppd / 2) : x(t.at) - INSET}
          y={MINOR_Y}
          text-anchor={day ? 'middle' : 'start'}
          direction="rtl"
        >
          {t.label}
        </text>
      ))}
      {map.cycles.map((c, i) => (
        <Cycle key={c.no} cycle={c} x={x} room={(map.cycles[i + 1]?.at ?? map.width) - c.at} />
      ))}
    </g>
  );
}

/** A cycle: a tick at its first day and its number after it; the current one has a frame round its number. */
function Cycle({ cycle, x, room }: { cycle: RoadmapCycle; x: X; room: number }) {
  const start = x(cycle.at);
  const label = room >= CYCLE_NAMED ? `الدورة ${fmt.num(cycle.no)}` : fmt.num(cycle.no);
  const frameWidth = label.length * 7 + 10;
  return (
    <g data-cycle={cycle.no} data-cycle-now={cycle.current ? '' : undefined}>
      <title>{`الدورة ${fmt.num(cycle.no)} · ${cycle.theme} · ${fmt.day(cycle.start)} إلى ${fmt.day(cycle.end)}`}</title>
      <line class="rm-cycle-tick" x1={start} x2={start} y1={CYCLE_TOP} y2={CYCLE_TOP + 18} />
      {cycle.current && <rect class="rm-cycle-frame" x={start - INSET - frameWidth} y={CYCLE_Y - 12} width={frameWidth} height={17} rx={4} />}
      <text class={cycle.current ? 'rm-cycle-no rm-cycle-no-now' : 'rm-cycle-no'} x={start - INSET - 5} y={CYCLE_Y} text-anchor="start" direction="rtl">
        {label}
      </text>
    </g>
  );
}

/** The line of today, its label at the top and its day in a title; drawn under the goals and their points. For the
 *  eye: the board's name and the table say today. */
export function RoadmapToday({ map, x, today, line }: { map: Roadmap; x: X; today: string; line: RefObject<SVGLineElement | null> }) {
  const at = x(map.today);
  return (
    <g class="rm-today" aria-hidden="true">
      <title>{`اليوم: ${fmt.day(today)}`}</title>
      <text class="rm-today-label" x={at} y={TODAY_Y} text-anchor="middle" direction="rtl">
        اليوم
      </text>
      <line ref={line} class="rm-today-line" x1={at} x2={at} y1={TODAY_Y + 4} y2={map.height} />
    </g>
  );
}

/** One milestone's symbol, by shape and not by colour alone: a filled disc (done), a ring (open), a diamond (late). */
function Mark({ state, cx, cy }: { state: DotState; cx: number; cy: number }) {
  if (state === 'done') return <circle class="rm-dot-done" cx={cx} cy={cy} r="5" />;
  if (state === 'open') return <circle class="rm-dot-open" cx={cx} cy={cy} r="4.5" />;
  return <path class="rm-dot-late" d={`M${cx} ${cy - 6}L${cx + 6} ${cy}L${cx} ${cy + 6}L${cx - 6} ${cy}Z`} />;
}

/** A small triangle beside something held at an end of the plot, pointing on past the end its day lies beyond.
 *  `base` is the side it stands on; later is to the left (RTL), so a thing held at the end points left. */
export function EdgeMark({ held, base, y }: { held: Held; base: number; y: number }) {
  const toward = -held;
  return <path class="rm-edge" d={`M${base + toward * 5} ${y}L${base} ${y - 4}L${base} ${y + 4}Z`} />;
}

/** The milestones of a row, drawn inside its goal's link: a pointer on one shows its title, a click opens the goal. */
export function RowMarks({ row, x }: { row: GoalRow; x: X }) {
  return (
    <>
      {row.milestones.map((m) => {
        const cx = x(m.at);
        const cy = row.y + ROW_H / 2 + m.dy;
        return (
          <g key={m.id} data-milestone={m.id} data-state={m.state}>
            <title>{pointTitle(m, row.title)}</title>
            <Mark state={m.state} cx={cx} cy={cy} />
            {m.clamped !== 0 && <EdgeMark held={m.clamped} base={cx - m.clamped * 8} y={cy} />}
          </g>
        );
      })}
    </>
  );
}

const KEY_STATES: DotState[] = ['done', 'open', 'late'];

export function RoadmapKey() {
  return (
    <ul class="rm-key" aria-label="مفتاح الخارطة">
      <li>
        <svg viewBox="0 0 24 16" width="24" height="16" aria-hidden="true" focusable="false">
          <rect class="rm-span" x="1" y="4" width="22" height="8" rx="3" />
          <rect class="rm-done" x="13" y="4" width="10" height="8" rx="3" />
        </svg>
        هدف وما أُنجز منه
      </li>
      {KEY_STATES.map((s) => (
        <li key={s}>
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
            <Mark state={s} cx={8} cy={8} />
          </svg>
          {`محطة ${STATE_WORDS[s]}`}
        </li>
      ))}
      <li>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
          <line class="rm-today-line" x1="8" x2="8" y1="0" y2="16" />
        </svg>
        اليوم
      </li>
      <li>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
          <EdgeMark held={1} base={11} y={8} />
        </svg>
        موعده بعد آخر الخارطة أو قبل أولها
      </li>
    </ul>
  );
}
