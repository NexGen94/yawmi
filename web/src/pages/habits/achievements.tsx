/// <reference types="vite/client" />
// (for the stylesheet import below: the test tsconfig does not load vite client types itself)

import { useState } from 'preact/hooks';

import { api } from '../../api/client';
import { unwrap } from '../../api/unwrap';
import { useQuery } from '../../data/query';
import { fmt } from '../../lib/format';
import { Card } from '../../ui/Card';
import { Icon } from '../../ui/Icon';
import { check, refresh, target } from '../../ui/icons';
import { award, lock, shield } from '../../ui/page-icons';
import { Skeleton } from '../../ui/Skeleton';
import { StateFrame } from '../../ui/StateFrame';
import { Toast } from '../../ui/Toast';
import { CelebrationCard } from './achievements/CelebrationCard';
import {
  type AchievementsOut,
  achievementsKey,
  earnedKey,
  earnedList,
  emptyText,
  graceLabel,
  loadAchievements,
  type MilestoneKind,
  milestoneName,
  notYetList,
  restWord,
} from './achievements/data';
import { useGraceNotice } from './achievements/grace-notice';
import './achievements/achievements.css';

/** How many reached milestones show before «عرض الأقدم». */
const FIRST = 6;

const kindIcon = (kind: MilestoneKind) => (kind === 'return' ? refresh : kind === 'goal' ? target : award);

function Reached({ out }: { out: AchievementsOut }) {
  const list = earnedList(out);
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, FIRST);
  return (
    <Card title="ما تحقق" class="ach-card">
      {list.length === 0 ? (
        <p class="ach-note">{emptyText(out)}</p>
      ) : (
        <>
          <ul class="ach-list">
            {shown.map(({ habit, milestone }) => (
              <li key={earnedKey(habit, milestone)} class="ach">
                <span class="ach-ico">
                  <Icon icon={kindIcon(milestone.kind)} />
                </span>
                <div class="ach-t">
                  <b>{milestoneName(milestone.kind, habit.unit)}</b>
                  <span>
                    {habit.title_ar} · <time dateTime={milestone.earned_on}>{fmt.day(milestone.earned_on)}</time>
                  </span>
                </div>
                <Icon icon={check} size={16} class="ach-done" />
              </li>
            ))}
          </ul>
          {!all && list.length > FIRST && (
            <button type="button" class="btn btn-quiet ach-more" onClick={() => setAll(true)}>
              {`عرض الأقدم (${fmt.num(list.length - FIRST)})`}
            </button>
          )}
        </>
      )}
    </Card>
  );
}

function NotYet({ out }: { out: AchievementsOut }) {
  const list = notYetList(out);
  return (
    <Card title="لم يحن بعد" class="ach-card">
      {list.length === 0 ? (
        <p class="ach-note">لا معالم باقية لعادة سارية.</p>
      ) : (
        <ul class="ach-list">
          {list.map(({ habit, kind, leftWord }) => (
            <li key={`${habit.code}:${kind}`} class="ach locked">
              <span class="ach-ico">
                <Icon icon={lock} />
              </span>
              <div class="ach-t">
                <b>{milestoneName(kind, habit.unit)}</b>
                <span>{`${habit.title_ar} · ${leftWord}`}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Next({ out }: { out: AchievementsOut }) {
  const next = out.habits.filter((h) => h.active && h.upcoming);
  return (
    <Card title="القادم" class="ach-card">
      {next.length === 0 ? (
        <p class="ach-note">لا عادة سارية الآن.</p>
      ) : (
        <ul class="ach-list">
          {next.map((habit) => {
            const up = habit.upcoming;
            if (!up) return null;
            const name = milestoneName(up.kind, habit.unit);
            const have = Math.min(up.have, up.need);
            return (
              <li key={habit.code} class="ach-due">
                <a class="ach-row-link ach-row-title" href={`/habits/${encodeURIComponent(habit.code)}`}>
                  <span class="ach-ms" aria-hidden="true" />
                  <span class="ach-t">
                    <b>{name}</b>
                    <span>{`${habit.title_ar} · ${fmt.num(have)} من ${fmt.num(up.need)}`}</span>
                  </span>
                  <svg class="ach-chev" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" />
                  </svg>
                </a>
                <meter class="ach-meter" min={0} max={up.need} value={have} aria-label={`${habit.title_ar}: ${name}، ${fmt.num(have)} من ${fmt.num(up.need)}`} />
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/** «أيام السماح»: the grace days in the number the server gives (none, one or two a month), the ones used
 *  this month with their habit, and the rest day in force. */
function Grace({ out }: { out: AchievementsOut }) {
  const per = out.grace_per_month;
  const daily = out.habits.filter((h) => h.active && h.grace_left != null);
  const used = daily
    .flatMap((habit) => habit.grace_used.map((day) => ({ habit, day })))
    .sort((a, b) => b.day.localeCompare(a.day));
  const open = daily.some((h) => (h.grace_left ?? 0) > 0);
  return (
    <Card title="أيام السماح" class="ach-card">
      <p class="ach-sub">{per > 0 ? `${graceLabel(per)} لكل عادة يومية` : graceLabel(per)}</p>
      {per <= 0 ? (
        <p class="ach-note ach-line">
          <Icon icon={shield} size={16} />
          <span>بلا أيام سماح: أي يوم يفوت يقطع السلسلة.</span>
        </p>
      ) : (
        <>
          {(open || used.length > 0) && (
            <ul class="ach-grace">
              {open && (
                <li class="ach-grace-day">
                  <b>متاح</b>
                  <span>يُستعمل تلقائياً إن فات يوم، فلا تنقطع السلسلة.</span>
                </li>
              )}
              {used.map(({ habit, day }) => (
                <li key={`${habit.code}:${day}`} class="ach-grace-day used">
                  <b>
                    استُعمل <time dateTime={day}>{fmt.dayShort(day)}</time>
                  </b>
                  <span>{habit.title_ar}</span>
                </li>
              ))}
            </ul>
          )}
          <p class="ach-note ach-line">
            <Icon icon={shield} size={16} />
            <span>السماح يحفظ السلسلة ولا يُحسب إنجازاً، ويتجدد أول كل شهر.</span>
          </p>
        </>
      )}
      <p class="ach-note">{`${restWord(out.rest_weekday)} لعادة كل يوم.`}</p>
    </Card>
  );
}

/** The celebration with the habit's own reason: the habits are read only when there is a celebration. */
function Celebration({ out }: { out: AchievementsOut }) {
  const code = out.celebrate?.code;
  const habits = useQuery(`achievements-habits:${code ?? ''}`, (signal) => api.GET('/v1/habits', { signal }).then(unwrap));
  const habit = habits.data?.find((h) => h.code === code);
  return <CelebrationCard out={out} reason={habit === undefined ? undefined : habit.identity_text} />;
}

function PageSkeleton() {
  return (
    <div class="ach-cols">
      <div class="ach-col">
        <Skeleton blockSize="220px" inlineSize="100%" />
        <Skeleton blockSize="140px" inlineSize="100%" />
      </div>
      <div class="ach-col">
        <Skeleton blockSize="220px" inlineSize="100%" />
        <Skeleton blockSize="140px" inlineSize="100%" />
      </div>
    </div>
  );
}

/** `/habits/achievements` «إنجازاتي» (a one-level page file, so its lazy chunk is named page-habits-achievements
 *  and stays out of the first load; its parts are in ./achievements/) (V3-08, REWARDS §4): two columns on a
 *  wide window, what was reached (newest first) with the grace days beside what is not reached yet and what
 *  comes next. No points, no ranks, no comparison. Opening it keeps the milestones due
 *  (`POST /v1/achievements/keep`): a milestone shown here is never taken back. */
export default function AchievementsPage() {
  const query = useQuery(achievementsKey, loadAchievements);
  const out = query.data;
  const count = out ? earnedList(out).length : 0;
  const near = out ? out.habits.filter((h) => h.active && h.upcoming).length : 0;
  const grace = useGraceNotice(query);
  return (
    <>
      <div class="ach-page">
        <div class="ach-head">
          <h1>إنجازاتي</h1>
          {out && (
            <p class="ach-head-sub">
              <span>{count === 0 ? 'لا معالم بعد' : `${fmt.num(count)} محققة`}</span>
              <span>{`${fmt.num(near)} قريبة`}</span>
              <span>بلا نقاط ولا ترتيب بين الناس</span>
            </p>
          )}
        </div>
        <StateFrame
          state={query.state}
          stale={query.stale}
          emptyText={out ? emptyText(out) : ''}
          emptyCard
          empty={out !== undefined && out.habits.length === 0}
          emptyAction={
            <a class="btn btn-primary" href="/habits/new">
              عادة جديدة
            </a>
          }
          onRetry={query.reload}
          skeleton={<PageSkeleton />}
        >
          {out && (
            <>
              {out.celebrate && <Celebration out={out} />}
              <div class="ach-cols">
                <div class="ach-col">
                  <Reached out={out} />
                  <Grace out={out} />
                </div>
                <div class="ach-col">
                  <NotYet out={out} />
                  <Next out={out} />
                </div>
              </div>
            </>
          )}
        </StateFrame>
      </div>
      {/* outside the page's size container, so its fixed dock is not anchored to it */}
      <Toast message={grace.message ?? ''} onDismiss={grace.message ? grace.dismiss : undefined} />
    </>
  );
}
