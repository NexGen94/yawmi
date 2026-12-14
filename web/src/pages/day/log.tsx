/// <reference types="vite/client" />
// «الحماس والامتنان»: the log of the sample's «سجلي» (V2-P5, note 2ب; renamed, «سجلي» reads as an imperative): `/day/log`, lazy. The enthusiasm and the gratitude of the days, from the journal the
// server already serves, with the unsent saves laid over it. A filter in `?show=` (a link, a reload and the
// back button keep it), the line of the last thirty days, and the days newest first.

import { useLocation } from 'preact-iso';
import { useEffect, useMemo, useState } from 'preact/hooks';

import { api } from '../../api/client';
import { unwrap } from '../../api/unwrap';
import { applyPendingJournal, type JournalEntryOut } from '../../data/pending';
import { useQuery } from '../../data/query';
import { fmt } from '../../lib/format';
import { useToday } from '../../lib/use-today';
import { listPending, onOutboxChange, type OutboxEvent } from '../../sync/outbox';
import { Card } from '../../ui/Card';
import { Segmented } from '../../ui/Segmented';
import { StateFrame } from '../../ui/StateFrame';
import { EnthusiasmLine } from './EnthusiasmLine';
import { wordOf } from './enthusiasm';
import { daysPhrase, filterLog, type LogDay, type LogFilter, logDays, logSeries, parseFilter, SERIES_DAYS } from './log-data';
import { addDays } from './part';
import './log.css';

/** How far back the list reads: ninety days in one request (the server allows up to 400). */
export const LOG_DAYS = 90;

const FILTERS: readonly { value: LogFilter; label: string }[] = [
  { value: 'all', label: 'الكل' },
  { value: 'enth', label: 'الحماس' },
  { value: 'grat', label: 'الامتنان' },
];

const EMPTY: Record<LogFilter, string> = {
  all: 'لا شيء مسجّل بعد. يُكتب الحماس والامتنان في يومية الصباح.',
  enth: 'لا حماس مسجّل في هذه المدة.',
  grat: 'لا امتنان مسجّل في هذه المدة.',
};

function usePending(): OutboxEvent[] {
  const [pending, setPending] = useState<OutboxEvent[]>([]);
  useEffect(() => {
    let live = true;
    const read = (): void => {
      void listPending()
        .then((now) => live && setPending(now))
        .catch(() => undefined);
    };
    read();
    const off = onOutboxChange(read);
    return () => {
      live = false;
      off();
    };
  }, []);
  return pending;
}

function DayRow({ row, filter }: { row: LogDay; filter: LogFilter }) {
  const showEnth = filter !== 'grat' && (row.level !== null || row.text !== null);
  const showGrat = filter !== 'enth' && row.gratitude.length > 0;
  return (
    <li class="log-day">
      <h3 class="log-date">{fmt.day(row.day)}</h3>
      {showEnth && (
        <p class="log-line-text">
          <span class="log-key">الحماس: </span>
          {row.level !== null ? `${wordOf(row.level)} (${fmt.num(row.level)} من ${fmt.num(5)})` : <bdi dir="auto">{row.text}</bdi>}
        </p>
      )}
      {showGrat && (
        <div class="log-grat">
          <span class="log-key">الامتنان:</span>
          <ul class="log-grat-list">
            {row.gratitude.map((g) => (
              <li key={g} dir="auto">
                {g}
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

export default function DayLogPage() {
  const location = useLocation();
  const today = useToday();
  const filter = parseFilter(new URLSearchParams(location.query ?? {}).toString());
  const journal = useQuery<JournalEntryOut[]>(`day/log/${today}`, () =>
    api.GET('/v1/journal', { params: { query: { from: addDays(today, -(LOG_DAYS - 1)), to: today } } }).then((r) => unwrap(r).entries),
  );
  const pending = usePending();
  const days = useMemo(() => logDays(applyPendingJournal(journal.data ?? [], pending)), [journal.data, pending]);
  const shown = filterLog(days, filter);
  const series = logSeries(days, today);
  const seriesDays = Array.from({ length: SERIES_DAYS }, (_, i) => addDays(today, i - (SERIES_DAYS - 1)));

  return (
    <div class="log-page">
      <div class="log-head">
        <h1>الحماس والامتنان</h1>
        <Segmented
          label="عرض"
          options={FILTERS}
          value={filter}
          onChange={(next) => location.route(next === 'all' ? '/day/log' : `/day/log?show=${next}`, true)}
        />
      </div>
      <p class="log-sub">الحماس والامتنان من يوميات الصباح والمساء.</p>
      <StateFrame state={journal.state} stale={journal.stale} emptyText={EMPTY.all} empty={days.length === 0} onRetry={journal.reload}>
        {filter !== 'grat' && (
          <Card title="الحماس في آخر ثلاثين يوماً" headingLevel={2} class="log-card">
            <EnthusiasmLine values={series} days={seriesDays} />
            <p class="log-axis" aria-hidden="true">
              <span>{fmt.day(seriesDays[0] ?? today)}</span>
              <span>اليوم</span>
            </p>
          </Card>
        )}
        <section class="log-list" aria-labelledby="log-days">
          <h2 id="log-days" class="log-h">
            الأيام
          </h2>
          {shown.length === 0 ? (
            <p class="log-empty">{EMPTY[filter]}</p>
          ) : (
            <>
              <ol class="log-days">
                {shown.map((row) => (
                  <DayRow key={row.day} row={row} filter={filter} />
                ))}
              </ol>
              <p class="log-count">{`المعروض ${daysPhrase(shown.length)} من آخر ${daysPhrase(LOG_DAYS)}`}</p>
            </>
          )}
        </section>
      </StateFrame>
    </div>
  );
}
