import { useMemo, useState } from 'preact/hooks';

import { YearGrid } from '../../charts/YearGrid';
import type { Day } from '../../domain/types';
import { fmt } from '../../lib/format';
import { valueNum } from '../../lib/value';
import { useMoodData } from '../../review/data';
import { type MoodLogOut, moodByActivity, spanFigures, yearDays, yearLabel } from '../../review/mood-stats';
import { useCalendar } from '../../settings/calendar';
import { Card } from '../../ui/Card';
import { type Option, Segmented } from '../../ui/Segmented';
import { Skeleton } from '../../ui/Skeleton';
import { StateFrame } from '../../ui/StateFrame';
import { LinkButton } from '../home/LinkButton';

function MoodSkeleton() {
  return (
    <div class="review-skeleton">
      <Skeleton blockSize="150px" />
      <Skeleton blockSize="120px" />
    </div>
  );
}

const SPANS: readonly Option<'7' | '30'>[] = [
  { value: '7', label: '7 أيام' },
  { value: '30', label: '30 يوماً' },
];

/** «المزاج: 7 أيام / 30 يوماً» (V3-09, plan 3.12): the average out of 5, the days with a mood and the days at the top
 *  grade, over the last 7 or 30 days up to today. Figures of what was logged, nothing more. */
function SpanCard({ mood, today }: { mood: readonly MoodLogOut[]; today: Day }) {
  const [span, setSpan] = useState<'7' | '30'>('7');
  const days = Number(span);
  const f = useMemo(() => spanFigures(mood, today, days), [mood, today, days]);
  return (
    <Card title="المزاج: 7 أيام / 30 يوماً">
      <Segmented label="مدة المزاج" options={SPANS} value={span} onChange={(next) => setSpan(next === '30' ? '30' : '7')} />
      {f.average === null ? (
        <p class="review-none">لا مزاج مسجّل في هذه المدة</p>
      ) : (
        <ul class="review-span">
          <li>
            <span>المتوسط</span> <b class="num">{`${valueNum(f.average)} من ${fmt.num(5)}`}</b>
          </li>
          <li>
            <span>أيام التسجيل</span> <b class="num">{`${fmt.num(f.logged)} من ${fmt.num(days)}`}</b>
          </li>
          <li>
            <span>أيام بأعلى درجة</span> <b class="num">{fmt.num(f.top)}</b>
          </li>
        </ul>
      )}
    </Card>
  );
}

/** The mood tab (feature 19): the year as a grid of shaded days with its key, and the mood on the
 *  days of each habit against the other days. The figures describe what happened and say nothing of
 *  causes; each line carries «للوعي الذاتي». With fewer than five days on a side there is no line. */
export function MoodTab({ today }: { today: Day }) {
  const data = useMoodData(today);
  const { weekStart } = useCalendar();
  const year = Number(today.slice(0, 4));
  const days = useMemo(() => yearDays(data.mood, year), [data.mood, year]);
  const rows = useMemo(() => moodByActivity(data.mood, data.logs, data.habits), [data.mood, data.logs, data.habits]);

  return (
    <StateFrame
      state={data.query.state}
      stale={data.query.stale}
      empty={data.mood.length === 0}
      emptyText="لا مزاج مسجَّل بعد"
      emptyCard
      emptyAction={<LinkButton href="/day/evening">إغلاق اليوم</LinkButton>}
      onRetry={data.query.reload}
      skeleton={<MoodSkeleton />}
    >
      <div class="review-mood">
        <SpanCard mood={data.mood} today={today} />
        <Card title={`شبكة ${fmt.num(year, { useGrouping: false })}`}>
          <YearGrid year={year} days={days} label={yearLabel(year, days)} weekStart={weekStart} />
        </Card>
        <Card title="ترابط الأنشطة بالمزاج">
          <p class="review-note">متوسط المزاج في أيام إنجاز العادة وفي بقية الأيام: وصف لما سُجّل، لا تفسير لأسبابه.</p>
          {rows.length === 0 ? (
            <p class="review-none">لا بيانات كافية</p>
          ) : (
            <ul class="review-correlations" aria-label="المزاج بحسب العادات">
              {rows.map((row) => (
                <li key={row.code}>
                  {`${row.title}: ${valueNum(row.withAvg)} في أيامه، و${valueNum(row.withoutAvg)} في غيرها · للوعي الذاتي`}
                </li>
              ))}
            </ul>
          )}
          <p class="review-note">يظهر السطر حين يكون في كل جهة خمسة أيام فأكثر.</p>
        </Card>
      </div>
    </StateFrame>
  );
}
