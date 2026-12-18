import { useEffect, useId, useRef, useState } from 'preact/hooks';

import { acceptInsight } from '../../ai/guard';
import { type AiResult, unwrapAi, useAi } from '../../ai/useAi';
import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { scopeTicket, ticketHolds } from '../../data/cache';
import { logMood, saveJournal } from '../../data/events';
import type { JournalEntryOut, MoodLogOut } from '../../data/pending';
import { isOutcomeRef } from '../../goals/target';
import type { OutboxEvent, QuarantinedEvent } from '../../sync/outbox';
import type { Day } from '../../domain/types';
import { fmt } from '../../lib/format';
import { userToday } from '../../lib/today';
import { useTasks } from '../../tasks/useTasks';
import { Button } from '../../ui/Button';
import { CheckRow } from '../../ui/CheckRow';
import { Field } from '../../ui/Field';
import { Disclosure } from '../../ui/Disclosure';
import { Icon } from '../../ui/Icon';
import { moon } from '../../ui/page-icons';
import { Switch } from '../../ui/Switch';
import { ActivityChips } from './ActivityChips';
import { ClosureAi, type Summary } from './ClosureAi';
import { ClosureCard } from './ClosureCard';
import { clearSaved, markSaved, readDraft, writeDraft } from './draft';
import { FeelingChips } from './FeelingChips';
import { gratitudeLines } from './GratitudeFields';
import { LIMITS } from './limits';
import { MoodScale, moodWord } from './MoodScale';
import { moveTasks, openTasksOf, splitByPriorities, takeBackWith } from './move-tasks';
import { useRitualPicked } from './ritual';
import { OnThisDay } from './OnThisDay';
import { OpenTasks } from './OpenTasks';
import { addDays } from './part';
import { type SaveRecord, saveOutcome } from './SaveStatus';
import type { DayHabit } from './useDayData';

type EveningAnswers = components['schemas']['EveningAnswers'];
type PriorityState = 'done' | 'open' | 'moved';

interface EveningPriority {
  title: string;
  state: PriorityState;
}

interface EveningState {
  oneMinute: boolean;
  score: number | null;
  feelings: string[];
  /** null until the person changes it: then the activities are the habits done today. */
  activities: string[] | null;
  priorities: EveningPriority[];
  calm: number | null;
  distraction: number | null;
  presence: number | null;
  win: string;
  winOutcome: string;
  learned: string;
  gratitude: string[];
  note: string;
  /** The open tasks chosen to move to the next day when the day is closed (V2-P5). */
  movedTasks?: string[];
}

/** The outcomes the day's win can name: those of the plan, each with its title; before the plan is read
 *  (or when the saved answer names one it does not hold) the bare code of the saved answer. */
function outcomeChoices(
  outcomes: readonly { code: string; title: string }[] | undefined,
  saved: string,
): { code: string; title: string | undefined }[] {
  const choices: { code: string; title: string | undefined }[] = (outcomes ?? []).map((o) => ({ code: o.code, title: o.title }));
  if (saved !== '' && !choices.some((c) => c.code === saved)) choices.push({ code: saved, title: undefined });
  return choices;
}
const STATES: readonly string[] = ['done', 'open', 'moved'];

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
/** The saved outcome of the day's win when the server still accepts it: only a `G-` code (a code of the
 *  old kind, `O3`, is refused on save, so offering it would make the whole closing fail). */
const outcomeOf = (v: unknown): string => (typeof v === 'string' && isOutcomeRef(v) ? v : '');
const score = (v: unknown): number | null => (typeof v === 'number' ? v : null);

function prioritiesOf(answers: JournalEntryOut['answers'] | undefined): EveningPriority[] {
  const list = Array.isArray(answers?.priorities) ? (answers.priorities as Record<string, unknown>[]) : [];
  return list.flatMap((p) => {
    const title = str(p.title);
    const state = STATES.includes(str(p.state)) ? (p.state as PriorityState) : 'open';
    return title === '' ? [] : [{ title, state }];
  });
}

/** The morning's priorities, each with the state it had in the evening so far (a draft first, then
 *  the saved evening); a priority nobody touched is open. Without a morning the saved evening's own
 *  list stands. */
function mergePriorities(
  morning: JournalEntryOut | undefined,
  evening: JournalEntryOut | undefined,
  draft: EveningPriority[] | undefined,
): EveningPriority[] {
  const earlier = new Map<string, PriorityState>();
  for (const p of prioritiesOf(evening?.answers)) earlier.set(p.title, p.state);
  for (const p of draft ?? []) earlier.set(p.title, p.state);
  const base = morning ? prioritiesOf(morning.answers) : prioritiesOf(evening?.answers);
  return base.map((p) => ({ title: p.title, state: earlier.get(p.title) ?? 'open' }));
}

const sorted = (a: readonly string[]): string[] => [...a].sort((x, y) => x.localeCompare(y));
const signature = (score: number | null, feelings: readonly string[], activities: readonly string[]): string =>
  JSON.stringify([score, sorted(feelings), sorted(activities)]);

function fromEntry(
  entry: JournalEntryOut | undefined,
  morning: JournalEntryOut | undefined,
  mood: MoodLogOut | undefined,
  draft: EveningState | undefined,
): EveningState {
  const a = entry?.answers;
  const gratitude = Array.isArray(a?.gratitude) ? a.gratitude.map(str) : [];
  return {
    oneMinute: a?.one_minute === true,
    score: mood?.score ?? null,
    feelings: mood?.feelings ?? [],
    activities: mood ? mood.activities : null,
    priorities: mergePriorities(morning, entry, draft?.priorities),
    calm: score(a?.calm),
    distraction: score(a?.distraction),
    presence: score(a?.presence),
    win: str(a?.win),
    winOutcome: outcomeOf(a?.win_outcome),
    learned: str(a?.learned),
    gratitude: gratitudeLines(gratitude),
    note: str(a?.note),
  };
}

function isState(value: unknown): value is EveningState {
  const s = value as Partial<EveningState> | undefined;
  return Array.isArray(s?.priorities) && Array.isArray(s.feelings) && Array.isArray(s.gratitude) && typeof s.note === 'string';
}

/** Where the day's closing stands, for the line above the form. */
export interface Closure {
  /** The evening journal exists (saved or queued). */
  closed: boolean;
  /** It is queued and has not reached the server. */
  waiting: boolean;
  /** There is no connection, so «waiting» means until it returns. */
  offline: boolean;
}

export interface EveningFormProps {
  day: Day;
  /** The outcomes of the plan, once read: each code is shown with its title. */
  outcomes?: readonly { code: string; title: string }[];
  morning: JournalEntryOut | undefined;
  /** The saved (or queued) evening of this day, if any. */
  evening: JournalEntryOut | undefined;
  /** The journal of the last 30 days, for «في مثل هذا اليوم». */
  entries: readonly JournalEntryOut[];
  mood: MoodLogOut | undefined;
  habits: readonly DayHabit[];
  /** The list of habits is known (from the server or a saved copy). */
  habitsKnown: boolean;
  doneCodes: readonly string[];
  closure: Closure;
  /** `ai_lines` (2 until the settings are read). */
  aiLines?: 1 | 2;
  /** `ai_checkin`: with `morning` the AI summary belongs to the morning, and closing asks for none. */
  aiCheckin?: 'morning' | 'evening';
  /** The queue as the page reads it: the summary is asked for once the closing has left it. */
  pending?: readonly OutboxEvent[];
  quarantine?: readonly QuarantinedEvent[];
  onSaved(record: SaveRecord): Promise<void>;
  /** The page can close this form too (the notice about yesterday's text does). */
  saveRef?: { current: (() => Promise<void>) | null };
}

/** The evening in two columns (V3-05, plan 3.2): «كيف كان اليوم؟» (five faces, the feelings, the folded
 *  activities) and «الإنجاز» on one side; «إغلاق المهام والأولويات», «في مثل هذا اليوم», the folded journal and
 *  «دقيقة واحدة» on the other; a sticky bar closes the day. The sliders and gratitude of a saved evening are
 *  kept and sent again, never shown. Closing queues one `journal_saved` (and the mood too if it was chosen
 *  and not logged yet). */
export function EveningForm(props: EveningFormProps) {
  const { day, morning, evening, entries, mood, habits, habitsKnown, doneCodes, closure, onSaved, saveRef } = props;
  const aiLines = props.aiLines ?? 2;
  const aiCheckin = props.aiCheckin ?? 'evening';
  const draft = readDraft<EveningState>(day, 'evening');
  const [state, setState] = useState<EveningState>(() => {
    const restored = isState(draft) ? draft : undefined;
    const base = fromEntry(evening, morning, mood, restored);
    return restored
      ? { ...restored, winOutcome: outcomeOf(restored.winOutcome), priorities: base.priorities, gratitude: gratitudeLines(restored.gratitude) }
      : base;
  });
  const [logged, setLogged] = useState<string | null>(() => (mood ? signature(mood.score, mood.feelings, mood.activities) : null));
  const [busy, setBusy] = useState(false);
  const touched = useRef(isState(draft));
  const saving = useRef(false);
  const latest = useRef(state);
  latest.current = state;
  const outcomeId = useId();
  const ai = useAi();
  const [summary, setSummary] = useState<Summary>({ kind: 'none' });
  const linesNow = useRef(aiLines);
  linesNow.current = aiLines;
  const turn = useRef(0);
  /** The ids of the closing while its events wait in the queue (the window of «تراجع», then the send). */
  const [waitingIds, setWaitingIds] = useState<string[] | null>(null);
  /** A closed day shows what was written as a summary; «تعديل الإغلاق» opens the form again. */
  const [reopened, setReopened] = useState(false);
  /** This visit closed the day: the save line under the form says it waits, with «تراجع», so the
   *  line at the head of the card does not say it a second time (R-handover C-4). */
  const [closedHere, setClosedHere] = useState(false);
  const closedHeading = useRef<HTMLHeadingElement>(null);
  const focusClosed = useRef(false);
  const folded = (closure.closed || closure.waiting) && !reopened;

  /** The AI summary of the day just closed. It is asked for only after the server has accepted the
   *  closing (so it is built from what was written) and never if the closing was taken back. A failure
   *  of any kind leaves the day closed and says «تعذّر التحليل اليوم» (the guard refusing a reply counts). */
  const askSummary = async (prompt: boolean): Promise<void> => {
    const mine = ++turn.current;
    setSummary({ kind: 'loading' });
    const result: AiResult<components['schemas']['InsightOut']> = await ai.run(
      () => api.POST('/v1/day/close', { body: { day, regenerate: false } }).then(unwrapAi),
      { prompt },
    );
    if (mine !== turn.current) return;
    if (result.kind === 'ok') {
      const accepted = acceptInsight(result.value, linesNow.current);
      setSummary(accepted === null ? { kind: 'error' } : { kind: 'ok', insight: accepted });
    } else if (result.kind === 'consent_required') setSummary({ kind: 'consent' });
    else if (result.kind === 'offline') setSummary({ kind: 'offline' });
    // `limited` included: the server's fixed quota text says the closing summary stays available,
    // which would be false in this very slot, so it shows the usual «unavailable» text (SEC-6)
    else setSummary({ kind: 'error' });
  };

  // The closing waits in the queue for its window and then goes out. When the server has accepted
  // every event of it, the summary is asked for; a refusal ends the wait; an undo clears it first.
  useEffect(() => {
    if (waitingIds === null) return;
    if (props.pending === undefined) {
      setWaitingIds(null);
      void askSummary(false);
      return;
    }
    const outcome = saveOutcome(
      waitingIds,
      new Set(props.pending.map((e) => e.id)),
      new Set((props.quarantine ?? []).map((e) => e.id)),
    );
    if (outcome === 'accepted') {
      setWaitingIds(null);
      void askSummary(false);
    } else if (outcome === 'refused') {
      setWaitingIds(null);
      setSummary({ kind: 'none' });
    }
    // askSummary only reads refs and the day
      }, [waitingIds, props.pending, props.quarantine]);

  useEffect(() => {
    if (touched.current) writeDraft(day, 'evening', state);
  }, [day, state]);

  const update = (patch: Partial<EveningState>): void => {
    touched.current = true;
    // Words changed after a save: they are not what the queue holds.
    clearSaved(day, 'evening');
    setState((s) => ({ ...s, ...patch }));
  };
  const setPriority = (i: number, next: PriorityState): void =>
    update({ priorities: state.priorities.map((p, j) => (j === i ? { ...p, state: next } : p)) });

  const tasks = useTasks();
  const allOpen = openTasksOf(tasks.items, day);
  // A task the morning took as a priority shows once, as that priority: moving the priority moves it.
  const picked = useRitualPicked(day);
  const { byPriority, rest: openTasks } = splitByPriorities(allOpen, state.priorities.map((p) => p.title), picked);
  const movedTasks = state.movedTasks ?? [];
  const toMove = [
    ...movedTasks.filter((id) => openTasks.some((t) => t.id === id)),
    ...state.priorities.flatMap((p, i) => (p.state === 'moved' && byPriority[i] ? [byPriority[i].id] : [])),
  ];
  const nextDay = addDays(day, 1);
  const toggleTask = (id: string): void =>
    update({ movedTasks: movedTasks.includes(id) ? movedTasks.filter((t) => t !== id) : [...movedTasks, id] });

  const activities = (state.activities ?? [...doneCodes]).slice(0, LIMITS.activities);
  const moodSignature = state.score === null ? null : signature(state.score, state.feelings, activities);
  const moodDirty = moodSignature !== null && moodSignature !== logged;

  /** Queues the mood when there is a new one; returns its event id. */
  const queueMood = async (): Promise<string | null> => {
    if (state.score === null || !moodDirty) return null;
    const id = await logMood({ day, score: state.score, feelings: state.feelings, activities });
    setLogged(moodSignature);
    return id;
  };

  /** Runs one save at a time: a second click while the first is on its way does nothing. */
  const once = async (work: () => Promise<void>): Promise<void> => {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      await work();
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const saveMood = (): Promise<void> =>
    once(async () => {
      const before = logged;
      const id = await queueMood();
      if (id === null) return;
      await onSaved({
        ids: [id],
        day,
        part: 'evening',
        onUndone: () => setLogged(before),
        onRefused: () => setLogged(before),
      });
    });

  const close = (): Promise<void> =>
    once(async () => {
      // The person this closing is for, decided once: a change of person in this tab (no `held`)
      // between the mood and the journal must not queue the journal for B (SEC-7).
      const ticket = scopeTicket();
      const before = logged;
      const one = state.oneMinute;
      const answers: EveningAnswers = {
        one_minute: one,
        priorities: state.priorities,
        // V3-05: the sliders and the gratitude lines are no longer on the page, and «دقيقة واحدة» only hides
        // «تعلّمت»: what a saved evening holds of them goes out unchanged, since a closing replaces the answers.
        calm: state.calm,
        distraction: state.distraction,
        presence: state.presence,
        win: state.win.trim() || null,
        win_outcome: (state.winOutcome || null) as EveningAnswers['win_outcome'],
        learned: state.learned.trim() || null,
        gratitude: state.gratitude.map((g) => g.trim()).filter((g) => g !== ''),
        note: state.note.trim() || null,
      };
      const ids: string[] = [];
      const moodId = await queueMood();
      if (moodId !== null) ids.push(moodId);
      if (!ticketHolds(ticket)) return;
      const journalId = await saveJournal('evening', answers, day);
      ids.push(journalId);
      if (!ticketHolds(ticket)) return;
      // The chosen open tasks move with the closing: their events go in `ids`, so «تراجع» takes them back.
      const taskEvents = await moveTasks(allOpen, toMove, nextDay, tasks.save, () => ticketHolds(ticket));
      ids.push(...taskEvents);
      if (!ticketHolds(ticket)) return;
      // The draft stays until the server has accepted the events (reconcileDrafts).
      writeDraft(day, 'evening', latest.current);
      markSaved(day, 'evening', [journalId]);
      touched.current = false;
      // Before the save line is drawn: the page re-reads the queue in onSaved, and the head of the
      // card must not show its own «قيد الإرسال» for a moment beside it.
      setClosedHere(true);
      // «إغلاق اليوم» goes with the form as it folds (when the page learns of the queued closing, in
      // onSaved): the focus moves to what was recorded, not to the body (the cause of C-3, here
      // too). A closing made from «تعديل الإغلاق» folds back into the summary too (GPT review r1).
      focusClosed.current = true;
      setReopened(false);
      await onSaved({
        ids,
        day,
        part: 'evening',
        onUndone: () => {
          setLogged(before);
          clearSaved(day, 'evening');
          touched.current = true;
          writeDraft(day, 'evening', latest.current);
          // Taken back: nothing was sent, so no summary is asked for, and the form is open again.
          setReopened(true);
          setClosedHere(false);
          setWaitingIds(null);
          setSummary({ kind: 'none' });
        },
        // The moves go back through the tasks, so no list of them takes them for sent (S1).
        takeBack: (all) => takeBackWith(all, taskEvents, tasks.takeBack),
        waitingLabel: (dayLabel) => (dayLabel === null ? 'أُغلق اليوم' : `أُغلق يوم ${dayLabel}`),
        onRefused: (refused) => {
          if (moodId !== null && refused.has(moodId)) setLogged(before);
        },
      });
      // The day is closed and saved whatever the AI does. Its summary waits until the events are accepted.
      if (aiCheckin === 'evening') {
        setSummary({ kind: 'waiting' });
        setWaitingIds(ids);
      }
    });

  useEffect(() => {
    if (folded && focusClosed.current) {
      focusClosed.current = false;
      closedHeading.current?.focus();
    }
  }, [folded]);

  const closeNow = useRef(close);
  closeNow.current = close;
  useEffect(() => {
    if (!saveRef) return;
    saveRef.current = () => closeNow.current();
    return () => {
      saveRef.current = null;
    };
  }, [saveRef]);

  const doneOfDay = activities.length;
  const journalOpen = state.note.trim() !== '';

  return (
    <div class="day-form day-form-evening">
      {closure.waiting ? (
        closedHere ? null : (
        <p class="closure-pending" role="status">
          {closure.offline ? 'أُغلق اليوم · يُرسل عند عودة الاتصال' : 'أُغلق اليوم · قيد الإرسال'}
        </p>
        )
      ) : (
        <ClosureCard day={day} closed={closure.closed} />
      )}

      {aiCheckin === 'evening' && closure.closed && (
        <ClosureAi
          day={day}
          summary={summary}
          maxLines={aiLines}
          stored={summary.kind === 'none' && !closure.waiting}
          onAsk={() => void askSummary(true)}
        />
      )}

      {folded ? (
        <section class="card day-panel day-closed" aria-labelledby="e-closed">
          <h2 id="e-closed" class="card-title" ref={closedHeading} tabIndex={-1}>
            ما سُجّل اليوم
          </h2>
          <dl class="day-closed-list">
            {state.score !== null && (
              <div>
                <dt>المزاج</dt>
                <dd>{`${moodWord(state.score)}، ${fmt.num(state.score)} من ${fmt.num(5)}`}</dd>
              </div>
            )}
            {state.win.trim() !== '' && (
              <div>
                <dt>إنجاز اليوم</dt>
                <dd>{state.win}</dd>
              </div>
            )}
            {state.learned.trim() !== '' && (
              <div>
                <dt>تعلّمت</dt>
                <dd>{state.learned}</dd>
              </div>
            )}
            {state.gratitude.some((g) => g.trim() !== '') && (
              <div>
                <dt>الامتنان</dt>
                <dd>{state.gratitude.filter((g) => g.trim() !== '').join('، ')}</dd>
              </div>
            )}
            {state.note.trim() !== '' && (
              <div>
                <dt>اليومية</dt>
                <dd>{state.note}</dd>
              </div>
            )}
          </dl>
          <div class="day-actions">
            <Button onClick={() => setReopened(true)}>تعديل الإغلاق</Button>
          </div>
        </section>
      ) : (
        <>
          <div class="day-cols">
            <div class="day-col">
              <section class="card day-panel" aria-labelledby="e-mood">
                <h2 id="e-mood" class="card-title">
                  كيف كان اليوم؟
                </h2>
                <MoodScale value={state.score} onChange={(s) => update({ score: s })} />
                <div class="day-group">
                  <p class="day-sub">{`المشاعر · اختيارية حتى ${fmt.num(LIMITS.feelings)}`}</p>
                  <FeelingChips selected={state.feelings} onChange={(feelings) => update({ feelings })} />
                </div>
                <Disclosure summary={`الأنشطة · ${fmt.num(doneOfDay)} من عادات اليوم المنجزة`}>
                  <ActivityChips
                    habits={habits}
                    selected={activities}
                    unavailable={!habitsKnown}
                    onChange={(next) => update({ activities: next })}
                  />
                </Disclosure>
                <div class="day-actions">
                  {/* aria-disabled, not disabled: once the mood is logged the button stays focusable, so the
                      focus is not dropped to the body (R-handover C-3, C-4). A press then does nothing. */}
                  <Button aria-disabled={!moodDirty || busy ? 'true' : undefined} onClick={() => void saveMood()}>
                    تسجيل المزاج
                  </Button>
                  {!moodDirty && state.score !== null && <span class="day-note">سُجّل المزاج</span>}
                </div>
              </section>

              <section class="card day-panel" aria-labelledby="e-win">
                <h2 id="e-win" class="card-title">
                  الإنجاز
                </h2>
                <div class="day-win-row">
                  <Field label="إنجاز اليوم" value={state.win} maxLength={LIMITS.win} onInput={(win) => update({ win })} />
                  <div class="field">
                    <label class="field-label" for={outcomeId}>
                      الهدف الكبير
                    </label>
                    <select
                      id={outcomeId}
                      class="field-input day-select"
                      value={state.winOutcome}
                      onChange={(event) => update({ winOutcome: event.currentTarget.value })}
                    >
                      <option value="">بلا هدف</option>
                      {outcomeChoices(props.outcomes, state.winOutcome).map(({ code, title }) => (
                        <option key={code} value={code}>
                          {title === undefined ? code : title}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                {!state.oneMinute && (
                  <Field
                    label="تعلّمت"
                    value={state.learned}
                    maxLength={LIMITS.learned}
                    onInput={(learned) => update({ learned })}
                    multiline
                  />
                )}
              </section>
            </div>

            <div class="day-col">
              <section class="card day-panel" aria-labelledby="e-close">
                <h2 id="e-close" class="card-title">
                  إغلاق المهام والأولويات
                </h2>
                <section class="day-section" aria-labelledby="e-priorities">
                  <h3 id="e-priorities" class="day-h">
                    أولويات الصباح
                  </h3>
                  {state.priorities.length === 0 ? (
                    <div class="state-message">
                      <p class="state-text">لا أولويات من الصباح.</p>
                      <a class="btn btn-quiet" href="/day/morning">
                        كتابة أولويات الصباح
                      </a>
                    </div>
                  ) : (
                    <ul class="day-priorities">
                      {state.priorities.map((p, i) => (
                        <li key={p.title} class="day-priority">
                          <CheckRow
                            shape="square"
                            label={p.title}
                            note={p.state === 'moved' ? 'نُقلت إلى الغد' : undefined}
                            checked={p.state === 'done'}
                            onToggle={(checked) => setPriority(i, checked ? 'done' : 'open')}
                          />
                          <Button
                            aria-pressed={p.state === 'moved' ? 'true' : 'false'}
                            onClick={() => setPriority(i, p.state === 'moved' ? 'open' : 'moved')}
                          >
                            نقل للغد
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
                <OpenTasks
                  tasks={openTasks}
                  moved={movedTasks}
                  day={day}
                  target={nextDay === userToday() ? 'today' : 'tomorrow'}
                  onToggle={toggleTask}
                />
              </section>

              {/* the wrapper goes with «في مثل هذا اليوم» when there is nothing earlier to show (.day-panel:empty) */}
              <div class="card day-panel">
                <OnThisDay day={day} entries={entries} />
              </div>

              {/* not a region: «اليومية» names the field inside it, and one name for two things confuses a reader */}
              <div class="card day-panel day-journal">
                <h2 class="card-title">
                  اليومية
                </h2>
                <Disclosure summary="كتابة حرة (اختياري)" defaultOpen={journalOpen}>
                  <Field
                    label="اليومية"
                    hint="نص حر. يبقى مسودة على هذا الجهاز حتى يقبله الخادم"
                    multiline
                    value={state.note}
                    maxLength={LIMITS.note}
                    onInput={(note) => update({ note })}
                  />
                </Disclosure>
              </div>

              <div class="card day-panel">
                <Switch
                  checked={state.oneMinute}
                  onChange={(oneMinute) => update({ oneMinute })}
                  label="دقيقة واحدة"
                  hint="يُخفي حقل «تعلّمت»، ولا يمحو ما حُفظ فيه"
                />
              </div>
            </div>
          </div>

          <section class="save-dock" aria-labelledby="e-dock">
            <h2 id="e-dock" class="visually-hidden">
              إغلاق اليوم
            </h2>
            <p class="save-dock-summary">
              <span class="save-dock-state">{closure.closed ? 'أُغلق اليوم، والتعديل مفتوح' : 'لم يُغلق اليوم بعد'}</span>
              <span>يحفظ المزاج والمشاعر أيضاً</span>
            </p>
            <div class="save-dock-actions">
              <Button variant="primary" aria-disabled={busy ? 'true' : undefined} onClick={() => void close()}>
                <Icon icon={moon} size={16} />
                إغلاق اليوم
              </Button>
            </div>
          </section>
        </>
      )}
      {ai.dialog}
    </div>
  );
}
