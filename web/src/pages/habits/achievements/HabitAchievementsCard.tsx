import { useQuery } from '../../../data/query';
import { fmt } from '../../../lib/format';
import { Button } from '../../../ui/Button';
import { Card } from '../../../ui/Card';
import { Skeleton } from '../../../ui/Skeleton';
import { LinkButton } from '../../home/LinkButton';
import { CelebrationCard } from './CelebrationCard';
import { achievementsKey, graceWord, loadAchievements, milestoneName, restWord, streakWord, upcomingWord } from './data';
import './achievements.css';

/** The kept streak of one habit in its detail page (V2-P9): the streak with the rest day and the grace days
 *  of this month, its milestones, and the next one. Its own error and retry: the page around it still works. */
export function HabitAchievementsCard({ code }: { code: string }) {
  const query = useQuery(achievementsKey, loadAchievements);
  const out = query.data;
  const habit = out?.habits.find((h) => h.code === code);

  if (out === undefined) {
    return (
      <Card title="السلسلة المحفوظة" class="ach-card">
        {query.state === 'loading' ? (
          <Skeleton blockSize="96px" />
        ) : (
          <>
            <p class="ach-note" role="alert">
              {query.state === 'offline' ? 'لا نسخة محفوظة من السلسلة بعد' : 'تعذّر تحميل السلسلة'}
            </p>
            <Button onClick={query.reload}>إعادة المحاولة</Button>
          </>
        )}
      </Card>
    );
  }
  if (!habit) return null;
  const grace = graceWord(habit);
  return (
    <>
      {out.celebrate?.code === code && <CelebrationCard out={out} />}
      <Card title="السلسلة المحفوظة" class="ach-card">
        <dl class="facts">
          <div>
            <dt>السلسلة</dt>
            <dd>{streakWord(habit)}</dd>
          </div>
          {habit.best != null && (
            <div>
              <dt>أطول سلسلة</dt>
              <dd>{fmt.count(habit.best, 'day')}</dd>
            </div>
          )}
          {habit.unit === 'day' && (
            <div>
              <dt>الراحة</dt>
              <dd>{restWord(out.rest_weekday)}</dd>
            </div>
          )}
        </dl>
        {grace && <p class="ach-note">{grace}</p>}
        {habit.earned.length > 0 && (
          <ul class="ach-list" aria-label="معالم هذه العادة">
            {habit.earned.map((m) => (
              <li key={m.kind} class="ach-row">
                {milestoneName(m.kind, habit.unit)} · <time dateTime={m.earned_on}>{fmt.dayShort(m.earned_on)}</time>
              </li>
            ))}
          </ul>
        )}
        {habit.upcoming && <p class="ach-note">{upcomingWord(habit.upcoming, habit.unit)}</p>}
        <LinkButton href="/habits/achievements">إنجازاتي</LinkButton>
      </Card>
    </>
  );
}
