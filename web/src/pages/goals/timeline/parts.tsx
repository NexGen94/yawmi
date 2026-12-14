// The drawn parts of «الخارطة» besides the bars: the axis (unit labels, the context above them, a recessive grid and
// the bands of the categories), the milestones as points, and the key. All of it is for the eye: a screen reader
// reads the bars' names and the table.

import { fmt } from '../../../lib/format';
import { AXIS_H, type DotState, GROUP_H, type GoalRow, type Roadmap, ROW_H } from '../../../goals/timeline';
import { STATE_WORDS } from './words';

type X = (offset: number) => number;

/** The labels sit just inside the start of their unit (to its left, in RTL); a day's number is centred on its day. */
const INSET = 4;
const MAJOR_Y = 18;
const MINOR_Y = 40;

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
        <line key={`t:${t.day}`} class="rm-grid" x1={x(t.at)} x2={x(t.at)} y1={AXIS_H - 8} y2={map.height} />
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
    </g>
  );
}

/** One milestone's symbol, by shape and not by colour alone: a filled circle (done), a ring (open), a diamond (late). */
function Mark({ state, cx, cy }: { state: DotState; cx: number; cy: number }) {
  if (state === 'done') return <circle class="rm-dot-done" cx={cx} cy={cy} r="5" />;
  if (state === 'open') return <circle class="rm-dot-open" cx={cx} cy={cy} r="4.5" />;
  return <path class="rm-dot-late" d={`M${cx} ${cy - 6}L${cx + 6} ${cy}L${cx} ${cy + 6}L${cx - 6} ${cy}Z`} />;
}

export function RoadmapDots({ rows, x }: { rows: readonly GoalRow[]; x: X }) {
  return (
    <g class="rm-dots" aria-hidden="true">
      {rows.flatMap((row) =>
        row.milestones.map((m) => (
          <g key={m.id} data-milestone={m.id} data-state={m.state}>
            <title>{`${m.title} · ${STATE_WORDS[m.state]} · ${fmt.day(m.due)}`}</title>
            <Mark state={m.state} cx={x(m.at)} cy={row.y + ROW_H / 2} />
          </g>
        )),
      )}
    </g>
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
    </ul>
  );
}
