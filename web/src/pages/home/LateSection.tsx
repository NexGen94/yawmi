import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';

import { fmt } from '../../lib/format';
import { impactSentence, type LateItem } from '../../progress/impact';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { CheckRow } from '../../ui/CheckRow';
import { Card } from '../../ui/Card';
import { Skeleton } from '../../ui/Skeleton';

/** How many items show before «عرض الكل» (design 9.2). */
export const SHOWN = 5;

export interface LateSectionProps {
  items: readonly LateItem[];
  /** The plan (milestones and goals): still being read, read, or not readable. What is late in it is
   *  not known until it is read, so «no late» is said only when it is. */
  plan: 'loading' | 'ready' | 'unavailable';
  /** The check mark of a late habit: logs it for today, as the row of «العادات المستحقة» does. */
  onTick(code: string): void;
  /** Reads the plan again when it could not be read (R-handover m-8). */
  onRetry?(): void;
  /** How many show before «عرض الكل» (default 5; the phone in the morning shows 3). */
  limit?: number;
}

const keyOf = (item: LateItem): string => {
  switch (item.kind) {
    case 'milestone':
      return `m:${item.pageId}`;
    case 'goal_pace':
      return `g:${item.ref}`;
    default:
      return `h:${item.code}`;
  }
};

/** An outcome code inside an Arabic sentence is isolated left to right, so «G-0000000a» is not read
 *  backwards. The text itself is unchanged. */
function Sentence({ text }: { text: string }) {
  const nodes: ComponentChildren[] = [];
  const isolated = /G-[0-9a-f]{8}/g;
  let from = 0;
  for (const match of text.matchAll(isolated)) {
    const at = match.index;
    if (at > from) nodes.push(text.slice(from, at));
    nodes.push(
      <bdi key={at} dir="ltr">
        {match[0]}
      </bdi>,
    );
    from = at + match[0].length;
  }
  if (from < text.length) nodes.push(text.slice(from));
  return <>{nodes}</>;
}

function hrefOf(item: Exclude<LateItem, { kind: 'habit_period' }>): string {
  if (item.kind === 'abstain_slip' || item.kind === 'habit_daily') return `/habits/${encodeURIComponent(item.code)}`;
  return `/goals/${encodeURIComponent(item.kind === 'milestone' ? item.pageId : item.ref)}`;
}

/** Neutral, never red: a habit behind its pace is a fact about the pace, not a failure. */
const LATE = <Badge>خلف الوتيرة</Badge>;

/** One late item: a habit with a check mark (not an abstain habit, which has nothing to tick), a
 *  milestone or a goal as a link to its page. Each says «خلف الوتيرة» in words and its impact sentence. */
function LateRow({ item, onTick }: { item: LateItem; onTick(code: string): void }) {
  const sentence = impactSentence(item);
  // A check mark logs today: only for a habit that is scheduled today. A habit that is not (a weekday
  // habit on its day off) is a link to its page, as an abstain habit is.
  if (item.kind === 'habit_period' || (item.kind === 'habit_daily' && item.notDueToday !== true)) {
    return (
      <li class="late-item">
        <CheckRow
          checked={false}
          label={item.title}
          note={<Sentence text={sentence} />}
          badge={LATE}
          hint="تسجيل العادة لهذا اليوم"
          onToggle={() => onTick(item.code)}
        />
      </li>
    );
  }
  const href = hrefOf(item);
  return (
    <li class="late-item">
      <a class="late-link" href={href}>
        <span class="late-head">
          <span class="late-title">{item.title}</span>
          {LATE}
        </span>
        <span class="late-sentence">
          <Sentence text={sentence} />
        </span>
      </a>
    </li>
  );
}

/** «قيد الاستحقاق»: the milestones past their day, the habits behind their pace and the goals under
 *  their pace, in that order; five of them (three on a phone in the morning), then «عرض الكل». */
export function LateSection({ items, plan, onTick, onRetry, limit = SHOWN }: LateSectionProps) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, limit);
  return (
    <Card title="قيد الاستحقاق" class="late-section">
      {shown.length > 0 && (
        <ul class="late-list">
          {shown.map((item) => (
            <LateRow key={keyOf(item)} item={item} onTick={onTick} />
          ))}
        </ul>
      )}
      {items.length === 0 && plan === 'loading' && <Skeleton blockSize="var(--hit)" />}
      {items.length === 0 && plan === 'ready' && <p class="late-empty">لا شيء قيد الاستحقاق اليوم.</p>}
      {plan === 'unavailable' && <p class="late-empty">تعذّرت قراءة الخطة؛ قد تكون فيها محطات قيد الاستحقاق.</p>}
      {plan === 'unavailable' && onRetry && <Button onClick={onRetry}>إعادة المحاولة</Button>}
      {!all && items.length > limit && (
        <button type="button" class="btn btn-quiet" onClick={() => setAll(true)}>
          {`عرض الكل (${fmt.num(items.length)})`}
        </button>
      )}
    </Card>
  );
}
