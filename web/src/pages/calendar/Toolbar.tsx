import { fmt } from '../../lib/format';
import { Segmented } from '../../ui/Segmented';
import { Switch } from '../../ui/Switch';
import { Mark } from './Marks';
import type { CalView, Mark as MarkKind } from './model';
import { MARK_WORD, STEP, VIEW_OPTIONS } from './words';

export interface ToolbarProps {
  view: CalView;
  /** The Gregorian period («نوفمبر 2026») and the Hijri one beside it (empty when the Hijri date is off). */
  period: string;
  hijriPeriod: string | null;
  periodId: string;
  /** The selected day is today: the chip says so with a check, it is not a greyed button. */
  onToday: boolean;
  hijriOn: boolean;
  onStep(direction: 1 | -1): void;
  onGoToday(): void;
  onView(view: CalView): void;
  onHijri(on: boolean): void;
}

function Chevron() {
  return (
    <svg class="cal-chev" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" />
    </svg>
  );
}

/** Previous, the period, next; the three views; today; the Hijri switch. The first button is the earlier
 *  period and sits at the start of the row (the right in Arabic), as the days do in the grid. */
export function Toolbar(props: ToolbarProps) {
  const { view, period, hijriPeriod, periodId, onToday, hijriOn, onStep, onGoToday, onView, onHijri } = props;
  return (
    <div class="cal-bar">
      <div class="cal-nav" role="group" aria-label="التنقل في التقويم">
        <button type="button" class="cal-step" aria-label={STEP[view].prev} onClick={() => onStep(-1)}>
          <Chevron />
        </button>
        <p class="cal-period">
          <span id={periodId} class="cal-period-main" aria-live="polite">
            {period}
          </span>
          {hijriPeriod !== null && <small class="cal-period-hj">{hijriPeriod}</small>}
        </p>
        <button type="button" class="cal-step cal-step-next" aria-label={STEP[view].next} onClick={() => onStep(1)}>
          <Chevron />
        </button>
      </div>
      <div class="cal-tools">
        <Segmented label="عرض التقويم" options={VIEW_OPTIONS} value={view} onChange={onView} />
        <button type="button" class="chip cal-today" aria-pressed={onToday ? 'true' : 'false'} onClick={onGoToday}>
          {onToday && (
            <svg class="chip-check" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              <path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke="currentColor" />
            </svg>
          )}
          اليوم
        </button>
        <div class="cal-sw">
          <Switch label="الهجري بجانب الميلادي" checked={hijriOn} onChange={onHijri} />
        </div>
      </div>
    </div>
  );
}

const LEGEND: readonly MarkKind[] = ['done', 'scheduled', 'unlogged', 'rest', 'task', 'milestone', 'session', 'journal'];

/** The key to the shapes, always visible: a shape and its word each. */
export function Legend({ hijriOn }: { hijriOn: boolean }) {
  return (
    <ul class="cal-legend" aria-label="دليل الرموز">
      {LEGEND.map((mark) => (
        <li key={mark}>
          <Mark mark={mark} />
          {MARK_WORD[mark]}
        </li>
      ))}
      {hijriOn && (
        <li>
          <b class="cal-hj first">{fmt.num(1)}</b>أول الشهر الهجري
        </li>
      )}
    </ul>
  );
}
