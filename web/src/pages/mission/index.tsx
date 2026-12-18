/// <reference types="vite/client" />
// (for the stylesheet import below: the test tsconfig does not load vite client types itself)

import type { ComponentChildren } from 'preact';
import { useId } from 'preact/hooks';

import { ProgressBar } from '../../charts/ProgressBar';
import { useGoals } from '../../goals/data';
import { pctOrDash } from '../../goals/format';
import { categoryOf } from '../../goals/goal-domains';
import { titleOf } from '../../goals/target';
import { NO_CATEGORY } from '../../goals/timeline';
import type { GoalOutcome } from '../../goals/types';
import { activeOutcomes } from '../../goals/active';
import { useSettings } from '../../settings/data';
import type { TaskItem } from '../../tasks/types';
import { useTasks } from '../../tasks/useTasks';
import { useDigits } from '../../settings/digits';
import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { compass } from '../../ui/icons';
import { quote } from '../../ui/page-icons';
import { Skeleton } from '../../ui/Skeleton';
import './mission.css';

/** Where the person writes the two texts: the focus lands in the field «رسالتي» itself. */
export const EDIT_HREF = '/settings?section=profile&field=mission';

export { activeOutcomes, isEnded } from '../../goals/active';

export interface Category {
  name: string;
  goals: GoalOutcome[];
}

/** The goals by their category (`categoryOf`: the domain a big goal was given, else its track), in the order the
 *  categories first appear; the goals with none last, under «بلا فئة». */
export function byCategory(outcomes: readonly GoalOutcome[]): Category[] {
  const named = new Map<string, GoalOutcome[]>();
  const none: GoalOutcome[] = [];
  for (const o of outcomes) {
    const name = categoryOf(o);
    if (name === '') none.push(o);
    else named.set(name, [...(named.get(name) ?? []), o]);
  }
  const out = [...named].map(([name, goals]) => ({ name, goals }));
  if (none.length > 0) out.push({ name: NO_CATEGORY, goals: none });
  return out;
}

const goalTitle = (o: GoalOutcome): string => titleOf({ kind: 'outcome', ref: o.code, outcome: o, milestones: [], cards: [] });

/** One goal that serves the vision: its name (a link to it), its progress (the roll-up of its small goals, else its
 *  milestones), the habits that support it and one open task of it, when there are. */
function GoalLink({ goal, task }: { goal: GoalOutcome; task: TaskItem | undefined }) {
  const title = goalTitle(goal);
  const progress = goal.aggregate.completion ?? goal.completion;
  return (
    <div class="mpage-goal-row">
      <a class="mpage-goal" href={`/goals/${encodeURIComponent(goal.code)}`}>
        <bdi>{title}</bdi>
      </a>
      <div class="mpage-goal-progress">
        <ProgressBar value={progress ?? Number.NaN} label={title} />
        <span class="mpage-goal-pct">{pctOrDash(progress)}</span>
      </div>
      {goal.habits.length > 0 && (
        <p class="mpage-goal-meta">
          عادات داعمة:{' '}
          {goal.habits.map((h, i) => (
            <span key={h.code}>
              {i > 0 && '، '}
              <bdi>{h.title_ar}</bdi>
            </span>
          ))}
        </p>
      )}
      {task !== undefined && (
        <p class="mpage-goal-meta">
          مهمة: <bdi>{task.title}</bdi>
        </p>
      )}
    </div>
  );
}

/** The first open task of each goal, by the goal's code (tasks tied to a card or a milestone are not counted here). */
function firstTasks(items: readonly TaskItem[]): Map<string, TaskItem> {
  const out = new Map<string, TaskItem>();
  for (const t of items) if (t.goal_ref !== null && !t.done && !t.archived && !out.has(t.goal_ref)) out.set(t.goal_ref, t);
  return out;
}

function Piece({ name, text, mission = false }: { name: string; text: string; mission?: boolean }) {
  return (
    <div class={mission ? 'mpage-piece mpage-piece-mission' : 'mpage-piece'}>
      <h2 class="mpage-name">
        <Icon icon={mission ? quote : compass} size={16} />
        {name}
      </h2>
      {/* the person's own words, as written: line breaks and spaces kept, nothing added or changed */}
      {text === '' ? (
        <p class="mpage-empty">لم تُكتب بعد</p>
      ) : (
        <p class={mission ? 'mpage-text mpage-mission' : 'mpage-text mpage-reading'} dir="auto">
          {text}
        </p>
      )}
    </div>
  );
}

/** A calm line over a card whose newest reading failed: what is shown is the last saved copy. */
const Held = ({ children }: { children: ComponentChildren }) => (
  <p class="mpage-held" role="status">
    {children}
  </p>
);

/** `/mission`: «رسالتي ورؤيتي» as the person wrote them in the settings, then the top goals that serve the
 *  vision, by category. Nothing here is generated, suggested or reworded. Both cards fill the page; only the long
 *  text keeps a line of a readable length. */
export default function MissionPage() {
  useDigits();
  const settings = useSettings();
  const goals = useGoals();
  const tasks = useTasks();
  const servesId = useId();
  const loading = settings.data === undefined && settings.query.state === 'loading';
  const failed = settings.query.state === 'offline' || settings.query.state === 'error';
  const unavailable = settings.data === undefined && failed ? (settings.query.state === 'offline' ? 'offline' : 'error') : undefined;
  const mission = settings.data?.mission ?? '';
  const vision = settings.data?.vision ?? '';

  let body: ComponentChildren;
  if (loading) {
    body = (
      <>
        <Skeleton blockSize="26px" inlineSize="min(100%, 560px)" />
        <Skeleton blockSize="26px" inlineSize="min(80%, 420px)" />
        <Skeleton blockSize="96px" inlineSize="min(100%, 60ch)" />
      </>
    );
  } else if (unavailable !== undefined) {
    body = (
      <>
        <p class="mpage-empty">{unavailable === 'offline' ? 'لا نسخة محفوظة بعد' : 'تعذّرت القراءة الآن.'}</p>
        <Button onClick={settings.query.reload}>إعادة المحاولة</Button>
      </>
    );
  } else if (mission === '' && vision === '') {
    body = (
      <div class="mpage-start">
        {/* an empty saved copy read offline is still a copy: it may be empty only here */}
        {failed && <Held>تعذّر التحديث الآن؛ هذه آخر نسخة محفوظة.</Held>}
        <p class="mpage-start-title">لم تُكتب الرسالة أو الرؤية بعد — جملتان واضحتان تكفيان</p>
        <p class="mpage-empty">نص شخصي يُكتب كما هو، ولا يعدّله الذكاء ولا يقترحه.</p>
        <a class="btn btn-primary" href={EDIT_HREF}>
          كتابة الرسالة والرؤية
        </a>
      </div>
    );
  } else {
    body = (
      <>
        {failed && <Held>تعذّر التحديث الآن؛ هذه آخر نسخة محفوظة.</Held>}
        <Piece name="رسالتي" text={mission} mission />
        <hr class="mpage-hair" />
        <Piece name="رؤيتي" text={vision} />
      </>
    );
  }

  const active = goals.data === undefined ? [] : activeOutcomes(goals.data.outcomes);
  const categories = byCategory(active);
  const taskOf = firstTasks(tasks.items);
  const flat = categories.length === 1 && categories[0]?.name === NO_CATEGORY;
  let serves: ComponentChildren;
  if (goals.data === undefined) {
    serves =
      goals.state === 'loading' ? (
        <div class="mpage-domains mpage-domains-skeleton">
          <Skeleton blockSize="120px" />
          <Skeleton blockSize="120px" />
          <Skeleton blockSize="120px" />
          <Skeleton blockSize="120px" />
        </div>
      ) : (
        <>
          <p class="mpage-empty">{goals.state === 'offline' ? 'لا نسخة محفوظة بعد' : 'تعذّرت القراءة الآن.'}</p>
          <Button onClick={goals.reload}>إعادة المحاولة</Button>
        </>
      );
  } else if (active.length === 0) {
    serves = <p class="mpage-empty">لا أهداف كبرى جارية بعد.</p>;
  } else if (flat) {
    serves = (
      <ul class="mpage-goal-grid">
        {active.map((o) => (
          <li key={o.code}>
            <GoalLink goal={o} task={taskOf.get(o.code)} />
          </li>
        ))}
      </ul>
    );
  } else {
    serves = (
      <div class="mpage-domains">
        {categories.map((c) => (
          <section key={c.name} class="mpage-domain" aria-label={c.name}>
            <h3 class="mpage-domain-name">
              <bdi>{c.name}</bdi>
            </h3>
            <ul class="mpage-goals">
              {c.goals.map((o) => (
                <li key={o.code}>
                  <GoalLink goal={o} task={taskOf.get(o.code)} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    );
  }

  return (
    <div class="mission-page">
      <div class="mission-head">
        <div class="mission-head-text">
          <h1>رسالتي ورؤيتي</h1>
          <p class="mission-sub">بكلماتي كما كُتبت، بلا تعديل ولا اقتراح</p>
        </div>
        <a class="btn btn-quiet mpage-edit" href={EDIT_HREF}>
          تحرير في الإعدادات
        </a>
      </div>
      <div class="card mpage-card">{body}</div>
      <section class="card mpage-card" aria-labelledby={servesId}>
        <div class="mpage-card-head">
          <h2 id={servesId} class="card-title">
            ما يخدم الرؤية
          </h2>
          <a class="mpage-all" href="/goals">
            كل الأهداف
          </a>
        </div>
        {goals.data !== undefined && (goals.state === 'error' || goals.state === 'offline') && <Held>تعذّر التحديث الآن؛ هذه آخر نسخة محفوظة.</Held>}
        {serves}
      </section>
    </div>
  );
}
