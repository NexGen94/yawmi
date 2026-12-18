import type { BreathSessionOut } from '../../breath/calc';
import { WEEKDAYS } from '../../habits/days';
import { dayMinutes, sessionDays, weekMinutes, weekSessionCount } from '../../breath/calc';
import { Ring } from '../../charts/Ring';
import { periodBounds } from '../../domain/periods';
import { fromOrdinal, toOrdinal } from '../../domain/days';
import type { Day, WeekStart } from '../../domain/types';
import { fmt } from '../../lib/format';

export interface WeekRingProps {
  sessions: readonly BreathSessionOut[];
  today: Day;
  weekStart: WeekStart;
  /** `breath_weekly_target_min`; without one the number stands alone. */
  target: number | null;
}

// The short name of a weekday under its column («أحد», not «الأحد», which would not fit a narrow track at 390px):
// the day is read from its text in UTC, like fmt.day.
const dayName = (day: Day): string => (WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()] ?? '').replace(/^ال/, '');

/** The seven days of the week of `today` (V3-09, the prototype's seven bars): each a column of its own in a grid of
 *  seven equal tracks, with its minutes, a bar of them, a mark by its shape (full or empty) and its short name, so
 *  nothing of one day runs into the next. The words of each day stay for a screen reader. */
export function SessionDots({ sessions, today, weekStart }: Omit<WeekRingProps, 'target'>) {
  const first = toOrdinal(periodBounds(today, 'week', weekStart).start);
  const done = new Set(sessionDays(sessions, today, weekStart));
  const minutes = dayMinutes(sessions, today, weekStart);
  const most = Math.max(1, ...minutes.values());
  const days = Array.from({ length: 7 }, (_, i) => fromOrdinal(first + i));
  return (
    <ul class="session-dots" aria-label="جلسات الأسبوع">
      {days.map((day) => {
        const has = done.has(day);
        const m = minutes.get(day) ?? 0;
        const said = has ? `جلسة، ${fmt.count(m, 'minute')}` : 'بلا جلسة';
        return (
          <li key={day} class="session-dot" data-done={has ? 'true' : 'false'} data-today={day === today ? 'true' : 'false'}>
            <span class="day-min num" aria-hidden="true">
              {fmt.num(m)}
            </span>
            <span class="day-bar" aria-hidden="true" style={{ '--p': String(Math.round((m / most) * 100) / 100) }} />
            <svg class="session-dot-mark" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              <circle class={has ? 'dot-full' : 'dot-empty'} cx="8" cy="8" r="6" />
            </svg>
            <span class="day-name" aria-hidden="true">
              {dayName(day)}
            </span>
            <span class="visually-hidden">{`${fmt.day(day)}: ${said}`}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** The line under the week's minutes: the first session, none this week, or how many. */
function weekNote(all: number, thisWeek: number): string {
  if (all === 0) return 'أول جلسة في دقيقتين';
  if (thisWeek === 0) return 'بلا جلسات هذا الأسبوع';
  return `${fmt.count(thisWeek, 'session')} هذا الأسبوع`;
}

/** The minutes of the six styles this week: «18 من 30 دقيقة» with a ring when a weekly target is
 *  set, the number alone when it is not. The hold and exhale tests are not part of it. */
export function WeekRing({ sessions, today, weekStart, target }: WeekRingProps) {
  // Whole minutes, the same number in the words and in the ring, so «30 من 30» is never shown early.
  const minutes = Math.floor(weekMinutes(sessions, today, weekStart) + 1e-9);
  const count = weekSessionCount(sessions, today, weekStart);
  return (
    <div class="week-ring">
      {target !== null && <Ring value={minutes / target} label="دقائق التنفّس هذا الأسبوع" size={112} figure={false} />}
      <div class="week-figures">
        <p class="week-minutes num">{target !== null ? `${fmt.num(minutes)} من ${fmt.count(target, 'minute')}` : fmt.stat(minutes, 'minute')}</p>
        <p class="breath-note">{weekNote(sessions.length, count)}</p>
      </div>
      <SessionDots sessions={sessions} today={today} weekStart={weekStart} />
    </div>
  );
}
