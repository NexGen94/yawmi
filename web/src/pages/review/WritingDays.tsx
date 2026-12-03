import type { Day } from '../../domain/types';
import { fmt } from '../../lib/format';
import { hijriMonthsLine } from '../../lib/hijri-months';
import { statsMonth, useWritingStats, type WritingStats } from '../../review/log';
import { monthLabel } from '../../review/mood-stats';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Skeleton } from '../../ui/Skeleton';

/** «12 من 25 يوماً»: the days written over the days of the month so far, after «من». */
function daysOf(written: number, elapsed: number): string {
  const of = elapsed === 1 ? 'يوم واحد' : fmt.countAfter(elapsed, 'day');
  return `${fmt.num(written)} من ${of}`;
}

/** The last day of a Gregorian month `YYYY-MM`. */
function lastDayOf(month: string, days: number): Day {
  return `${month}-${String(days).padStart(2, '0')}`;
}

function Figures({ stats }: { stats: WritingStats }) {
  const first = `${stats.month}-01`;
  const last = lastDayOf(stats.month, stats.month_days);
  return (
    <div class="writing-body">
      <p class="writing-count">{daysOf(stats.days_written, stats.days_elapsed)}</p>
      <p class="writing-month">
        <span>{monthLabel(stats.month)}</span> <span class="review-hijri" dir="auto">{`هجرياً: ${hijriMonthsLine(first, last)}`}</span>
      </p>
      {stats.streak_current > 0 ? (
        <p class="writing-streak">
          {`السلسلة: ${fmt.stat(stats.streak_current, 'day')}`}
          <span class="writing-hint">يوم واحد دون كتابة لا يقطعها.</span>
        </p>
      ) : (
        <p class="writing-streak">أهلاً بالعودة. أي يوم كتابة يبدأ سلسلة جديدة.</p>
      )}
    </div>
  );
}

/** The writing days of the month (H-13 §2): the days with a journal entry over the days passed, the
 *  Gregorian month with the Hijri month or months beside it, and the flexible streak. A streak of 0
 *  is never a loss: it is a welcome back. When the figures cannot be read the page says so, and the
 *  log below stays as it is. */
export function WritingDays({ today }: { today: Day }) {
  const stats = useWritingStats(today);
  const month = statsMonth(today);
  let body;
  if (stats.state === 'loading') {
    body = (
      <>
        <span class="visually-hidden" role="status">
          جارٍ التحميل
        </span>
        <Skeleton inlineSize="50%" />
        <Skeleton inlineSize="70%" />
      </>
    );
  } else if (stats.data !== undefined && stats.data.month === month) {
    body = (
      <>
        {stats.state === 'offline' && stats.stale && <Badge>نسخة محفوظة · بلا اتصال</Badge>}
        <Figures stats={stats.data} />
      </>
    );
  } else {
    body = (
      <div class="writing-body">
        <p class="state-text">{stats.state === 'offline' ? 'لا نسخة محفوظة من أيام الكتابة بعد' : 'تعذّر تحميل أيام الكتابة'}</p>
        <Button onClick={stats.reload}>إعادة المحاولة</Button>
      </div>
    );
  }
  return (
    <Card title="أيام الكتابة" class="writing-days">
      <div aria-busy={stats.state === 'loading' ? 'true' : 'false'}>{body}</div>
    </Card>
  );
}
