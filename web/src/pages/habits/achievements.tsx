/// <reference types="vite/client" />
// (for the stylesheet import below: the test tsconfig does not load vite client types itself)

import { useQuery } from '../../data/query';
import { fmt } from '../../lib/format';
import { Card } from '../../ui/Card';
import { Skeleton } from '../../ui/Skeleton';
import { StateFrame } from '../../ui/StateFrame';
import { LinkButton } from '../home/LinkButton';
import { CelebrationCard } from './achievements/CelebrationCard';
import {
  type AchievementsOut,
  achievementsKey,
  EMPTY_TEXT,
  earnedList,
  graceWord,
  loadAchievements,
  milestoneName,
  restWord,
  streakWord,
  upcomingWord,
} from './achievements/data';
import './achievements/achievements.css';

function Earned({ out }: { out: AchievementsOut }) {
  const list = earnedList(out);
  return (
    <Card title="المعالم المكتسبة">
      {list.length === 0 ? (
        <p class="ach-note">{EMPTY_TEXT}</p>
      ) : (
        <ul class="ach-list">
          {list.map(({ habit, milestone }) => (
            <li key={`${habit.code}:${milestone.kind}`} class="ach-row">
              <p class="ach-row-title">
                {milestoneName(milestone.kind, habit.unit)} · {habit.title_ar}
              </p>
              <time class="ach-note" dateTime={milestone.earned_on}>
                {fmt.day(milestone.earned_on)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Next({ out }: { out: AchievementsOut }) {
  const active = out.habits.filter((h) => h.active);
  return (
    <Card title="القادم والسماح">
      <p class="ach-note">{restWord(out.rest_weekday)} لعادة كل يوم. يوما سماح في كل شهر يحفظان سلسلة جارية من يوم فائت.</p>
      {active.length === 0 ? (
        <p class="ach-note">لا عادة سارية الآن.</p>
      ) : (
        <ul class="ach-list">
          {active.map((habit) => {
            const grace = graceWord(habit);
            return (
              <li key={habit.code} class="ach-row">
                <a class="ach-row-link ach-row-title" href={`/habits/${encodeURIComponent(habit.code)}`}>
                  <span>
                    {habit.title_ar} · {streakWord(habit)}
                  </span>
                  <svg class="ach-chev" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" />
                  </svg>
                </a>
                {habit.upcoming && (
                  <>
                    <p class="ach-note">{upcomingWord(habit.upcoming, habit.unit)}</p>
                    <meter
                      class="ach-meter"
                      min={0}
                      max={habit.upcoming.need}
                      value={Math.min(habit.upcoming.have, habit.upcoming.need)}
                      aria-label={`${habit.title_ar}: ${upcomingWord(habit.upcoming, habit.unit)}`}
                    />
                  </>
                )}
                {grace && <p class="ach-note">{grace}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function PageSkeleton() {
  return (
    <>
      <Skeleton blockSize="140px" inlineSize="100%" />
      <Skeleton blockSize="220px" inlineSize="100%" />
    </>
  );
}

/** `/habits/achievements` «إنجازاتي» (a one-level page file, so its lazy chunk is named page-habits-achievements
 *  and stays out of the first load; its parts are in ./achievements/) (V2-P9, REWARDS §4): what the habits have reached and what comes next,
 *  with the rest day and the grace days. No points, no ranks, no comparison. Opening it keeps the milestones
 *  due (`POST /v1/achievements/keep`): a milestone shown here is never taken back. */
export default function AchievementsPage() {
  const query = useQuery(achievementsKey, loadAchievements);
  const out = query.data;
  const count = out ? earnedList(out).length : 0;
  return (
    <div class="ach-page">
      <div class="review-head">
        <h1>إنجازاتي</h1>
        <LinkButton href="/habits">العادات</LinkButton>
      </div>
      <StateFrame
        state={query.state}
        stale={query.stale}
        emptyText={EMPTY_TEXT}
        empty={out !== undefined && out.habits.length === 0}
        emptyAction={<LinkButton href="/habits/new" variant="primary">عادة جديدة</LinkButton>}
        onRetry={query.reload}
        skeleton={<PageSkeleton />}
      >
        {out && (
          <>
            <p class="ach-note">{count === 0 ? 'لا معالم بعد' : `المعالم المتحققة: ${fmt.num(count)}`}</p>
            <CelebrationCard out={out} />
            <Earned out={out} />
            <Next out={out} />
          </>
        )}
      </StateFrame>
    </div>
  );
}
