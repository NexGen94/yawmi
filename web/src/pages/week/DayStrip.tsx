import { useEffect, useRef, useState } from 'preact/hooks';

import { Ring } from '../../charts/Ring';
import { fmt } from '../../lib/format';
import type { DayStat } from '../../week/model';
import { dayTitle, habitsLine, STRIP, STRIP_SCROLL, tasksLine, TODAY } from '../../week/words';
import { dayNumber, weekdayName } from '../calendar/words';

export interface DayStripProps {
  stats: readonly DayStat[];
  /** The habits are known (the calendar answered, or a saved copy is shown); else the strip says «…». */
  habitsKnown: boolean;
  /** The tasks are known (the list answered, or a saved copy is shown); else the strip says «…». */
  tasksKnown: boolean;
}

const UNKNOWN = '…';

/** The seven days in one row: each with the share of its habits done (a ring), its tasks due and done,
 *  and today marked by a word and `aria-current`. Not controls: nothing to press. On a phone the row
 *  scrolls sideways inside its own frame, which then takes the focus (so the keyboard can scroll it) and
 *  starts with today in view. */
export function DayStrip({ stats, habitsKnown, tasksKnown }: DayStripProps) {
  const frame = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  const week = stats[0]?.day;

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = (): void => setOverflows(el.scrollWidth > el.clientWidth + 1);
    measure();
    // today in view, inside the frame only (the page does not move)
    el.querySelector<HTMLElement>('[aria-current="date"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [week]);

  return (
    <div class="week-strip-card">
      {/* only a frame that scrolls is a named, focusable region (axe scrollable-region-focusable) */}
      <div
        ref={frame}
        class="week-strip-scroll"
        role={overflows ? 'region' : undefined}
        aria-label={overflows ? STRIP_SCROLL : undefined}
        tabIndex={overflows ? 0 : undefined}
      >
        <ol class="week-strip" aria-label={STRIP}>
          {stats.map((s) => (
            <li
              key={s.day}
              class="week-day"
              data-day={s.day}
              data-past={s.past ? 'true' : undefined}
              aria-current={s.today ? 'date' : undefined}
            >
              <span class="week-day-head">
                <span class="week-day-name">{weekdayName(s.day)}</span>
                <span class="week-day-num" aria-hidden="true">
                  {dayNumber(s.day)}
                </span>
                <span class="visually-hidden">{fmt.dayShort(s.day)}</span>
                {s.today && <span class="week-today">{TODAY}</span>}
              </span>
              <span class="week-day-ring">
                {habitsKnown && s.ratio !== null ? (
                  <Ring value={s.ratio} label={`العادات، ${dayTitle(s.day)}`} size={44} figure={false} />
                ) : (
                  <span class="week-ring-empty" aria-hidden="true" />
                )}
              </span>
              <span class="week-day-lines">
                <span>{habitsKnown ? habitsLine(s.habits.done, s.habits.due) : UNKNOWN}</span>
                <span>{tasksKnown ? tasksLine(s.tasks.done, s.tasks.due) : UNKNOWN}</span>
              </span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
