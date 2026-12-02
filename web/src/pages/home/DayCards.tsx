import type { components } from '../../api/schema';
import { fmt } from '../../lib/format';
import { Card } from '../../ui/Card';
import { LinkButton } from './LinkButton';

type JournalEntryOut = components['schemas']['JournalEntryOut'];

export interface DayCardsProps {
  /** Today's morning journal, if saved (or waiting in the outbox). */
  morning: JournalEntryOut | undefined;
  /** The evening journal is saved: the day is closed. */
  closed: boolean;
  /** The morning is not saved and the primary button is not «بدء يومية الصباح»: it stays reachable here, quietly. */
  showStart?: boolean;
  /** The day is open and the primary button is not «إغلاق اليوم» (before 15:00): closing stays reachable here, quietly. */
  showClose?: boolean;
}

function plannedMinutes(entry: JournalEntryOut): number | null {
  const value = entry.answers.planned_minutes;
  return typeof value === 'number' ? value : null;
}

/**
 * The morning and evening cards with their state. They only say what is saved and link to it: starting
 * the morning, the focus session or closing the day is the one prominent button above (NextStep), so
 * the page never has two of the same.
 */
export function DayCards({ morning, closed, showStart = false, showClose = false }: DayCardsProps) {
  const planned = morning ? plannedMinutes(morning) : null;
  const morningStatus = morning
    ? planned !== null
      ? `حُفظت · ${fmt.count(planned, 'minute')} مقررة`
      : 'حُفظت'
    : 'لم تُحفظ بعد';
  return (
    <section class="day-entries" aria-labelledby="day-entries-title">
      <h2 id="day-entries-title" class="card-title">
        إدخالات اليوم
      </h2>
      <div class="day-cards">
        <Card title="الصباح" headingLevel={3} class="day-card">
          <p class="day-card-status">{morningStatus}</p>
          {morning && <LinkButton href="/day/morning">عرض يومية الصباح</LinkButton>}
          {!morning && showStart && <LinkButton href="/day/morning">بدء يومية الصباح</LinkButton>}
        </Card>
        <Card title="المساء" headingLevel={3} class="day-card">
          <p class="day-card-status">{closed ? 'أُغلق اليوم' : 'لم يُغلق بعد'}</p>
          {/* A closed day already has its link, «تعديل الإغلاق», in the card of the next step above. */}
          {!closed && showClose && <LinkButton href="/day/evening">إغلاق اليوم</LinkButton>}
        </Card>
      </div>
    </section>
  );
}
