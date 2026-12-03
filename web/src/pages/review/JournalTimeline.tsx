import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

import type { Day } from '../../domain/types';
import { fmt } from '../../lib/format';
import { type JournalEntryOut } from '../../data/pending';
import { type JournalData, useJournalData, useReloadWhenSent } from '../../review/data';
import { type Commitment, monthCommitment } from '../../review/commitment';
import {
  filtersOn,
  groupByWeek,
  type LogFilters,
  type LogRow,
  mergeLog,
  NO_FILTERS,
  todayParts,
  useJournalLog,
  useWeekStart,
} from '../../review/log';
import { type MonthGroup, monthGroups } from '../../review/mood-stats';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Skeleton } from '../../ui/Skeleton';
import { StateFrame } from '../../ui/StateFrame';
import { FEELINGS } from '../day/feelings';
import { LinkButton } from '../home/LinkButton';
import { LogControls } from './LogControls';
import { MonthCard } from './MonthCard';
import { TodaySlot } from './TodaySlot';
import { WritingDays } from './WritingDays';

const PART_LABEL = { morning: 'الصباح', evening: 'المساء' } as const;
const FEELING_LABEL = new Map(FEELINGS.map((f) => [f.code, f.label]));

/** A text field of the answers, or undefined when it is not a non-empty string. */
const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined);

function textList(value: unknown): string[] {
  return Array.isArray(value) ? value.flatMap((item) => text(item) ?? []) : [];
}

function priorityTitles(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => text((item as { title?: unknown } | null)?.title) ?? []);
}

interface Field {
  label: string;
  lines: string[];
}

/** The words of an entry, labelled, in the order the day page asks for them. Empty fields are left out. */
export function entryFields(entry: Pick<JournalEntryOut, 'answers'>): Field[] {
  const a = entry.answers;
  const fields: Field[] = [];
  const add = (label: string, lines: string[]): void => {
    if (lines.length > 0) fields.push({ label, lines });
  };
  add('الأولويات', priorityTitles(a.priorities));
  const minutes = typeof a.planned_minutes === 'number' ? a.planned_minutes : null;
  if (minutes !== null) add('الدقائق المقررة', [fmt.count(minutes, 'minute')]);
  add('الحماس', textList([a.enthusiasm]));
  add('إنجاز اليوم', textList([a.win]));
  add('تعلّمت', textList([a.learned]));
  add('الامتنان', textList(a.gratitude));
  add('اليومية', textList([a.note]));
  return fields;
}

function Entry({ row, mood }: { row: LogRow; mood: LogRow['mood'] }) {
  const fields = entryFields(row);
  return (
    <li class="review-entry">
      {/* focusable by script only: the focus goes to the first entry that «عرض المزيد» adds */}
      <article data-entry={`${row.day}:${row.part}`} tabIndex={-1}>
        <h4 class="review-entry-title">
          <span>{fmt.day(row.day)}</span>
          <span class="review-hijri" dir="auto">
            {fmt.hijri(row.day)}
          </span>
          <Badge>{PART_LABEL[row.part]}</Badge>
          {row.seq !== null && <span class="review-seq">{`القيد ${fmt.num(row.seq)}`}</span>}
          {row.pending && <Badge>بانتظار الإرسال</Badge>}
        </h4>
        {mood !== null && (
          <div class="review-entry-mood">
            <p class="review-mood-score">{`المزاج: ${fmt.num(mood.score)} من ${fmt.num(5)}`}</p>
            {mood.feelings.length > 0 && (
              <ul class="review-feelings" aria-label="المشاعر">
                {mood.feelings.map((code) => (
                  <li key={code}>
                    <Badge>{FEELING_LABEL.get(code) ?? code}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {fields.length === 0 ? (
          <p class="review-none">بلا نص</p>
        ) : (
          <dl class="review-fields">
            {fields.map((f) => (
              <div key={f.label} class="review-field">
                <dt>{f.label}</dt>
                {f.lines.map((line, i) => (
                  <dd key={`${i}-${line}`}>{line}</dd>
                ))}
              </div>
            ))}
          </dl>
        )}
      </article>
    </li>
  );
}

function TimelineSkeleton() {
  return (
    <div class="review-skeleton">
      <Skeleton blockSize="64px" />
      <Skeleton blockSize="120px" />
      <Skeleton blockSize="120px" />
    </div>
  );
}

interface MonthsProps {
  data: JournalData;
  months: MonthGroup[];
  commitments: Map<string, Commitment | null>;
}

/** The card of each month, from the half year the page reads besides the log. Cards that cannot be
 *  read leave one quiet line and a retry: the entries below do not wait for them. */
function Months({ data, months, commitments }: MonthsProps) {
  const { state, stale } = data.query;
  if (state === 'loading') return <Skeleton blockSize="64px" />;
  if (state === 'error' || (state === 'offline' && !stale)) {
    return (
      <div class="state-message">
        <p class="state-text">تعذّر عرض ملخص الأشهر</p>
        <Button onClick={data.query.reload}>إعادة المحاولة</Button>
      </div>
    );
  }
  if (months.length === 0) return null;
  return (
    <ul class="review-months" aria-label="ملخص الأشهر">
      {months.map((group) => (
        <li key={group.month}>
          <MonthCard group={group} commitment={commitments.get(group.month)} />
        </li>
      ))}
    </ul>
  );
}

/** The journal tab: how many days were written this month, today's action, a card for each month,
 *  then the entries of the morning and of the evening read from the server a page at a time (newest
 *  first, in weeks, each with its number), with a search and a filter by mood. */
export function JournalTimeline({ today }: { today: Day }) {
  const data = useJournalData(today);
  const weekStart = useWeekStart();
  const [applied, setApplied] = useState<LogFilters>(NO_FILTERS);
  const [draft, setDraft] = useState('');
  const [emptyError, setEmptyError] = useState(false);
  const log = useJournalLog(applied);
  // what was in the outbox is now on the server: the log reads its pages again, so the entry gets its
  // number and the marker «بانتظار الإرسال» goes with the event
  useReloadWhenSent(data.left, log.query.reload);
  const filtered = filtersOn(applied);

  const months = useMemo(() => monthGroups(data.journal, data.mood), [data.journal, data.mood]);
  const commitments = useMemo(
    () => new Map(months.map((g) => [g.month, monthCommitment({ habits: data.habits, logs: data.logs, month: g.month, today, weekStart })])),
    [months, data.habits, data.logs, today, weekStart],
  );
  const moods = useMemo(() => new Map(data.mood.map((m) => [m.day, m])), [data.mood]);
  const rows = useMemo(() => mergeLog(log.items, data.pending, filtered, moods), [log.items, data.pending, filtered, moods]);
  const weeks = useMemo(() => groupByWeek(rows, weekStart), [rows, weekStart]);
  const done = todayParts(today, rows, data.journal);
  const list = useRef<HTMLOListElement>(null);
  const ready = log.query.state === 'ready' || (log.query.state === 'offline' && log.query.stale);
  const firstUse = ready && rows.length === 0 && !filtered;

  const search = (): void => {
    const q = draft.trim();
    if (q === '') {
      setEmptyError(true);
      return;
    }
    setEmptyError(false);
    setApplied({ ...applied, q });
  };
  const clear = (): void => {
    setApplied(NO_FILTERS);
    setDraft('');
    setEmptyError(false);
  };

  // «عرض المزيد»: the entries on screen when it was pressed, so the focus can go to the first one it adds
  const before = useRef<Set<string> | null>(null);
  const more = (): void => {
    if (log.next === null || log.loadingMore) return;
    before.current = new Set(rows.map((r) => `${r.day}:${r.part}`));
    log.loadMore();
  };
  const wasLoading = useRef(false);
  useEffect(() => {
    // act when the page that «عرض المزيد» asked for has arrived: loading, then not
    const arrived = wasLoading.current && !log.loadingMore;
    wasLoading.current = log.loadingMore;
    const had = before.current;
    if (!arrived || had === null) return;
    before.current = null;
    if (log.moreFailed) return; // the button is still there with the focus on it
    // someone who moved on while the page loaded keeps the focus where it is
    const at = document.activeElement;
    if (at !== null && at !== document.body && at.closest('.review-more') === null) return;
    const added = rows.find((r) => !had.has(`${r.day}:${r.part}`));
    const target =
      added === undefined
        ? log.next === null
          ? list.current // the button went with the last page and added nothing new
          : null
        : list.current?.querySelector<HTMLElement>(`[data-entry="${added.day}:${added.part}"]`);
    target?.focus();
  }, [log.loadingMore, log.moreFailed, log.next, rows]);

  // the mood of a day sits with the newest entry of that day that is shown
  const shownMood = new Set<string>();
  return (
    <div class="review-timeline">
      {ready && !filtered && !firstUse && <TodaySlot today={today} done={done} />}
      <WritingDays today={today} />
      <Months data={data} months={months} commitments={commitments} />
      <h2 class="review-section-title">الإدخالات</h2>
      <LogControls
        draft={draft}
        onDraft={(value) => {
          setDraft(value);
          if (emptyError) setEmptyError(false);
        }}
        emptyError={emptyError}
        onSearch={search}
        moods={applied.moods}
        onMoods={(next) => setApplied({ ...applied, moods: next })}
        active={filtered || draft !== ''}
        onClear={clear}
      />
      <StateFrame
        state={log.query.state}
        stale={log.query.stale}
        empty={rows.length === 0}
        emptyText={filtered ? 'لا نتائج مطابقة للتصفية' : 'لا إدخالات بعد'}
        emptyAction={filtered ? undefined : <LinkButton href="/day/morning">بدء يومية الصباح</LinkButton>}
        onRetry={log.query.reload}
        skeleton={<TimelineSkeleton />}
      >
        <ol ref={list} class="review-entries review-weeks" aria-label="إدخالات اليوميات" tabIndex={-1}>
          {weeks.map((group) => (
            <li key={group.start} class="review-week">
              <h3 class="review-week-title">
                <span>{`أسبوع ${fmt.dayShort(group.start)} – ${fmt.dayShort(group.end)}`}</span>
                <span class="review-hijri" dir="auto">{`${fmt.hijri(group.start)} – ${fmt.hijri(group.end)}`}</span>
              </h3>
              <ol class="review-entries">
                {group.rows.map((row) => {
                  const first = !shownMood.has(row.day);
                  shownMood.add(row.day);
                  return <Entry key={`${row.day}:${row.part}`} row={row} mood={first ? row.mood : null} />;
                })}
              </ol>
            </li>
          ))}
        </ol>
        {log.moreFailed && (
          <p class="state-text" role="alert">
            تعذّر تحميل المزيد
          </p>
        )}
        {log.next !== null && (
          <div class="review-more">
            {/* not `disabled` while the next page loads: a disabled button drops the focus */}
            <Button onClick={more} aria-disabled={log.loadingMore ? 'true' : undefined} aria-busy={log.loadingMore ? 'true' : undefined}>
              عرض المزيد
            </Button>
          </div>
        )}
      </StateFrame>
    </div>
  );
}
