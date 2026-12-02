import { useState } from 'preact/hooks';

import { SourceCards } from '../../ai/SourceCards';
import type { components } from '../../api/schema';
import { openCountText } from '../../lib/counts';
import { focusScore, NO_TARGET, scoreLine } from '../../focus/today';
import { fmt } from '../../lib/format';
import { Card } from '../../ui/Card';
import { AiLine } from './AiLine';
import { lineKey, readHidden, writeHidden } from './ai-hidden';

type JournalEntryOut = components['schemas']['JournalEntryOut'];

/** The two lines of the AI, with the number of sources they stand on and the cards of those
 *  sources. Always an estimate. */
export interface SummaryInsight {
  kicker: string;
  lines: string[];
  question: string | null;
  sourceCount: number;
  /** The cards of the sources and the days they come from (a row older than task 18 has none). */
  cards?: components['schemas']['SourceCard'][];
  days?: string[];
}

export interface DaySummaryProps {
  morning: JournalEntryOut | undefined;
  evening: JournalEntryOut | undefined;
  insight: SummaryInsight | null;
  /** The minutes of focus today and the target they are measured against (design 9.5). */
  focus?: { minutes: number; target: number | null };
  /** The day (ISO): the hidden lines are keyed by it. */
  day?: string;
  /** Today's habits, done of due: the plain line says them when the AI has no accepted line. */
  numbers?: { done: number; due: number };
  /** The note after a line is hidden («أُخفي هذا السطر.» with «تراجع»): the page shows it in its toast. */
  onNote?(note: { message: string; undo(): void } | null): void;
}

interface Priority {
  title: string;
  state: 'done' | 'open' | 'moved';
}

const STATE_NOTE: Record<Priority['state'], string | null> = { open: null, done: 'منجزة', moved: 'منقولة إلى الغد' };

function titleOf(value: unknown): string | null {
  const title = (value as { title?: unknown } | null)?.title;
  return typeof title === 'string' && title.trim() !== '' ? title : null;
}

/** The priorities of the morning, with the state the evening gave them (open until it says more). */
export function prioritiesOf(morning: JournalEntryOut | undefined, evening: JournalEntryOut | undefined): Priority[] {
  const planned = morning?.answers.priorities;
  if (!Array.isArray(planned)) return [];
  const closed = Array.isArray(evening?.answers.priorities) ? (evening?.answers.priorities as unknown[]) : [];
  const states = new Map<string, Priority['state']>();
  for (const entry of closed) {
    const title = titleOf(entry);
    const state = (entry as { state?: unknown }).state;
    if (title !== null && (state === 'done' || state === 'open' || state === 'moved')) states.set(title, state);
  }
  return planned.flatMap((entry) => {
    const title = titleOf(entry);
    return title === null ? [] : [{ title, state: states.get(title) ?? 'open' }];
  });
}

export { openCountText };

/** «استناداً إلى مصدر واحد»، «مصدرين»، «5 مصادر»، «11 مصدراً». */
export function sourcesText(n: number): string {
  if (n === 1) return 'استناداً إلى مصدر واحد';
  return `استناداً إلى ${fmt.countAfter(n, 'source')}`;
}

/** The focus line of the day: «50 · 45 من 90 دقيقة · للوعي الذاتي», or the minutes and what is
 *  missing when there is no target. Nothing at all when there is neither. */
function focusLine(focus: DaySummaryProps['focus']): string | null {
  if (focus === undefined || (focus.minutes <= 0 && focus.target === null)) return null;
  const score = focusScore(focus.minutes, focus.target);
  if (score !== null && focus.target !== null) return `درجة التركيز: ${scoreLine(score, focus.minutes, focus.target)}`;
  return `التركيز: ${fmt.count(focus.minutes, 'minute')} · ${NO_TARGET}`;
}

/** A short day with its Hijri (Umm al-Qura) date beside it: «8 نوفمبر (28 جمادى الأولى 1448 هـ)». */
const shortWithHijri = (iso: string): string => `${fmt.dayShort(iso)} (${fmt.hijri(iso)})`;

/** «من أيام: …», each day with its Hijri date. */
const daysText = (days: readonly string[]): string => `من أيام: ${days.map(shortWithHijri).join('، ')}`;

/** Where an AI line came from, in words, from what the insight carries and nothing else: the number of
 *  sources, their labels, and the days. */
export function fromText(insight: SummaryInsight): string {
  const parts: string[] = [];
  const cards = insight.cards ?? [];
  const days = insight.days ?? [];
  if (insight.sourceCount > 0) parts.push(sourcesText(insight.sourceCount));
  if (cards.length > 0) parts.push(cards.map((c) => c.label).join('، '));
  if (days.length > 0) parts.push(daysText(days));
  return parts.length > 0 ? `من أي بيانات: ${parts.join(' · ')}.` : 'لم يُرفق مع هذا السطر تفصيل عن مصادره.';
}

/** The line that holds the focus is about to leave: hand the focus on, so it does not fall to the page
 *  body. The next line's «لماذا هذا؟», else the heading of the card («ملخص اليوم»). */
function keepFocus(): void {
  const active = document.activeElement;
  const root = active instanceof HTMLElement ? active.closest<HTMLElement>('.day-summary') : null;
  const line = active instanceof HTMLElement ? active.closest('.ai-line') : null;
  if (!root || !line) return;
  const after = [...root.querySelectorAll('.ai-line')].filter((other) => Boolean(line.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING));
  const why = after.map((other) => other.querySelector<HTMLElement>('.ai-why')).find((el) => el !== null);
  if (why) {
    why.focus();
    return;
  }
  const heading = root.querySelector<HTMLElement>('.card-title');
  if (heading) {
    heading.tabIndex = -1;
    heading.focus();
  }
}

/** The plain line from today's numbers, when the AI gave no line we can show: no AI, no estimate. */
function plainLine(numbers: { done: number; due: number }, focus: DaySummaryProps['focus']): string {
  // The noun follows its number: «أُنجز 1 من عادة واحدة», «3 من 6 عادات», «11 من 12 عادة».
  const habits = `أُنجز ${fmt.num(numbers.done)} من ${fmt.countAfter(numbers.due, 'habit')} اليوم`;
  return focus !== undefined && focus.minutes > 0 ? `${habits} · التركيز ${fmt.count(focus.minutes, 'minute')}` : habits;
}

const PLAIN_HOW = 'كيف حُسب: من أرقام اليوم على هذا الجهاز، بلا ذكاء اصطناعي.';

/** The works of the day: the three priorities of the morning, the focus score, and the AI's lines
 *  with their sources (each can say why and be hidden), or a plain line from the numbers. */
export function DaySummary({ morning, evening, insight, focus, day = '', numbers, onNote }: DaySummaryProps) {
  // Hidden on this device, per day and kicker; kept in memory too, for a storage that cannot be written.
  const [hidden, setHidden] = useState<ReadonlySet<string>>(readHidden);
  // From the latest set, not the one this render saw: a note's «تراجع» can be called from an older render
  // and must change its own line only.
  const change = (key: string, away: boolean): void => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (away) next.add(key);
      else next.delete(key);
      writeHidden(next);
      return next;
    });
  };
  const hide = (key: string): void => {
    keepFocus();
    change(key, true);
    onNote?.({ message: 'أُخفي هذا السطر.', undo: () => change(key, false) });
  };
  const plainKey = `${day}|plain`;
  const focusText = focusLine(focus);
  const priorities = prioritiesOf(morning, evening);
  const open = priorities.filter((p) => p.state === 'open').length;
  // The lines still showing. With all of them hidden the kicker, the sources and the days would stand
  // under nothing, so the whole block goes (and «تراجع» brings it back).
  const shownLines = insight
    ? insight.lines.slice(0, 2).map((line, i) => ({ line, key: lineKey(day, insight.kicker, i) })).filter(({ key }) => !hidden.has(key))
    : [];
  return (
    <Card title="ملخص اليوم" class="day-summary">
      {priorities.length === 0 ? (
        <p class="summary-empty">لم تُحدَّد أولويات بعد</p>
      ) : (
        <>
          <ul class="summary-list">
            {priorities.map((p, i) => (
              <li key={`${i}-${p.title}`}>
                {p.title}
                {STATE_NOTE[p.state] && <span class="summary-note"> · {STATE_NOTE[p.state]}</span>}
              </li>
            ))}
          </ul>
          <p class="summary-open">{openCountText(open)}</p>
        </>
      )}
      {focusText && <p class="summary-line">{focusText}</p>}
      {insight && shownLines.length > 0 && (
        <div class="summary-insight">
          <p class="summary-kicker">{insight.kicker} · تقدير</p>
          {shownLines.map(({ line, key }) => (
            <AiLine key={key} text={line} from={fromText(insight)} onHide={() => hide(key)} />
          ))}
          {insight.question && <p class="summary-line">{insight.question}</p>}
          {/* The cards of the sources are always drawn. How many there are and which days they come from
              (each with its Hijri date) are said once, in «لماذا هذا؟», not again under the line. */}
          <SourceCards cards={insight.cards ?? []} />
        </div>
      )}
      {!insight && numbers !== undefined && numbers.due > 0 && !hidden.has(plainKey) && (
        <div class="summary-insight">
          <AiLine plain text={plainLine(numbers, focus)} from={PLAIN_HOW} onHide={() => hide(plainKey)} />
        </div>
      )}
    </Card>
  );
}
