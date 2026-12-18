import { useMemo } from 'preact/hooks';

import { useGoals } from '../../goals/data';
import { fmt } from '../../lib/format';
import { valueNum } from '../../lib/value';
import { useWeekData } from '../../review/data';
import { useFocusHours, useMindfulMinutes, useMoodAverage } from '../../review/figures';
import { cyclePace } from '../../review/pace';
import { fromOrdinal, toOrdinal } from '../../domain/days';
import type { GoalsOut } from '../../goals/types';
import { useWeekStart } from '../../review/log';
import { type Criterion, type WeekSummary, weekBounds, weekSummary } from '../../review/week';
import type { Day, WeekStart } from '../../domain/types';
import { useSettings } from '../../settings/data';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Skeleton } from '../../ui/Skeleton';
import { StateFrame } from '../../ui/StateFrame';
import { ReviewList } from './ReviewList';
import { WeeklyInsight } from './WeeklyInsight';
import { LinkButton } from '../home/LinkButton';
import { useMindfulWeek } from '../home/useStripData';
import { Ritual, useRitualDraft } from './Ritual';

/** The days of a week, for «من 7». */
const WEEK_DAYS = 7;

/** What each criterion is called on the screen; AC3.4 is the two journals, drawn from the journal. */
const CRITERION_LABELS: Record<Criterion, string> = {
  'AC3.4': 'اليوميات',
  'AC2.7': 'التأمل والتصور',
  'AC7.4': 'الإنجليزية',
};

interface Figure {
  key: string;
  label: string;
  ac: Criterion;
  value: string;
  of: string;
}

/** The four numbers of the week (the mockup's four): the morning and the evening journal against the
 *  days of the week, then the criteria some habit carries. A criterion no habit carries is not drawn. */
function figuresOf(summary: WeekSummary): Figure[] {
  const figures: Figure[] = [
    { key: 'morning', label: 'يومية الصباح', ac: 'AC3.4', value: fmt.num(summary.journal.morning), of: `من ${fmt.num(WEEK_DAYS)}` },
    { key: 'evening', label: 'يومية المساء', ac: 'AC3.4', value: fmt.num(summary.journal.evening), of: `من ${fmt.num(WEEK_DAYS)}` },
  ];
  for (const row of summary.byCriterion) {
    if (row.ac === 'AC3.4') continue;
    figures.push({ key: row.ac, label: CRITERION_LABELS[row.ac], ac: row.ac, value: valueNum(row.done), of: `من ${valueNum(row.target)}` });
  }
  return figures;
}

const DASH = '—';

/** «أرقام الأسبوع الأربعة» (V3-09, plan 3.12): the habits in %, the focus in hours, the mood out of 5 and the minutes of
 *  breathing and meditation. A figure whose read failed or has nothing is a dash; the others stay. */
const hours = (h: number | undefined): string => (h === undefined ? DASH : `${valueNum(h)} ساعة`);
const outOf5 = (m: number | null | undefined): string => (m == null ? DASH : `${valueNum(m)} من ${fmt.num(5)}`);
const minutes = (m: number | undefined): string => (m === undefined ? DASH : fmt.count(m, 'minute'));

function FourFigures({ summary, start, today, weekStart }: { summary: WeekSummary; start: Day; today: Day; weekStart: WeekStart }) {
  // the week before, for the same days only: Sunday to Wednesday against Sunday to Wednesday, read on their own (a
  // gentle comparison, plan 3.12); a whole week against a part of one would always look behind
  const prevStart = fromOrdinal(toOrdinal(start) - 7);
  const prevEnd = fromOrdinal(toOrdinal(prevStart) + Math.min(6, Math.max(0, toOrdinal(today) - toOrdinal(start))));
  const focus = useFocusHours(start, today);
  const mood = useMoodAverage(start, today);
  const mindful = useMindfulWeek(today, weekStart);
  const focusBefore = useFocusHours(prevStart, prevEnd);
  const moodBefore = useMoodAverage(prevStart, prevEnd);
  const mindfulBefore = useMindfulMinutes(prevStart, prevEnd);
  const { reached, total } = summary.adherence;
  const rows: { key: string; label: string; value: string; before?: string }[] = [
    { key: 'habits', label: 'العادات', value: total > 0 ? fmt.pct(reached / total) : DASH },
    { key: 'focus', label: 'التركيز', value: hours(focus.data), before: hours(focusBefore.data) },
    { key: 'mood', label: 'المزاج', value: outOf5(mood.data), before: outOf5(moodBefore.data) },
    { key: 'mindful', label: 'التنفّس والتأمل', value: minutes(mindful.data === undefined ? undefined : Math.round(mindful.data.breath + mindful.data.meditation)), before: minutes(mindfulBefore.data) },
  ];
  return (
    <Card title="أرقام الأسبوع الأربعة">
      <ul class="review-four">
        {rows.map((r) => (
          <li key={r.key}>
            <span class="review-figure-label">{r.label}</span> <b class="review-figure-num num">{r.value}</b>
            {r.before !== undefined && <small class="review-figure-prev">{`الأسبوع السابق: ${r.before}`}</small>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** «وتيرة الدورة» (V3-09, plan 3.12): the milestones of the cycle done against those due by today, and the days gone.
 *  Nothing when the plan cannot be read or today is in no cycle. */
function CyclePaceCard({ goals, today }: { goals: GoalsOut | undefined; today: Day }) {
  const pace = goals === undefined ? undefined : cyclePace(goals, today);
  if (pace === undefined) return null;
  const behind = pace.due - pace.doneDue;
  return (
    <Card title="وتيرة الدورة">
      <p class="review-note">{`المنجز: ${fmt.num(pace.doneDue)} من ${fmt.num(pace.due)} محطة مستحقة حتى اليوم، من ${fmt.num(pace.total)} في الدورة ${fmt.num(pace.cycleNo)}.`}</p>
      <p class="review-note">{`مضى من الدورة ${fmt.num(pace.day)} من ${fmt.num(pace.length)} يوماً.`}</p>
      <p class="review-pace" data-behind={behind > 0 ? 'true' : 'false'}>
        {behind <= 0 ? 'على الوتيرة' : `التأخر عن الوتيرة: ${behind === 1 ? 'محطة واحدة' : fmt.count(behind, 'milestone')}`}
      </p>
    </Card>
  );
}

function Lines({ title, items }: { title: string; items: readonly string[] }) {
  return (
    <div class="review-lines">
      <h3 class="review-lines-title">{title}</h3>
      <ul aria-label={title} class="review-lines-list">
        {items.length === 0 ? (
          <li class="review-none">لا شيء</li>
        ) : (
          items.map((item, i) => <li key={`${i}-${item}`}>{item}</li>)
        )}
      </ul>
    </div>
  );
}

function WeekSkeleton() {
  return (
    <div class="review-skeleton">
      <Skeleton blockSize="140px" />
      <Skeleton blockSize="160px" />
      <Skeleton blockSize="180px" />
    </div>
  );
}

/** The week tab (design 4): four numbers, then «تمّ» and «معطَّل» and «التالي», then the paragraph
 *  of the AI with the recurring theme and its days, then the earlier reviews. */
export function WeeklyReview({ today }: { today: Day }) {
  const weekStart = useWeekStart();
  const week = useWeekData(today);
  const goals = useGoals();
  const settings = useSettings();
  const maxLines = settings.data?.ai_lines ?? 2;

  const summary = useMemo(
    () =>
      weekSummary({
        habits: week.habits,
        logs: week.logs,
        journal: week.journal,
        goals: goals.data,
        today,
        weekStart,
      }),
    [week.habits, week.logs, week.journal, goals.data, today, weekStart],
  );

  // The milestone lines wait for the plan, so they do not first show empty and then fill.
  const state = week.query.state === 'ready' && goals.state === 'loading' ? 'loading' : week.query.state;
  const { start, end } = weekBounds(today, weekStart);
  const ritual = useRitualDraft(start);
  const figures = figuresOf(summary);
  const stored = week.reviews.find((r) => r.day === start);
  const earlier = week.reviews.filter((r) => r.day !== start);
  const empty = week.habits.length === 0 && week.journal.length === 0;

  return (
    <>
    <StateFrame
      state={state}
      stale={week.query.stale}
      empty={empty}
      emptyText="لا عادات ولا يوميات هذا الأسبوع بعد"
      emptyAction={<LinkButton href="/habits/new">عادة جديدة</LinkButton>}
      onRetry={() => {
        week.query.reload();
        goals.reload();
      }}
      skeleton={<WeekSkeleton />}
    >
      <div class="page-cols">
        <div class="review-main">
          {settings.data?.weekly_review_enabled === false ? (
            <p class="review-days" role="status">
              المراجعة الأسبوعية متوقفة: لا طقس ولا تذكير، والصفحة تبقى متاحة للاطلاع.{' '}
              <a href="/settings?section=weekly-review">تشغيلها من الإعدادات</a>
            </p>
          ) : (
            <Ritual start={start} end={end} draft={ritual} />
          )}
          <FourFigures summary={summary} start={start} today={today} weekStart={weekStart} />
          <Card title="هذا الأسبوع">
            <p class="review-range">
              <span>{`من ${fmt.dayShort(start)} إلى ${fmt.dayShort(end)}`}</span>
            </p>
            <ul class="review-figures" aria-label="أرقام الأسبوع">
              {figures.map((f) => (
                <li key={f.key} class="review-figure" data-ac={f.ac}>
                  <span class="review-figure-label">{f.label}</span>
                  <span class="review-figure-value">
                    <span class="review-figure-num">{f.value}</span>
                    <span class="review-figure-of">{f.of}</span>
                  </span>
                </li>
              ))}
            </ul>
            {summary.adherence.total > 0 && (
              <p class="review-days">{`أيام العادات اليومية: ${fmt.num(summary.adherence.reached)} من ${fmt.num(summary.adherence.total)}`}</p>
            )}
          </Card>
          <Card>
            {goals.data === undefined && (goals.state === 'error' || goals.state === 'offline') && (
              // The three lists are the plan's milestones: say they are missing, not that there are
              // none (R-handover m-8).
              <div class="state-message">
                <p class="state-text">تعذّرت قراءة الخطة، فلا محطات في القوائم الثلاث.</p>
                <Button onClick={goals.reload}>قراءة الخطة ثانية</Button>
              </div>
            )}
            <div class="review-lists">
              <Lines title="تمّ" items={summary.done} />
              <Lines title="معطَّل" items={summary.blocked} />
              <Lines title="التالي" items={summary.next} />
            </div>
          </Card>
        </div>
        <div class="review-side">
          {/* the AI card keeps the place it had (D-118: the existing AI entry points stay as they are) */}
          <CyclePaceCard goals={goals.data} today={today} />
          <WeeklyInsight today={today} stored={stored} maxLines={maxLines} />
          <ReviewList items={earlier} maxLines={maxLines} />
        </div>
      </div>
    </StateFrame>
      {/* an empty week still has its four figures, at zero where they count (plan 3.12) */}
      {empty && state === 'ready' && <FourFigures summary={summary} start={start} today={today} weekStart={weekStart} />}
    </>
  );
}
