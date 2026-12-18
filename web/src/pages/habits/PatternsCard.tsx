// «الأنماط» (V3-08, §3.6, A5-67..70): the share done on each weekday over the last 7 days, 30 days or the cycle, as
// bars, with the strongest and weakest day in words. The page holds 62 days of logs, so a span reaches no further.

import { useState } from 'preact/hooks';

import { fromOrdinal, toOrdinal } from '../../domain/days';
import type { HabitLogOut } from '../../data/pending';
import type { HabitOut } from '../../habits/types';
import { getWeekStart } from '../../lib/calendar';
import { fmt } from '../../lib/format';
import { Card } from '../../ui/Card';
import { Segmented } from '../../ui/Segmented';
import { dayStates } from './dayStates';
import { patternWords, weekdayName, weekdayPattern } from './patterns';

type Span = '7' | '30' | 'cycle';
const SPANS: readonly { value: Span; label: string }[] = [
  { value: '7', label: '7 أيام' },
  { value: '30', label: '30 يوماً' },
  { value: 'cycle', label: 'الدورة' },
];
const LOG_DAYS = 62;
const W = 280;
const H = 120;
const BAR_TOP = 18;
const BAR_BOTTOM = 96;

export interface PatternsCardProps {
  habit: HabitOut;
  logs: readonly HabitLogOut[];
  today: string;
  /** The first day of the plan's cycle (the habit page's grid). */
  cycleFirst: string;
}

export function PatternsCard({ habit, logs, today, cycleFirst }: PatternsCardProps) {
  const [span, setSpan] = useState<Span>('7');
  const t = toOrdinal(today);
  const reach = t - (LOG_DAYS - 1);
  const wanted = span === '7' ? t - 6 : span === '30' ? t - 29 : toOrdinal(cycleFirst);
  const first = Math.max(wanted, reach);
  const cells = dayStates(habit, logs, fromOrdinal(first), today, t - first + 1);
  const pattern = weekdayPattern(cells, getWeekStart(), today);
  const label = `نسبة الإنجاز حسب اليوم: ${pattern.map((p) => `${weekdayName(p.weekday)} ${p.rate === null ? 'لا يُقاس' : fmt.pct(p.rate)}`).join('، ')}`;
  const slot = W / 7;
  return (
    <Card title="الأنماط">
      <Segmented<Span> label="المدة" options={SPANS} value={span} onChange={(value) => setSpan(value)} />
      <svg class="chart pattern-bars" role="img" aria-label={label} viewBox={`0 0 ${W} ${H}`} focusable="false">
        {pattern.map((p, i) => {
          // in the reading direction, the first day of the week at the inline start
          const x = W - (i + 1) * slot + slot * 0.2;
          const width = slot * 0.6;
          const height = p.rate === null ? 0 : Math.max(2, (BAR_BOTTOM - BAR_TOP) * p.rate);
          return (
            <g key={p.weekday}>
              {p.rate === null ? (
                <line class="pattern-none" x1={x} x2={x + width} y1={BAR_BOTTOM} y2={BAR_BOTTOM} />
              ) : (
                <rect class="pattern-bar" x={x} y={BAR_BOTTOM - height} width={width} height={height} rx="4" />
              )}
              <text class="pattern-pct" x={x + width / 2} y={BAR_TOP - 6} text-anchor="middle">
                {p.rate === null ? '—' : fmt.pct(p.rate)}
              </text>
              <text class="pattern-day" x={x + width / 2} y={H - 6} text-anchor="middle">
                {weekdayName(p.weekday)}
              </text>
            </g>
          );
        })}
      </svg>
      <p class="detail-note">{patternWords(pattern)}</p>
    </Card>
  );
}
