import { type QueryResult, useQuery } from '../../../data/query';
import { fmt } from '../../../lib/format';
import { Button } from '../../../ui/Button';
import { Card } from '../../../ui/Card';
import { Skeleton } from '../../../ui/Skeleton';
import { LinkButton } from '../../home/LinkButton';
import { CelebrationCard } from './CelebrationCard';
import { type AchievementsOut, achievementsKey, earnedKey, graceWord, loadAchievements, milestoneName, restWord, streakWord, upcomingWord } from './data';
import './achievements.css';

/** «الإنجاز» on a habit's page (V2-P9, mock `detail-achv.tsx`): the kept streak with the rest day and the
 *  grace days left this month, its milestones, and the next one, said quietly. The rest day applies to a
 *  build habit on an every-day schedule only (`rest`), so it is not shown otherwise. Its own error and
 *  retry: the page around it still works. */
export function HabitAchievementsCard(props: { code: string; abstain?: boolean; rest?: boolean; reason?: string | null }) {
  const query = useQuery(achievementsKey, loadAchievements);
  return <HabitAchievementsView query={query} {...props} />;
}

/** The card over a read its page already holds (the habit page reads «إنجازاتي» once for itself and
 *  the card, so the keep is posted once). */
export function HabitAchievementsView({
  query,
  code,
  abstain = false,
  rest = !abstain,
  reason,
}: {
  query: QueryResult<AchievementsOut>;
  code: string;
  abstain?: boolean;
  rest?: boolean;
  /** The habit's identity sentence, for the celebration card (`null`: none written). */
  reason?: string | null;
}) {
  const out = query.data;
  const habit = out?.habits.find((h) => h.code === code);

  if (out === undefined) {
    return (
      <Card title="الإنجاز" class="ach-card">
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
  const grace = graceWord(habit, out.grace_per_month);
  return (
    <>
      {out.celebrate?.code === code && <CelebrationCard out={out} link reason={reason} />}
      <Card title="الإنجاز" class="ach-card">
        <dl class="facts">
          <div>
            <dt>{abstain ? 'الأيام النظيفة المتصلة' : 'السلسلة الحالية'}</dt>
            <dd>{streakWord(habit)}</dd>
          </div>
          {habit.best != null && (
            <div>
              <dt>أطول سلسلة</dt>
              <dd>{fmt.count(habit.best, 'day')}</dd>
            </div>
          )}
          {habit.grace_left != null && out.grace_per_month > 0 && (
            <div>
              <dt>أيام السماح المتبقية هذا الشهر</dt>
              <dd>{`${fmt.num(habit.grace_left)} من ${fmt.num(out.grace_per_month)}`}</dd>
            </div>
          )}
          {habit.unit === 'day' && rest && (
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
              <li key={earnedKey(habit, m)} class="ach-row">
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
