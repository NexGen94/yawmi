import { PaceBar } from '../../charts/PaceBar';
import { ProgressBar } from '../../charts/ProgressBar';
import type { Day } from '../../domain/types';
import { cyclePace } from '../../goals/cycle-pace';
import { cycleDayText, cyclePosition } from '../../goals/horizons';
import type { GoalsOut } from '../../goals/types';
import { fmt } from '../../lib/format';
import { Card } from '../../ui/Card';

/** The cycle of today, across the page: its number, theme, the day in it (or in its review week), its dates, and the
 *  pace of the whole cycle (the milestones done plotted against the days gone, and the big goals ahead, on pace and
 *  behind, 3.7). Nothing when today is in no cycle. */
export function CycleCard({ goals, today }: { goals: GoalsOut; today: Day }) {
  const position = cyclePosition(goals, today);
  if (position === undefined) return null;
  const { cycle, index, length } = position;
  const pace = cyclePace(goals, position);
  const counts: [kind: 'ahead' | 'on' | 'behind', label: string, n: number][] = [
    ['on', 'على الوتيرة', pace.on],
    ['behind', 'خلف الوتيرة', pace.behind],
    ['ahead', 'متقدّم', pace.ahead],
  ];
  return (
    <Card title={`الدورة ${fmt.num(cycle.cycle_no)}`} class="cycle-card">
      <div class="cycle-row">
        <p class="cycle-theme">{cycle.theme}</p>
        <p class="cycle-day">{cycleDayText(position)}</p>
      </div>
      {pace.done === null ? (
        <ProgressBar value={index / length} label={position.phase === 'review' ? 'تقدّم أسبوع المراجعة' : 'تقدّم الدورة'} />
      ) : (
        // progress against time: the milestones done fill the bar, the days gone stand as a mark
        <PaceBar
          done={pace.done}
          elapsed={pace.elapsed}
          label={`أُنجز ${fmt.pct(pace.done)} من محطات الدورة، ومضى ${fmt.pct(pace.elapsed)} من أيامها`}
        />
      )}
      <p class="cycle-dates">
        {position.phase === 'review'
          ? `${fmt.day(cycle.review_start)} إلى ${fmt.day(cycle.review_end)}`
          : `${fmt.day(cycle.start_date)} إلى ${fmt.day(cycle.end_date)}`}
      </p>
      {pace.done !== null && (
        <div class="cycle-pace">
          <p class="cycle-pace-line">
            أُنجز <bdi>{fmt.pct(pace.done)}</bdi> من محطات الدورة، ومضى <bdi>{fmt.pct(pace.elapsed)}</bdi> من أيامها.
          </p>
          <ul class="cycle-pace-counts" aria-label="الأهداف الكبيرة بحسب الوتيرة">
            {counts.map(([kind, label, n]) => (
              <li key={kind} class="cycle-pace-count" data-pace={kind}>
                <span class="pace-n">{fmt.num(n)}</span> {label}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
