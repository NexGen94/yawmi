/// <reference types="vite/client" />
// (for the stylesheet import below: the test tsconfig does not load vite client types itself)

import type { ComponentChildren } from 'preact';

import { useGoals } from '../../goals/data';
import { titleOf } from '../../goals/target';
import type { GoalOutcome } from '../../goals/types';
import { useSettings } from '../../settings/data';
import { useDigits } from '../../settings/digits';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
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

const wordsOf = (status: string): string[] => status.split(/[\s:;,.،؛·|/()\-–—✓✔]+/u).filter((w) => w !== '');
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

function Piece({ name, text, reading = false }: { name: string; text: string; reading?: boolean }) {
  return (
    <div class="mpage-piece">
      <h2 class="mpage-name">{name}</h2>
      {/* the person's own words, as written: line breaks and spaces kept, nothing added or changed */}
      {text === '' ? <p class="mpage-empty">لم تُكتب بعد</p> : <p class={reading ? 'mpage-text mpage-reading' : 'mpage-text'}>{text}</p>}
    </div>
  );
}

/** `/mission`: «رسالتي ورؤيتي» as the person wrote them in the settings, then the top goals that
 *  serve the vision. Nothing here is generated, suggested or reworded. The card fills the page; only
 *  the long text keeps a line of a readable length. */
export default function MissionPage() {
  useDigits();
  const settings = useSettings();
  const goals = useGoals();
  const loading = settings.data === undefined && settings.query.state === 'loading';
  const unavailable =
    settings.data === undefined && settings.query.state !== 'loading' ? (settings.query.state === 'offline' ? 'offline' : 'error') : undefined;

  let body: ComponentChildren;
  if (loading) {
    body = (
      <>
        <Skeleton />
        <Skeleton inlineSize="70%" />
      </>
    );
  } else if (unavailable !== undefined) {
    body = (
      <>
        <p class="mpage-empty">{unavailable === 'offline' ? 'لا نسخة محفوظة بعد' : 'تعذّرت القراءة الآن.'}</p>
        <Button onClick={settings.query.reload}>إعادة المحاولة</Button>
      </>
    );
  } else {
    body = (
      <>
        <Piece name="رسالتي" text={settings.data?.mission ?? ''} />
        <Piece name="رؤيتي" text={settings.data?.vision ?? ''} reading />
      </>
    );
  }

  const active = goals.data === undefined ? [] : activeOutcomes(goals.data.outcomes);
  let serves: ComponentChildren;
  if (goals.data === undefined) {
    serves =
      goals.state === 'loading' ? (
        <Skeleton />
      ) : (
        <>
          <p class="mpage-empty">{goals.state === 'offline' ? 'لا نسخة محفوظة بعد' : 'تعذّرت القراءة الآن.'}</p>
          <Button onClick={goals.reload}>إعادة المحاولة</Button>
        </>
      );
  } else if (active.length === 0) {
    serves = <p class="mpage-empty">لا أهداف كبرى جارية بعد.</p>;
  } else {
    serves = (
      <ul class="mpage-goals">
        {active.map((o) => (
          <li key={o.code}>
            <a class="mpage-goal" href={`/goals/${o.code}`}>
              {titleOf({ kind: 'outcome', ref: o.code, outcome: o, milestones: [], cards: [] })}
            </a>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div class="mission-page">
      <h1>رسالتي ورؤيتي</h1>
      <Card class="mpage-card">
        {body}
        <a class="btn btn-quiet mpage-edit" href={EDIT_HREF}>
          تحرير في الإعدادات
        </a>
      </Card>
      <Card title="ما يخدم الرؤية" class="mpage-card">
        {serves}
      </Card>
    </div>
  );
}
