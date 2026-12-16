// Two of the cards under the three core ones (HOME.md §5): the plan of the day and the goals of the cycle. Their code
// comes in its own chunk (LazyCards.tsx), not in the first load. Each reads on its own and says what it could not read, so a failed read never takes the
// rest of the board with it.

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { unwrap } from '../../api/unwrap';
import { useQuery } from '../../data/query';
import type { Day } from '../../domain/types';
import { fmt } from '../../lib/format';
import type { LateItem } from '../../progress/impact';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Icon } from '../../ui/Icon';
import { cal } from '../../ui/icons';
import { Skeleton } from '../../ui/Skeleton';
import { LinkButton } from './LinkButton';

type GoalsOut = components['schemas']['GoalsOut'];
type CalendarItem = components['schemas']['CalendarItem'];

/** «HH:MM» as minutes of the day. */
const minutesOf = (hhmm: string): number => {
  const [h, m] = hhmm.split(':');
  return Number(h) * 60 + Number(m);
};

/** «بعد ساعتين و50 دقيقة»: how long until a time of today, in words. */
export function untilWords(from: number, to: number): string {
  const left = Math.max(0, to - from);
  if (left === 0) return 'الآن';
  const hours = Math.floor(left / 60);
  const minutes = left % 60;
  const parts = [hours > 0 ? fmt.count(hours, 'hour') : '', minutes > 0 ? fmt.count(minutes, 'minute') : ''].filter(Boolean);
  return `بعد ${parts.join(' و')}`;
}

export interface PlanCardProps {
  day: Day;
  /** The minutes of the day on the person's clock, now. */
  nowMinutes: number;
}

/** «خطة اليوم»: the next timed item of today (an appointment, a task with a time, a habit with one), how long until it,
 *  then the next three. What has passed or is done is left out. */
export function PlanCard({ day, nowMinutes }: PlanCardProps) {
  // Its own read of today's calendar (the calendar page's module is not part of the first load).
  const read = useQuery(`home-plan:${day}`, (signal) => api.GET('/v1/calendar', { params: { query: { from: day, to: day } }, signal }).then(unwrap));
  const items = read.data?.from === day ? read.data.items : [];
  const coming = items
    .filter((item: CalendarItem) => item.start !== null && (item.status === 'open' || item.status === 'none') && minutesOf(item.start) >= nowMinutes)
    .sort((a, b) => (a.start ?? '').localeCompare(b.start ?? ''));
  const [next, ...after] = coming;
  return (
    <Card title="خطة اليوم" class="home-plan">
      {read.state === 'loading' && items.length === 0 ? (
        <Skeleton blockSize="96px" />
      ) : (read.state === 'error' || read.state === 'offline') && items.length === 0 ? (
        <div class="state-message">
          <p class="state-text">تعذّرت قراءة خطة اليوم.</p>
          <Button onClick={read.reload}>إعادة المحاولة</Button>
        </div>
      ) : next === undefined ? (
        <p class="state-text">لا مواعيد بعد الآن اليوم.</p>
      ) : (
        <>
          <p class="plan-next">
            <span class="plan-when">{`${untilWords(nowMinutes, minutesOf(next.start ?? '00:00'))} · ${next.start}`}</span>
            <span class="plan-title">
              <bdi>{next.title}</bdi>
            </span>
          </p>
          {after.length > 0 && (
            <ul class="plan-list">
              {after.slice(0, 3).map((item) => (
                <li key={item.id} class="plan-row">
                  <span class="plan-time">{item.start}</span>
                  <bdi>{item.title}</bdi>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <div class="home-card-foot">
        <a class="home-more" href="/calendar">
          <Icon icon={cal} />
          التقويم
        </a>
      </div>
    </Card>
  );
}

export interface GoalsCardProps {
  goals: GoalsOut | undefined;
  state: 'loading' | 'ready' | 'unavailable';
  late: readonly LateItem[];
  onRetry(): void;
}

/** «أهدافي الجارية»: the four goals whose day comes first, each a link to its page with how far it is, and the word
 *  «هدف متأخر» when the late list names it. */
export function GoalsCard({ goals, state, late, onRetry }: GoalsCardProps) {
  const behind = new Set(late.flatMap((item) => (item.kind === 'goal_pace' ? [item.ref] : item.kind === 'milestone' ? [item.outcomeCode] : [])));
  const outcomes = [...(goals?.outcomes ?? [])].sort((a, b) => a.target_date.localeCompare(b.target_date)).slice(0, 4);
  return (
    <Card title="أهدافي الجارية" class="home-goals">
      {state === 'loading' ? (
        <Skeleton blockSize="96px" />
      ) : state === 'unavailable' ? (
        <div class="state-message">
          <p class="state-text">تعذّرت قراءة الأهداف.</p>
          <Button onClick={onRetry}>إعادة المحاولة</Button>
        </div>
      ) : outcomes.length === 0 ? (
        <div class="state-message">
          <p class="state-text">لا أهداف بعد.</p>
          <LinkButton href="/goals">الأهداف</LinkButton>
        </div>
      ) : (
        <ul class="goal-rows">
          {outcomes.map((o) => {
            const share = o.completion ?? (o.milestones_total > 0 ? o.milestones_done / o.milestones_total : null);
            return (
              <li key={o.code} class="goal-row">
                <a class="goal-row-title" href={`/goals/${encodeURIComponent(o.code)}`}>
                  <bdi>{o.title}</bdi>
                </a>
                {behind.has(o.code) && <Badge>هدف متأخر</Badge>}
                <span class="goal-row-share">{share === null ? '—' : fmt.pct(share)}</span>
              </li>
            );
          })}
        </ul>
      )}
      <div class="home-card-foot">
        <a class="home-more" href="/goals">
          كل الأهداف
        </a>
      </div>
    </Card>
  );
}
