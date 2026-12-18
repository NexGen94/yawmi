// «نظرة على العادات» (V3-08, §3.6, A5-20..25): the side card of the board. A week or a month (a switch), a step back
// and forward through the periods the page holds logs for, the habits × the days, and the period's four numbers.

import { useId, useState } from 'preact/hooks';

import { DAY_WORDS } from '../../charts/Heatmap';
import { fromOrdinal, toOrdinal } from '../../domain/days';
import type { Day } from '../../domain/types';
import type { HabitLogOut } from '../../data/pending';
import { logsFrom } from '../../habits/todayData';
import type { HabitOut } from '../../habits/types';
import { getWeekStart } from '../../lib/calendar';
import { fmt } from '../../lib/format';
import { Card } from '../../ui/Card';
import { Icon } from '../../ui/Icon';
import { fwd } from '../../ui/icons';
import { back } from '../../ui/page-icons';
import { Segmented } from '../../ui/Segmented';
import { overviewOf, type OverviewSpan, periodOf } from './overview';

const SPANS: readonly { value: OverviewSpan; label: string }[] = [
  { value: 'week', label: 'أسبوع' },
  { value: 'month', label: 'شهر' },
];
/** What a day before the logs the page read says: not known, never a miss. */
const UNKNOWN_WORD = 'لم يُقرأ';
const WEEKDAY_LETTER = ['ح', 'ن', 'ث', 'ر', 'خ', 'ج', 'س'] as const;
const KEY: readonly ('done' | 'missed' | 'skipped' | 'off')[] = ['done', 'missed', 'skipped', 'off'];

export interface HabitsOverviewProps {
  habits: readonly HabitOut[];
  logs: readonly HabitLogOut[];
  today: Day;
}

export function HabitsOverview({ habits, logs, today }: HabitsOverviewProps) {
  const [span, setSpan] = useState<OverviewSpan>('week');
  const [offset, setOffset] = useState(0);
  const weekStart = getWeekStart();
  const period = periodOf(span, today, offset, weekStart);
  const last = fromOrdinal(toOrdinal(period.first) + period.days - 1);
  // the page holds the logs from `known` (`useHabitsToday`): a period with no day after it is not offered, and the days
  // of a period before it are unknown, not misses
  const known = logsFrom(today);
  const before = periodOf(span, today, offset - 1, weekStart);
  const canBack = fromOrdinal(toOrdinal(before.first) + before.days - 1) >= known;
  const { rows, numbers } = overviewOf(habits, logs, period, today, known);
  const anyUnknown = rows.some((r) => r.cells.some((c) => c.state === 'unknown'));
  const partialId = useId();
  const days = Array.from({ length: period.days }, (_, i) => fromOrdinal(toOrdinal(period.first) + i));
  const range = `${fmt.dayShort(period.first)} – ${fmt.dayShort(last)}`;
  return (
    <Card title="نظرة على العادات" class="ov-card">
      <div class="ov-bar">
        <Segmented<OverviewSpan>
          label="المدى"
          options={SPANS}
          value={span}
          onChange={(value) => {
            setSpan(value);
            setOffset(0);
          }}
        />
        <fieldset class="ov-nav" aria-label="التنقل بين الفترات">
          <button type="button" class="ov-step" aria-label="الفترة السابقة" disabled={!canBack} onClick={() => setOffset(offset - 1)}>
            <Icon icon={back} />
          </button>
          <p class="ov-range">{range}</p>
          <button type="button" class="ov-step" aria-label="الفترة التالية" disabled={offset >= 0} onClick={() => setOffset(offset + 1)}>
            <Icon icon={fwd} />
          </button>
        </fieldset>
      </div>
      <dl class="ov-numbers" aria-describedby={anyUnknown ? partialId : undefined}>
        <div>
          <dt>نسبة الإنجاز</dt>
          <dd>{numbers.rate === null ? '—' : fmt.pct(numbers.rate)}</dd>
        </div>
        <div>
          <dt>التسجيلات</dt>
          <dd>{fmt.num(numbers.logged)}</dd>
        </div>
        <div>
          <dt>أطول سلسلة</dt>
          <dd>{fmt.count(numbers.longest, 'day')}</dd>
        </div>
        <div>
          <dt>الأيام الكاملة</dt>
          <dd>{fmt.num(numbers.fullDays)}</dd>
        </div>
      </dl>
      {/* a period partly before the logs the page holds: its figures are of the days read alone */}
      {anyUnknown && (
        <p class="detail-note" id={partialId}>
          الأرقام من الأيام المقروءة وحدها.
        </p>
      )}
      {rows.length === 0 ? (
        <p class="detail-note">لا عادات سارية في هذه الفترة.</p>
      ) : (
        // the grid may scroll in any span (a phone's week too): a named region the keyboard reaches (axe scrollable-region-focusable)
        <div class={span === 'month' ? 'ov-scroll ov-month' : 'ov-scroll'} tabIndex={0} role="region" aria-label={span === 'month' ? 'شبكة الشهر' : 'شبكة الأسبوع'}>
          <table class="ov-grid" aria-label={`العادات والأيام: ${range}`}>
            <thead>
              <tr>
                <th scope="col">
                  <span class="visually-hidden">العادة</span>
                </th>
                {days.map((day) => (
                  <th key={day} scope="col" aria-label={fmt.day(day)} class={day === today ? 'ov-today' : undefined}>
                    {span === 'week' ? WEEKDAY_LETTER[new Date(`${day}T12:00:00Z`).getUTCDay()] : fmt.num(Number(day.slice(8)))}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.code}>
                  <th scope="row">{row.title}</th>
                  {row.cells.map((cell) => (
                    <td key={cell.day}>
                      <span class={`ov-cell ov-${cell.state}`} aria-hidden="true" />
                      <span class="visually-hidden">{cell.state === 'unknown' ? UNKNOWN_WORD : (cell.note ?? DAY_WORDS[cell.state])}</span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ul class="ov-key" aria-label="مفتاح الشبكة">
        {KEY.map((state) => (
          <li key={state}>
            <span class={`ov-cell ov-${state}`} aria-hidden="true" />
            {DAY_WORDS[state]}
          </li>
        ))}
        {anyUnknown && (
          <li>
            <span class="ov-cell ov-unknown" aria-hidden="true" />
            {UNKNOWN_WORD}
          </li>
        )}
      </ul>
    </Card>
  );
}
