import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

import { api } from '../../api/client';
import { unwrap } from '../../api/unwrap';
import type { HabitLogOut } from '../../data/pending';
import { useQuery } from '../../data/query';
import type { Day } from '../../domain/types';
import { dayWithHijri } from '../../habits/dates';
import { logsFrom } from '../../habits/todayData';
import type { HabitOut } from '../../habits/types';
import { fmt } from '../../lib/format';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Skeleton } from '../../ui/Skeleton';
import { dayStates } from './dayStates';
import { dayWord } from './dayWords';
import { nextIndex, PHONE_COLUMNS, YEAR_COLUMNS, YEAR_DAYS, yearFrom } from './yearGrid';

export interface HabitYearGridProps {
  habit: HabitOut;
  /** The day the page shows: the last cell of the grid. */
  today: Day;
  /** The last 62 days with the outbox over them: they win over the server's copy for those days, so a log made
   *  a moment ago shows at once. */
  recent: readonly HabitLogOut[];
}

/** Whether the window is a phone's (at most 390px wide). A JS decision, so the cells that are not drawn are not
 *  in the tab order either. */
function useNarrow(): boolean {
  const query = '(max-width: 390px)';
  const read = (): boolean => typeof matchMedia === 'function' && matchMedia(query).matches;
  const [narrow, setNarrow] = useState(read);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const list = matchMedia(query);
    const on = (): void => setNarrow(list.matches);
    list.addEventListener?.('change', on);
    return () => list.removeEventListener?.('change', on);
  }, []);
  return narrow;
}

const yearKey = (code: string, today: Day): string => `habit-year:${code}:${today}`;

async function loadYear(code: string, today: Day, signal: AbortSignal): Promise<HabitLogOut[]> {
  const out = await api.GET('/v1/habit-logs', { params: { query: { code, from: yearFrom(today), to: today } }, signal }).then(unwrap);
  return out.logs;
}

const weekdayOf = (day: Day): string => fmt.day(day).split('،')[0] ?? '';

// Every mark the grid draws has its word here. `future` is not one of them: the grid ends on today.
const KEY: readonly ('done' | 'skipped' | 'missed' | 'none' | 'off')[] = ['done', 'skipped', 'missed', 'none', 'off'];

/** The year of one habit, a day to a cell: filled done, hatched rest or skip, a ring for a day that was not met,
 *  a dot for a day off. A WAI-ARIA grid with one tab stop; the cell names give the date, its Hijri date and the
 *  state in words. Missed is a neutral ring, never red. Its own error and retry: the page around it still works. */
export function HabitYearGrid({ habit, today, recent }: HabitYearGridProps) {
  const year = useQuery<HabitLogOut[]>(yearKey(habit.code, today), (signal) => loadYear(habit.code, today, signal));
  const narrow = useNarrow();
  const last = YEAR_DAYS - 1;
  const min = narrow ? (YEAR_COLUMNS - PHONE_COLUMNS) * 7 : 0;
  const [focusAt, setFocusAt] = useState(last);
  const focus = Math.min(last, Math.max(min, focusAt));
  const root = useRef<HTMLDivElement>(null);
  const wantFocus = useRef(false);

  const first = yearFrom(today);
  const abstain = habit.polarity === 'abstain';
  const cells = useMemo(() => {
    if (year.data === undefined) return undefined;
    const from = logsFrom(today);
    const logs = [...year.data.filter((l) => l.day < from), ...recent.filter((l) => l.habit_code === habit.code)];
    return dayStates(habit, logs, first, today, YEAR_DAYS).map((cell) => ({
      ...cell,
      name: `${dayWithHijri(cell.day)}: ${dayWord(cell.state, abstain)}`,
    }));
  }, [year.data, recent, habit, first, today, abstain]);

  useEffect(() => {
    if (!wantFocus.current) return;
    wantFocus.current = false;
    root.current?.querySelector<HTMLElement>(`[data-i="${focus}"]`)?.focus();
  }, [focus]);

  if (year.state === 'loading' && cells === undefined) {
    return (
      <Card title="السنة" class="yg-card">
        <Skeleton blockSize="120px" />
      </Card>
    );
  }
  if (cells === undefined) {
    return (
      <Card title="السنة" class="yg-card">
        <p class="detail-note" role="alert">
          {year.state === 'offline' ? 'لا نسخة محفوظة من أيام السنة بعد' : 'تعذّر تحميل أيام السنة'}
        </p>
        <Button onClick={year.reload}>إعادة المحاولة</Button>
      </Card>
    );
  }

  const onKey = (event: KeyboardEvent): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const dir = (event.currentTarget as HTMLElement).closest('[dir]')?.getAttribute('dir');
    const to = nextIndex(event.key, focus, min, last, dir !== 'ltr');
    if (to === null) return;
    event.preventDefault();
    wantFocus.current = true;
    setFocusAt(to);
  };
  // A tap lands on the nearest cell: the cells are small, so the grid itself is the target.
  const onClick = (event: MouseEvent): void => {
    let best = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    root.current?.querySelectorAll<HTMLElement>('[role="gridcell"]').forEach((cell) => {
      const box = cell.getBoundingClientRect();
      const distance = Math.hypot(box.left + box.width / 2 - event.clientX, box.top + box.height / 2 - event.clientY);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = Number(cell.dataset.i);
      }
    });
    if (best >= 0) {
      wantFocus.current = true;
      setFocusAt(best);
    }
  };

  const shown = cells.slice(min);
  const done = shown.filter((c) => c.state === 'done').length;
  const rest = shown.filter((c) => c.state === 'skipped').length;
  const at = cells[focus];
  const startColumn = min / 7;
  const span = narrow ? 'آخر 182 يوماً' : 'آخر 364 يوماً';

  return (
    <Card title="السنة" class="yg-card">
      {year.state === 'offline' && <p class="detail-note">نسخة محفوظة · بلا اتصال</p>}
      <div class="yg" ref={root}>
        <div class="yg-rows" role="grid" aria-label={`سنة العادة: ${habit.title_ar}`} aria-describedby="yg-help" onKeyDown={onKey} onClick={onClick}>
          {Array.from({ length: 7 }, (_, row) => (
            <div role="row" class="yg-row" key={row} aria-label={weekdayOf(cells[row]?.day ?? first)}>
              {Array.from({ length: YEAR_COLUMNS - startColumn }, (_unused, column) => {
                const i = (startColumn + column) * 7 + row;
                const cell = cells[i];
                if (cell === undefined) return null;
                return (
                  <div
                    key={cell.day}
                    role="gridcell"
                    class="yg-cell"
                    data-i={i}
                    data-state={cell.state}
                    tabIndex={i === focus ? 0 : -1}
                    aria-current={cell.current ? 'date' : undefined}
                    aria-label={cell.name}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>
      {at && (
        <p class="yg-read" aria-hidden="true">
          <b>{dayWithHijri(at.day)}</b>
          {`: ${dayWord(at.state, abstain)}.`}
        </p>
      )}
      <ul class="yg-legend" aria-label="دليل الشبكة">
        {KEY.map((state) => (
          <li key={state}>
            <span class="yg-cell yg-legend-mark" data-state={state} aria-hidden="true" />
            {dayWord(state, abstain)}
          </li>
        ))}
      </ul>
      <p class="detail-note">{`${fmt.count(done, 'day')} منجزة${rest > 0 ? `، و${fmt.count(rest, 'day')} راحة أو تخطٍّ` : ''} في ${span}. يوم لم يُسجَّل لا يمحو ما بُني.`}</p>
      <p id="yg-help" class="detail-note yg-keys">
        الأسهم تنقل بين الأيام والأسابيع، و<bdi><kbd>PageUp</kbd></bdi> و<bdi><kbd>PageDown</kbd></bdi> أربعة أسابيع، و<bdi><kbd>Home</kbd></bdi> أول يوم، و<bdi><kbd>End</kbd></bdi> اليوم.
      </p>
      <p class="detail-note yg-touch">على اللمس: لمسة على الشبكة تختار أقرب يوم، وأيام الدورة الأخيرة مفصّلة في «أيام الدورة» أعلاه.</p>
    </Card>
  );
}
