/// <reference types="vite/client" />
// (for the stylesheet import below: the test tsconfig does not load vite client types itself)

import type { ComponentChildren } from 'preact';
import { useId } from 'preact/hooks';

import { useGoals } from '../../goals/data';
import { titleOf } from '../../goals/target';
import { NO_CATEGORY } from '../../goals/timeline';
import type { GoalOutcome } from '../../goals/types';
import { useSettings } from '../../settings/data';
import { useDigits } from '../../settings/digits';
import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { compass, quote } from '../../ui/icons';
import { Skeleton } from '../../ui/Skeleton';
import './mission.css';

/** Where the person writes the two texts. */
export const EDIT_HREF = '/settings?section=profile';

/** The words with which the person says a top goal is over (the status is their own text). Whole words:
 *  «مؤجل» (postponed) is not among them, as a postponed goal still serves the vision. */
const ENDED_WORDS = new Set([
  'مكتمل', 'مكتملة', 'منجز', 'منجزة', 'منتهي', 'منتهية', 'مغلق', 'مغلقة', 'ملغي', 'ملغاة', 'ملغى', 'متوقف', 'متوقفة', 'مؤرشف', 'مؤرشفة',
]);
/** A word before an ending word that turns it round: «غير مكتمل», «ليس مكتملاً», «لم يكتمل». */
const NEGATORS = new Set(['غير', 'ليس', 'ليست', 'لم', 'لا', 'بدون', 'دون']);

// Words are runs of letters and digits (and the marks that sit on letters): anything else, a space, a
// punctuation mark or a symbol a person typed after the word (a tick, a dash), separates them.
const wordsOf = (status: string): string[] => status.split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w !== '');
const bare = (word: string): string => word.replace(/^ال/u, '');

/** Whether a status says the goal is over: an ending word as a whole word, and not just after a negator. */
export function isEnded(status: string): boolean {
  const words = wordsOf(status);
  return words.some((word, i) => ENDED_WORDS.has(bare(word)) && !NEGATORS.has(words[i - 1] ?? ''));
}

/** The top goals that are on: each outcome once, in the order of the plan. */
export function activeOutcomes(outcomes: readonly GoalOutcome[]): GoalOutcome[] {
  const seen = new Set<string>();
  return outcomes.filter((o) => {
    if (seen.has(o.code) || isEnded(o.status)) return false;
    seen.add(o.code);
    return true;
  });
}

export interface Category {
  name: string;
  goals: GoalOutcome[];
}

/** The goals by the category a person gave each one (its `track`), in the order the categories first appear;
 *  the goals with none last, under «بلا فئة». */
export function byCategory(outcomes: readonly GoalOutcome[]): Category[] {
  const named = new Map<string, GoalOutcome[]>();
  const none: GoalOutcome[] = [];
  for (const o of outcomes) {
    const track = o.track.trim();
    if (track === '') none.push(o);
    else named.set(track, [...(named.get(track) ?? []), o]);
  }
  const out = [...named].map(([name, goals]) => ({ name, goals }));
  if (none.length > 0) out.push({ name: NO_CATEGORY, goals: none });
  return out;
}

const goalTitle = (o: GoalOutcome): string => titleOf({ kind: 'outcome', ref: o.code, outcome: o, milestones: [], cards: [] });

function GoalLink({ goal }: { goal: GoalOutcome }) {
  return (
    <a class="mpage-goal" href={`/goals/${encodeURIComponent(goal.code)}`}>
      <bdi>{goalTitle(goal)}</bdi>
    </a>
  );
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
        <p class="mpage-start-title">لم تُكتب الرسالة أو الرؤية بعد — جملتان واضحتان تكفيان</p>
        <p class="mpage-empty">النص شخصي: يُكتب بكلماتك، ولا يعدّله الذكاء ولا يقترحه.</p>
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
            <GoalLink goal={o} />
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
                  <GoalLink goal={o} />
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
