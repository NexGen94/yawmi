import { useLocation } from 'preact-iso';
import { useEffect, useRef, useState } from 'preact/hooks';

import { ConsentNotice } from '../../ai/ConsentDialog';
import { DeeperBlock } from '../../ai/DeeperBlock';
import { acceptInsight, type GroundedInsight, UNAVAILABLE_TEXT } from '../../ai/guard';
import { InsightCard } from '../../ai/InsightCard';
import { unwrapAi, useAi } from '../../ai/useAi';
import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { scopeTicket, ticketHolds } from '../../data/cache';
import { saveJournal } from '../../data/events';
import type { JournalEntryOut } from '../../data/pending';
import type { Day } from '../../domain/types';
import { clampCustom } from '../../focus/calc';
import { fmt } from '../../lib/format';
import { OFFLINE_NOTE } from '../../lib/notes';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Chips } from '../../ui/Chips';
import { Disclosure } from '../../ui/Disclosure';
import { Field } from '../../ui/Field';
import { Icon } from '../../ui/Icon';
import { timer } from '../../ui/icons';
import { clearSaved, readDraft, readSaved, markSaved, writeDraft } from './draft';
import { EnthusiasmScale } from './EnthusiasmScale';
import { focusHref, startPlannedFocus } from './focus-link';
import { type Level, levelOf, wordOf } from './enthusiasm';
import { GratitudeFields, gratitudeLines } from './GratitudeFields';
import { LIMITS } from './limits';
import { PlanStep } from './PlanStep';
import { priorityTitle, type PlanItem } from './ritual';
import type { SaveRecord } from './SaveStatus';
import { cardLabel, sourceLabel } from './sourceLabel';
import type { DayHabit, TodayOut } from './useDayData';

type MorningAnswers = components['schemas']['MorningAnswers'];

/** The planned focus minutes of the morning (feature of the morning card). */
export const PLANNED_MINUTES = [30, 60, 90, 120, 175] as const;
const CUSTOM = 'custom';

/** At most three priorities: the design gives three fields and no way to add a fourth. */
const SLOTS = LIMITS.priorities;

/** `suggested`: the insight proposes it and nothing is decided. `accepted`: kept as proposed, with
 *  its source. `own`: the person's words (a replaced suggestion is `own` and empty). */
type SlotMode = 'own' | 'suggested' | 'accepted';

interface Slot {
  title: string;
  source_id: string | null;
  goal_ref: string | null;
  mode: SlotMode;
}

interface MorningState {
  slots: Slot[];
  planned: number | null;
  /** The point chosen on the scale of five (V2-P5); saved as its word. */
  level: Level | null;
  /** A free line of enthusiasm saved before the scale; kept as it is until a point replaces it. */
  enthusiasm: string;
  /** One to three lines. */
  gratitude: string[];
  note: string;
}

const emptySlot = (): Slot => ({ title: '', source_id: null, goal_ref: null, mode: 'own' });

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

function fromEntry(answers: JournalEntryOut['answers']): MorningState {
  const saved = Array.isArray(answers.priorities) ? (answers.priorities as Record<string, unknown>[]) : [];
  const slots = Array.from({ length: SLOTS }, (_, i): Slot => {
    const p = saved[i];
    if (!p) return emptySlot();
    const source = typeof p.source_id === 'string' ? p.source_id : null;
    return {
      title: str(p.title),
      source_id: source,
      goal_ref: typeof p.goal_ref === 'string' ? p.goal_ref : null,
      mode: source === null ? 'own' : 'accepted',
    };
  });
  const level = levelOf(answers.enthusiasm);
  return {
    slots,
    planned: typeof answers.planned_minutes === 'number' ? answers.planned_minutes : null,
    level,
    enthusiasm: level === null ? str(answers.enthusiasm) : '',
    gratitude: gratitudeLines(Array.isArray(answers.gratitude) ? answers.gratitude : []),
    note: str(answers.note),
  };
}

function fromInsight(insight: GroundedInsight | null | undefined): MorningState {
  const proposed = insight?.priorities ?? [];
  return {
    slots: Array.from({ length: SLOTS }, (_, i): Slot => {
      const p = proposed[i];
      return p ? { title: p.title, source_id: p.source_id, goal_ref: null, mode: 'suggested' } : emptySlot();
    }),
    planned: null,
    level: null,
    enthusiasm: '',
    // a new morning shows its three gratitude lines at once (V3-05, plan 3.2)
    gratitude: ['', '', ''],
    note: '',
  };
}

function isState(value: unknown): value is MorningState {
  const s = value as Partial<MorningState> | undefined;
  return Array.isArray(s?.slots) && s.slots.length === SLOTS && Array.isArray(s.gratitude) && typeof s.note === 'string';
}

/** A draft as this version holds it: a draft of before has three gratitude fields and no level. */
function fromDraft(draft: MorningState): MorningState {
  return {
    ...draft,
    level: levelOf(typeof draft.level === 'number' ? wordOf(draft.level) : null),
    enthusiasm: typeof draft.enthusiasm === 'string' ? draft.enthusiasm : '',
    gratitude: gratitudeLines(draft.gratitude),
  };
}

export interface MorningFormProps {
  day: Day;
  /** The saved (or queued) morning of this day, if any. */
  entry: JournalEntryOut | undefined;
  insight: TodayOut['insight'];
  /** `ai_lines` (2 until the settings are read). */
  aiLines?: 1 | 2;
  /** `ai_checkin`: with `morning` the card of the day summary is on this page. */
  aiCheckin?: 'morning' | 'evening';
  /** Today's habits, to name a suggestion that comes from one. */
  habits: readonly DayHabit[];
  onSaved(record: SaveRecord): Promise<void>;
  /** The page can save this form too (the notice about yesterday's text does). */
  saveRef?: { current: (() => Promise<void>) | null };
  /** No connection: «اقتراح أولويات» waits for it (plan 3.2, the offline state). */
  offline?: boolean;
  /** No journal at all yet: a quiet note says the priorities alone start the day (plan 3.2, first run). */
  firstRun?: boolean;
}

/** The morning, one page (V2-P5, 2أ): the planning step, the priorities (proposed ones to accept or
 *  replace), planned minutes, enthusiasm on five points, one to three gratitude lines and the free text,
 *  folded. Saving queues one `journal_saved`. */
export function MorningForm({ day, entry, insight, habits, onSaved, saveRef, offline = false, firstRun = false, ...rest }: MorningFormProps) {
  const aiLines = rest.aiLines ?? 2;
  const aiCheckin = rest.aiCheckin ?? 'evening';
  // A stored insight may be older than task 18 (no cards): its words still show, so it is looked at
  // without asking for its cards. One that breaks a limit is not shown.
  const stored = insight ? acceptInsight(insight, aiLines, { cardsOptional: true }) : null;
  const draft = readDraft<MorningState>(day, 'morning');
  const [state, setState] = useState<MorningState>(() => {
    if (isState(draft)) return fromDraft(draft);
    return entry ? fromEntry(entry.answers) : fromInsight(stored);
  });
  const [busy, setBusy] = useState(false);
  const { route } = useLocation();
  // a start under way: a second press of «بدء تركيز» starts nothing more
  const starting = useRef(false);
  // The free text is folded unless it already holds words (V2-P5, 2أ); the person's toggle then stands.
  const [noteOpen] = useState(() => state.note.trim() !== '');
  const ai = useAi();
  const [ask, setAsk] = useState<'idle' | 'loading' | 'consent' | 'offline' | 'limited' | 'error'>('idle');
  // the server's words when the AI meter refused the button's request (never the visit's own call)
  const [limitedText, setLimitedText] = useState('');
  const [proposal, setProposal] = useState<GroundedInsight | null>(null);
  // The draft mirrors the form only while it holds words that were not saved.
  const touched = useRef(isState(draft));
  const saving = useRef(false);
  const latest = useRef(state);
  latest.current = state;

  useEffect(() => {
    if (touched.current) writeDraft(day, 'morning', state);
  }, [day, state]);

  // Changed since the last save (the bar then offers «حفظ الصباح»). A draft kept from before a reload with no
  // record of being queued holds words the queue does not: it starts changed.
  // «مخصص» was chosen (a saved figure that is not a chip shows it too); the field holds what is being typed.
  const [custom, setCustom] = useState(false);
  const [customText, setCustomText] = useState(() => {
    const planned = isState(draft) ? draft.planned : typeof entry?.answers.planned_minutes === 'number' ? entry.answers.planned_minutes : null;
    return planned === null || (PLANNED_MINUTES as readonly number[]).includes(planned) ? '' : String(planned);
  });
  const [dirty, setDirty] = useState(() => isState(draft) && readSaved(day, 'morning').length === 0);

  const update = (patch: Partial<MorningState>): void => {
    touched.current = true;
    setDirty(true);
    // Words changed after a save: they are not what the queue holds.
    clearSaved(day, 'morning');
    setState((s) => ({ ...s, ...patch }));
  };
  const setSlot = (i: number, slot: Slot): void => update({ slots: state.slots.map((s, j) => (j === i ? slot : s)) });

  /** «بدء اليوم»: the chosen tasks go, in order, into the slots that hold no words of the person (a slot
   *  with an unaccepted proposal is free too). A task already a priority is not put in again (S3: the day
   *  started anew after «تعديل الاختيار»). Resolves how many went in. */
  const adopt = (items: readonly PlanItem[]): number => {
    const held = new Set(state.slots.filter((slot) => slot.mode === 'own').map((slot) => slot.title.trim()));
    const queue = items
      .map((i) => ({ title: priorityTitle(i.task.title), goal_ref: i.task.goal_ref }))
      .filter((i) => i.title !== '' && !held.has(i.title));
    let adopted = 0;
    const slots = state.slots.map((slot): Slot => {
      const free = slot.mode === 'suggested' || (slot.mode === 'own' && slot.title.trim() === '');
      const next = free ? queue.shift() : undefined;
      if (next === undefined) return slot;
      adopted += 1;
      return { title: next.title, source_id: null, goal_ref: next.goal_ref, mode: 'own' };
    });
    if (adopted > 0) update({ slots });
    return adopted;
  };

  /** «اقتراح أولويات»: one request for the day, made when it is pressed and only then (D-171 #15: no call by
   *  itself on a visit). The proposals fill the slots that hold no words of the person. */
  const suggest = async (): Promise<void> => {
    setAsk('loading');
    const result = await ai.run(() => api.POST('/v1/insights/morning', { body: { day, regenerate: false } }).then(unwrapAi), {
      prompt: true,
    });
    if (result.kind === 'ok') {
      const accepted = acceptInsight(result.value, aiLines);
      if (accepted === null) return setAsk('error');
      setProposal(accepted);
      setAsk('idle');
      // Not words of the person: no draft is made of them.
      setState((s) => ({
        ...s,
        slots: s.slots.map((slot, i): Slot => {
          const p = accepted.priorities[i];
          const free = slot.mode === 'suggested' || (slot.mode === 'own' && slot.title.trim() === '');
          return p && free ? { title: p.title, source_id: p.source_id, goal_ref: null, mode: 'suggested' } : slot;
        }),
      }));
    } else if (result.kind === 'consent_required') setAsk('consent');
    else if (result.kind === 'offline') setAsk('offline');
    else if (result.kind === 'limited') {
      setLimitedText(result.message);
      setAsk('limited');
    } else setAsk('error');
  };

  const shown: GroundedInsight | null = proposal ?? stored;
  const cards = shown?.cards ?? [];

  const save = async (): Promise<void> => {
    if (saving.current) return; // a second click while the first is on its way
    saving.current = true;
    setBusy(true);
    try {
      const ticket = scopeTicket();
      const priorities = state.slots
        .filter((s) => s.mode !== 'suggested' && s.title.trim() !== '')
        .map((s) => ({ title: s.title.trim(), source_id: s.source_id, goal_ref: s.goal_ref }));
      const answers: MorningAnswers = {
        priorities,
        planned_minutes: state.planned,
        enthusiasm: state.level === null ? state.enthusiasm.trim() || null : wordOf(state.level),
        gratitude: state.gratitude.map((g) => g.trim()).filter((g) => g !== ''),
        note: state.note.trim() || null,
      };
      const id = await saveJournal('morning', answers, day);
      // A change of person in this tab (no `held`) while the journal was queued: the draft records below
      // are keyed by `currentUser()` and would land under B (SEC-7).
      if (!ticketHolds(ticket)) return;
      // The draft stays until the server has accepted the events (reconcileDrafts), so a refusal
      // or a reload loses nothing.
      writeDraft(day, 'morning', latest.current);
      markSaved(day, 'morning', [id]);
      touched.current = false;
      setDirty(false);
      await onSaved({
        ids: [id],
        day,
        part: 'morning',
        onUndone: () => {
          clearSaved(day, 'morning');
          touched.current = true;
          setDirty(true);
          writeDraft(day, 'morning', latest.current);
        },
      });
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const saveNow = useRef(save);
  saveNow.current = save;
  useEffect(() => {
    if (!saveRef) return;
    saveRef.current = () => saveNow.current();
    return () => {
      saveRef.current = null;
    };
  }, [saveRef]);

  const filled = state.slots.filter((slot) => slot.mode !== 'suggested' && slot.title.trim() !== '').length;
  const summary = [
    filled === 0 ? 'بلا أولويات' : fmt.stat(filled, 'priority'),
    state.planned === null ? 'بلا دقائق مقررة' : `${fmt.stat(state.planned, 'minute')} للتركيز`,
    state.level === null ? null : `الحماس ${wordOf(state.level)}`,
  ]
    .filter(Boolean)
    .join(' · ');
  const savedNow = entry !== undefined && !dirty;
  const customShown = custom || (state.planned !== null && !(PLANNED_MINUTES as readonly number[]).includes(state.planned));

  return (
    <div class="day-form day-form-morning">
      {firstRun && entry === undefined && <p class="day-first-run">أول يوم في يومي · الأولويات وحدها تكفي لبدء اليوم</p>}
      {aiCheckin === 'morning' && insight && stored === null && proposal === null && (
        <section class="day-ai" aria-label="ملخص اليوم من الذكاء">
          <p class="ai-note">{UNAVAILABLE_TEXT}</p>
        </section>
      )}
      {aiCheckin === 'morning' && shown !== null && (
        <Card title="ملخص اليوم من الذكاء" headingLevel={3} class="day-ai">
          <InsightCard insight={shown} maxLines={aiLines} hideQuestion={Boolean(shown.question)}>
            {shown.question && <DeeperBlock day={day} question={shown.question} />}
          </InsightCard>
        </Card>
      )}
      <div class="day-cols">
        <div class="day-col">
          <section class="card day-panel" aria-labelledby="m-priorities">
            <h2 id="m-priorities" class="card-title">
              الأولويات
            </h2>
            <div class="day-suggest">
              {/* Offline: aria-disabled, not disabled, so the button keeps its place in the Tab order and the line
                  beside it says why (R-handover C-3). A press then asks nothing. */}
              <Button
                disabled={ask === 'loading'}
                aria-disabled={offline ? 'true' : undefined}
                aria-describedby={offline ? 'm-suggest-wait' : undefined}
                onClick={() => {
                  if (!offline) void suggest();
                }}
              >
                اقتراح أولويات
              </Button>
              {offline && (
                <p id="m-suggest-wait" class="day-note">
                  الاقتراح ينتظر الاتصال
                </p>
              )}
              {ask === 'loading' && (
                <p class="day-note" role="status">
                  جارٍ التحليل
                </p>
              )}
              {ask === 'offline' && (
                <p class="day-note" role="status">
                  {OFFLINE_NOTE}
                </p>
              )}
              {ask === 'limited' && (
                <p class="day-note" role="alert">
                  {limitedText}
                </p>
              )}
              {ask === 'error' && (
                <p class="day-note" role="alert">
                  {UNAVAILABLE_TEXT}
                </p>
              )}
              {ask === 'consent' && <ConsentNotice onEnable={() => void suggest()} />}
            </div>
            <ol class="day-slots">
              {state.slots.map((slot, i) => {
                const source = slot.source_id === null ? null : (cardLabel(slot.source_id, cards) ?? sourceLabel(slot.source_id, habits));
                return (
                  <li key={i}>
                    {slot.mode === 'own' ? (
                      <Field
                        label={`الأولوية ${fmt.num(i + 1)}`}
                        value={slot.title}
                        maxLength={LIMITS.title}
                        onInput={(title) => setSlot(i, { ...slot, title })}
                      />
                    ) : (
                      <div class="day-suggestion">
                        <div class="day-suggestion-text">
                          <span class="day-suggestion-title" dir="auto">
                            {slot.title}
                          </span>
                          {source && (
                            <span class="day-suggestion-source">
                              المصدر{' '}
                              <Badge>
                                {source.kind} <bdi dir="auto">{source.ref}</bdi>
                              </Badge>
                            </span>
                          )}
                        </div>
                        <div class="day-suggestion-actions">
                          {slot.mode === 'suggested' ? (
                            <Button onClick={() => setSlot(i, { ...slot, mode: 'accepted' })}>قبول</Button>
                          ) : (
                            <Badge>مقبولة</Badge>
                          )}
                          <Button onClick={() => setSlot(i, emptySlot())}>استبدال</Button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          </section>
          <div class="card day-panel">
            <PlanStep day={day} onAdopt={adopt} />
          </div>
        </div>
        <div class="day-col">
          <section class="card day-panel" aria-labelledby="m-minutes">
            <h2 id="m-minutes" class="card-title">
              الدقائق المقررة للتركيز
            </h2>
            <Chips
              label="الدقائق المقررة"
              options={[
                ...PLANNED_MINUTES.map((m) => ({ value: String(m), label: fmt.num(m) })),
                { value: CUSTOM, label: 'مخصص' },
              ]}
              selected={customShown ? [CUSTOM] : state.planned === null ? [] : [String(state.planned)]}
              onChange={(next) => {
                // One choice: the chip tapped now replaces the one chosen before; tapping it again clears it.
                const before = customShown ? CUSTOM : String(state.planned);
                const fresh = next.find((v) => v !== before);
                if (fresh === CUSTOM) {
                  setCustom(true);
                  setCustomText(state.planned === null ? '' : String(state.planned));
                  return;
                }
                setCustom(false);
                update({ planned: fresh === undefined ? null : Number(fresh) });
              }}
            />
            {customShown && (
              <Field
                label="دقائق مخصصة"
                hint={`من ${fmt.num(5)} إلى ${fmt.num(180)}، بخطوات من ${fmt.num(5)}`}
                type="number"
                min={5}
                max={180}
                value={customText}
                onInput={(text) => {
                  setCustomText(text);
                  const n = Number.parseInt(fmt.latin(text), 10);
                  if (Number.isFinite(n) && n > 0) update({ planned: clampCustom(n) });
                }}
              />
            )}
          </section>
          <section class="card day-panel" aria-labelledby="m-feel">
            <h2 id="m-feel" class="card-title">
              الحماس والامتنان
            </h2>
            <section class="day-section" aria-labelledby="m-enthusiasm">
              <h3 id="m-enthusiasm" class="day-h">
                الحماس
              </h3>
              <EnthusiasmScale labelledBy="m-enthusiasm" value={state.level} onChange={(level) => update({ level })} />
              {state.level === null && state.enthusiasm.trim() !== '' && (
                <p class="day-note day-enthusiasm-old">
                  السطر المحفوظ: <bdi dir="auto">{state.enthusiasm}</bdi>. يبقى كما هو ما لم تُختر نقطة.
                </p>
              )}
            </section>
            <section class="day-section" aria-labelledby="m-gratitude">
              <h3 id="m-gratitude" class="day-h">
                الامتنان
              </h3>
              <GratitudeFields values={state.gratitude} onChange={(gratitude) => update({ gratitude })} />
            </section>
          </section>
          {/* not a region: «اليومية» names the field inside it, and one name for two things confuses a reader */}
          <div class="card day-panel day-journal">
            <h2 class="card-title">
              اليومية
            </h2>
            <Disclosure summary="كتابة حرة (اختياري)" defaultOpen={noteOpen}>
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
        </div>
      </div>

      <section class="save-dock" aria-labelledby="m-dock">
        <h2 id="m-dock" class="visually-hidden">
          حفظ الصباح
        </h2>
        <p class="save-dock-summary">
          <span class="save-dock-state">{savedNow ? 'محفوظة' : entry === undefined ? 'لم تُحفظ بعد' : 'تعديل لم يُحفظ'}</span>
          <span>{summary}</span>
        </p>
        <div class="save-dock-actions">
          {/* Busy, not disabled (R-handover C-3): a disabled button drops the focus to the document body,
              and a screen reader loses its place. A second press while the save runs does nothing. Once the
              morning is saved the save stays, quiet, beside «بدء تركيز»: editing is still open. */}
          <Button variant={savedNow ? 'quiet' : 'primary'} aria-disabled={busy ? 'true' : undefined} onClick={() => void save()}>
            حفظ الصباح
          </Button>
          {savedNow && (
            <a
              class="btn btn-primary"
              href={focusHref(state.planned)}
              onClick={(e) => {
                // With planned minutes the session starts here, through the one-session guard; without, the link
                // opens the focus page as it is. A modified click (new tab) keeps the plain link. The router's
                // click listener sits on `window` and does not honour preventDefault, so the click stops here.
                const planned = state.planned;
                if (planned === null || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                e.stopPropagation();
                if (starting.current) return;
                starting.current = true;
                void startPlannedFocus(planned, (href) => route(href)).finally(() => {
                  starting.current = false;
                });
              }}
            >
              <Icon icon={timer} size={16} />
              {state.planned === null ? 'بدء تركيز' : `بدء تركيز ${fmt.stat(state.planned, 'minute')}`}
            </a>
          )}
        </div>
      </section>
      {ai.dialog}
    </div>
  );
}
