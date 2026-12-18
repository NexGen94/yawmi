import { useId, useRef, useState } from 'preact/hooks';

import { api } from '../../api/client';
import { mayAct, type ScopeTicket, scopeFetch, scopeTicket, ticketHolds } from '../../data/cache';
import { scopeHeld } from '../../sync/scope';
import type { components } from '../../api/schema';
import { uuidv7 } from '../../domain/uuidv7';
import { fmt } from '../../lib/format';
import type { Day } from '../../domain/types';
import { checkText, saveTask, TASK_NOTE_MAX, TaskInvalid } from '../../tasks/save-task';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Field } from '../../ui/Field';
import { Segmented } from '../../ui/Segmented';
import { Switch } from '../../ui/Switch';
import { type AlertRaw, AlertSelect, NO_RAW } from './AlertSelect';
import { ALERT_INVALID, alertFields, alertMinutes, alertOptions, hourAfter, isTime, timedSpan } from './alerts';
import { APPOINTMENT_TITLE_MAX, appointmentOf, differences, FORM_WORDS, patchOf, savedEarlierWords, type Typed, typedOf } from './appointment-form';
import { addDays, parseDay } from './model';

export { appointmentOf } from './appointment-form';
export { APPOINTMENT_TITLE_MAX } from './appointment-form';

type AppointmentIn = components['schemas']['AppointmentIn'];
type AppointmentOut = components['schemas']['AppointmentOut'];
export type NewKind = 'appointment' | 'task';

const KINDS = [
  { value: 'appointment', label: 'موعد' },
  { value: 'task', label: 'مهمة' },
] as const;

export const NEW_WORDS = {
  title: 'جديد',
  saved: { appointment: 'أُضيف الموعد', task: 'أُضيفت المهمة' },
  ...FORM_WORDS,
  full: 'المواعيد القادمة بلغت حدّها (50). حذف موعد قادم (النقر عليه في التقويم يفتحه، وفيه «حذف الموعد»)، أو انتهاء أحدها، يفسح لموعد جديد.',
  taken: 'لم يُحفظ: هذا الموعد حُذف من قبل. «حفظ الموعد» مرة أخرى يضيفه موعداً جديداً.',
  invalid: 'لم يُحفظ: في التاريخ أو الوقت أو التنبيه قيمة لا يقبلها الخادم. ما كُتب باقٍ هنا.',
  allDay: 'لم يُحفظ: حدّا اليوم الكامل لا يقعان على أول اليوم بالمنطقة الزمنية المحفوظة في الإعدادات. ما كُتب باقٍ هنا.',
  badAlert: 'لم يُحفظ: مدة التنبيه المخصص عدد صحيح من 1، حتى 4 أسابيع.',
  lost: 'لم يُحفظ: لا اتصال الآن أو الخادم لا يجيب. ما كُتب باقٍ هنا.',
  taskLost: 'لم تُحفظ المهمة على هذا الجهاز. ما كُتب باقٍ هنا.',
  deleteLost: 'لم يُحذف: لا اتصال الآن أو الخادم لا يجيب.',
  dayForTime: 'للوقت والتنبيه يوم: يُختار للمهمة يوم، أو يُمسح الوقت والتنبيه فتُحفظ بلا يوم.',
} as const;

export const EDIT_WORDS = {
  title: 'تعديل الموعد',
  save: 'حفظ التعديل',
  delete: 'حذف الموعد',
  saved: 'حُفظ تعديل الموعد',
  gone: 'لم يُحفظ: الموعد لم يعد موجوداً، ربما حُذف من جهاز آخر.',
  jump: (start: string, end: string): string => `الساعة تقفز في هذا اليوم: يبدأ الموعد ${start} وينتهي ${end}.`,
  endsOn: 'ينتهي يوم',
  openLost: 'لم يُفتح الموعد: لا اتصال الآن أو الخادم لا يجيب.',
  openGone: 'الموعد لم يعد موجوداً، ربما حُذف من جهاز آخر.',
  undo: 'تراجع',
  restored: 'أُعيد الموعد',
  restoreLost: 'لم يُعد الموعد: لا اتصال الآن أو الخادم لا يجيب. «تراجع» يحاول مرة أخرى.',
  restoreRefused: 'لم يُعد الموعد: لم يقبله الخادم، فالمواعيد القادمة بلغت حدّها أو وقته لم يعد مقبولاً. «تراجع» باقٍ لمحاولة أخرى.',
} as const;

export interface NewSheetProps {
  /** The day and the hour the sheet opens on (a click on an empty hour fills both). */
  day: Day;
  time: string | null;
  kind: NewKind;
  /** The person's zone: the times typed are its clock. */
  tz: string;
  /** A stored appointment to edit: the sheet opens on its fields, sends what changed, and offers
   *  «حذف الموعد» (`onDelete`). */
  editing?: AppointmentOut;
  onDelete?(appointment: AppointmentOut): void;
  /** The person the sheet acts for (SEC-7): an edit's, taken when the appointment was pressed; without it, the one in
   *  force when the sheet opened («جديد», often opened by the address). Nothing is sent for anyone else. */
  ticket?: ScopeTicket;
  /** Saved: the sentence the page shows (what was added or changed, or that a retry found the appointment
   *  saved as first sent and which fields were not). A task is saved on the device (the page sends it). */
  onSaved(kind: NewKind, said: string): void;
  onClose(): void;
}

/** A save: done (the sentence to show), or the sentence to keep in the sheet and whether the id must change
 *  before the next try (a 409 without the limit's header is an id the server holds as deleted). A lost
 *  reply keeps the id, so a resent create returns the stored row instead of a second one. */
type Saved = { done: true; said: string } | { done: false; said: string; renew: boolean };

const fail = (said: string, renew = false): Saved => ({ done: false, said, renew });

/** What a refusal of `POST` or `PATCH` says: the limit, a deleted id, the all-day bounds, a bad value. */
function refusal(response: Response, error: unknown): Saved {
  if (response.status === 409) {
    return response.headers.get('X-Yawmi-Error') === 'appointment_limit' ? fail(NEW_WORDS.full) : fail(NEW_WORDS.taken, true);
  }
  if (response.status === 422) {
    const types = ((error as { errors?: { type?: string }[] } | undefined)?.errors ?? []).map((e) => e.type);
    return fail(types.includes('all_day_bounds') ? NEW_WORDS.allDay : NEW_WORDS.invalid);
  }
  return fail(NEW_WORDS.lost);
}

/** The `fetch` of the person the sheet acts for (`scopeFetch`): the write never goes out with another's token. */
type ScopedFetch = (request: Request) => Promise<Response>;

const sendAppointment = (body: AppointmentIn, fetch: ScopedFetch) => api.POST('/v1/appointments', { body, fetch });

/** `tried`: an earlier try with this id may have been stored though its reply was lost. Only then can the
 *  stored row differ from what is sent now (it is the first copy: a resent create returns it unchanged),
 *  and the sentence names what was not saved; a first save says it was added however the reply is written. */
async function saveAppointment(t: Typed, tz: string, id: string, tried: boolean, fetch: ScopedFetch): Promise<Saved> {
  const body = appointmentOf(t, tz, id);
  if (typeof body === 'string') return fail(body);
  let result: Awaited<ReturnType<typeof sendAppointment>>;
  try {
    result = await sendAppointment(body, fetch);
  } catch {
    return fail(NEW_WORDS.lost);
  }
  const { data, error, response } = result;
  if (!response.ok || data === undefined) return refusal(response, error);
  const missed = tried ? differences(data, body) : [];
  return { done: true, said: missed.length > 0 ? savedEarlierWords(data.title, missed) : `${NEW_WORDS.saved.appointment}: ${data.title}` };
}

/** The fields of a stored appointment that changed, sent with `PATCH`; nothing changed closes the sheet. */
async function saveEdit(stored: AppointmentOut, first: Typed, now: Typed, tz: string, fetch: ScopedFetch): Promise<Saved> {
  const patch = patchOf(stored, first, now, tz);
  if (typeof patch === 'string') return fail(patch);
  if (patch === null) return { done: true, said: '' };
  try {
    const { data, error, response } = await api.PATCH('/v1/appointments/{appointment_id}', { params: { path: { appointment_id: stored.id } }, body: patch, fetch });
    if (response.ok && data !== undefined) return { done: true, said: `${EDIT_WORDS.saved}: ${data.title}` };
    return response.status === 404 ? fail(EDIT_WORDS.gone) : refusal(response, error);
  } catch {
    return fail(NEW_WORDS.lost);
  }
}

/** A task is saved on the device (the outbox); the page sends it and asks the calendar again. */
async function saveNewTask(t: Typed): Promise<Saved> {
  const day = t.dayText === '' ? null : (parseDay(t.dayText) ?? false);
  if (day === false) return fail(NEW_WORDS.noDay);
  // a cleared day would drop the time and the alerts typed (the server holds neither without a day):
  // they are kept and a day is asked for instead (V3-06)
  if (day === null && (t.start !== '' || t.alerts.length > 0)) return fail(NEW_WORDS.dayForTime);
  if (t.start !== '' && !isTime(t.start)) return fail(NEW_WORDS.noTime);
  try {
    const text = checkText(t.title, t.note);
    await saveTask({ ...text, due_day: day, goal_ref: null, due_time: t.start === '' ? null : t.start, alert_minutes: t.alerts });
    return { done: true, said: `${NEW_WORDS.saved.task}: ${text.title}` };
  } catch (error: unknown) {
    return fail(error instanceof TaskInvalid ? error.message : NEW_WORDS.taskLost);
  }
}

/** The fields the sheet opens on: a stored appointment's, or a new one's on the day and hour it was opened on. */
function firstTyped(day: Day, time: string | null, editing: AppointmentOut | undefined, tz: string): Typed {
  if (editing) return typedOf(editing, tz);
  const start = time ?? '09:00';
  return { title: '', dayText: day, allDay: false, start, end: hourAfter(start), note: '', alerts: [] };
}

/** The lines under the start and the end: where a time the clock jumps over lands, and an end on the next day. */
function spanHints(dayText: string, start: string, end: string, tz: string, endDays = 0): { start?: string; end?: string } {
  const day = parseDay(dayText);
  if (day === undefined || !isTime(start) || !isTime(end)) return {};
  // a stored appointment longer than a day ends on its own day, which the line names
  if (endDays > 0) return { end: `${EDIT_WORDS.endsOn} ${fmt.day(addDays(day, endDays))}` };
  const span = timedSpan(day, start, end, tz);
  return { start: span.moved ? EDIT_WORDS.jump(span.shownStart, span.shownEnd) : undefined, end: span.nextDay ? 'في اليوم التالي' : undefined };
}

/** The day typed, said in words under its field («الثلاثاء 15 ديسمبر 2026»): the native field shows the
 *  browser's own format, which may be ISO or another calendar. */
const readableDay = (dayText: string): string | undefined => {
  const day = parseDay(dayText);
  return day === undefined ? undefined : fmt.day(day);
};

/** What «جديد» holds for one kind while the other is shown. */
interface Draft {
  title: string;
  dayText: string;
  allDay: boolean;
  start: string;
  end: string;
  taskTime: string;
  firstAlert: string;
  secondAlert: string;
  firstRaw: AlertRaw;
  secondRaw: AlertRaw;
  note: string;
}

const saveWord = (editing: boolean, appointment: boolean): string => {
  if (editing) return EDIT_WORDS.save;
  return appointment ? 'حفظ الموعد' : 'حفظ المهمة';
};

/** The sheet's buttons: «حفظ» (the one primary), «حذف الموعد» for a stored appointment, «إلغاء». */
function SheetActions({ formId, busy, save, onDelete, onClose }: { formId: string; busy: boolean; save: string; onDelete?(): void; onClose(): void }) {
  return (
    <>
      <Button variant="primary" type="submit" form={formId} disabled={busy}>
        {save}
      </Button>
      {onDelete && (
        <Button class="cal-sheet-del" disabled={busy} onClick={onDelete}>
          {EDIT_WORDS.delete}
        </Button>
      )}
      <Button onClick={onClose}>إلغاء</Button>
    </>
  );
}

/** «طوال اليوم», then the start and the end of a timed appointment with their lines (a jump, the next day). */
function AppointmentTimes(props: {
  allDay: boolean;
  onAllDay(on: boolean): void;
  start: string;
  end: string;
  hints: { start?: string; end?: string };
  onStart(value: string): void;
  onEnd(value: string): void;
}) {
  const { allDay, onAllDay, start, end, hints, onStart, onEnd } = props;
  return (
    <>
      <Switch checked={allDay} onChange={onAllDay} label="طوال اليوم" />
      {!allDay && (
        <div class="cal-new-row">
          <Field label="يبدأ" type="time" value={start} hint={hints.start} onInput={onStart} />
          <Field label="ينتهي" type="time" value={end} hint={hints.end} onInput={onEnd} />
        </div>
      )}
    </>
  );
}

/** «جديد» and «تعديل الموعد»: a new appointment or a new task from the calendar, on the day (and the hour)
 *  it was opened on, or a stored appointment's fields. An appointment is sent to the server at once (it
 *  says so when it cannot be), with one id while the sheet is open; a task is saved on the device like
 *  every task and the sheet closes (the page sends it). One primary: «حفظ». */
export function NewSheet({ day, time, kind: firstKind, tz, editing, onDelete, ticket, onSaved, onClose }: NewSheetProps) {
  const [own] = useState<ScopeTicket>(() => ticket ?? scopeTicket());
  const formId = useId();
  const first = useRef<Typed>(firstTyped(day, time, editing, tz));
  const opened = first.current;
  const [kind, setKind] = useState<NewKind>(editing ? 'appointment' : firstKind);
  const [title, setTitle] = useState(opened.title);
  const [dayText, setDayText] = useState<string>(opened.dayText);
  const [allDay, setAllDay] = useState(opened.allDay);
  const [start, setStart] = useState(opened.start);
  const [end, setEnd] = useState(opened.end);
  const [taskTime, setTaskTime] = useState(time ?? '');
  const [firstAlert, setFirstAlert] = useState(() => alertFields(opened.alerts)[0]);
  const [secondAlert, setSecondAlert] = useState(() => alertFields(opened.alerts)[1]);
  const [firstRaw, setFirstRaw] = useState<AlertRaw>(NO_RAW);
  const [secondRaw, setSecondRaw] = useState<AlertRaw>(NO_RAW);
  const [note, setNote] = useState(opened.note);
  const [said, setSaid] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  // the state is read a render late: two clicks in one tick would both see `busy` false
  const sending = useRef(false);
  const appointmentId = useRef(uuidv7());
  // a try with this id ended without a reply (it may be stored); cleared whenever the id changes
  const triedId = useRef(false);
  const renewId = (): void => {
    appointmentId.current = uuidv7();
    triedId.current = false;
  };

  const appointment = kind === 'appointment';
  const timed = appointment ? !allDay : taskTime !== '';
  const options = alertOptions(timed);
  const hints = appointment && !allDay ? spanHints(dayText, start, end, tz, opened.endDays) : {};

  // A draft for each kind (V3-06, plan 3.4): the first switch carries what was typed (the title, the day,
  // the note and the alerts, a custom one included: the custom alert is one for both kinds); after that,
  // each kind comes back as it was left, the custom alerts as typed (the number and the unit).
  const drafts = useRef<Partial<Record<NewKind, Draft>>>({});
  const switchKind = (next: NewKind): void => {
    if (next === kind) return;
    drafts.current[kind] = { title, dayText, allDay, start, end, taskTime, firstAlert, secondAlert, firstRaw, secondRaw, note };
    const back = drafts.current[next];
    if (back !== undefined) {
      setTitle(back.title);
      setDayText(back.dayText);
      setAllDay(back.allDay);
      setStart(back.start);
      setEnd(back.end);
      setTaskTime(back.taskTime);
      setFirstAlert(back.firstAlert);
      setSecondAlert(back.secondAlert);
      setFirstRaw(back.firstRaw);
      setSecondRaw(back.secondRaw);
      setNote(back.note);
    }
    setKind(next);
    setSaid(undefined);
  };

  const save = (typed: Typed, fetch: ScopedFetch): Promise<Saved> => {
    if (editing) return saveEdit(editing, first.current, typed, tz, fetch);
    return appointment ? saveAppointment(typed, tz, appointmentId.current, triedId.current, fetch) : saveNewTask(typed);
  };

  /** Why the sheet sends nothing now: a word to say, `close` (the sheet goes), or `undefined` (it sends). */
  const stopped = (): string | 'close' | undefined => {
    if (firstAlert === ALERT_INVALID || secondAlert === ALERT_INVALID) return NEW_WORDS.badAlert;
    // the page belongs to a person no longer in force here (another tab changed it): it keeps what was typed and
    // says the save failed, as any request there does. A task is the outbox's to refuse (`enqueue`), as before.
    if (appointment && !mayAct()) return NEW_WORDS.lost;
    // a change of person since the sheet opened: what is typed is the previous person's (SEC-7). A held page keeps
    // it and says it was not saved; any other closes the sheet.
    if (ticketHolds(own)) return undefined;
    if (!scopeHeld()) return 'close';
    return appointment ? NEW_WORDS.lost : NEW_WORDS.taskLost;
  };

  /** What the page does with the answer of a save it sent. */
  const answered = (problem: Saved): void => {
    if (problem.done) {
      if (appointment) renewId();
      onSaved(kind, problem.said);
      return;
    }
    if (problem.renew) renewId();
    else if (appointment && problem.said === NEW_WORDS.lost) triedId.current = true;
    setSaid(problem.said);
  };

  const submit = async (event: Event): Promise<void> => {
    event.preventDefault();
    if (sending.current) return;
    const stop = stopped();
    if (stop === 'close') onClose();
    else if (stop !== undefined) setSaid(stop);
    if (stop !== undefined) return;
    sending.current = true;
    setBusy(true);
    const typed: Typed = { title, dayText, allDay, start: appointment ? start : taskTime, end, note, alerts: alertMinutes(firstAlert, secondAlert), endDays: opened.endDays };
    const problem = await save(typed, scopeFetch());
    sending.current = false;
    setBusy(false);
    // a reply after a change of person: the page is the next person's, and is told nothing of it
    if (ticketHolds(own)) answered(problem);
  };

  /** A field's setter that also clears what the sheet last said. */
  const typing =
    <T,>(set: (value: T) => void) =>
    (value: T): void => {
      set(value);
      setSaid(undefined);
    };

  return (
    <Drawer
      open
      title={editing ? EDIT_WORDS.title : NEW_WORDS.title}
      onClose={onClose}
      actions={<SheetActions formId={formId} busy={busy} save={saveWord(Boolean(editing), appointment)} onDelete={editing && onDelete ? () => onDelete(editing) : undefined} onClose={onClose} />}
    >
      <form id={formId} class="cal-new-form" onSubmit={(event) => void submit(event)} noValidate>
        {!editing && <Segmented label="النوع" options={KINDS} value={kind} onChange={switchKind} />}
        <Field label="العنوان" value={title} maxLength={appointment ? APPOINTMENT_TITLE_MAX : 200} required autoComplete="off" onInput={typing(setTitle)} />
        <Field label="اليوم" type="date" value={dayText} hint={readableDay(dayText)} onInput={typing(setDayText)} />
        {appointment ? (
          <AppointmentTimes allDay={allDay} onAllDay={setAllDay} start={start} end={end} hints={hints} onStart={(v) => {
              setStart(v);
              setEnd((e) => (isTime(v) ? hourAfter(v) : e));
            }} onEnd={setEnd} />
        ) : (
          <Field label="الوقت (اختياري)" type="time" value={taskTime} onInput={setTaskTime} />
        )}
        <div class="cal-new-row">
          <AlertSelect raw={firstRaw} onRaw={setFirstRaw} label="التنبيه" value={firstAlert} options={options} custom onChange={typing(setFirstAlert)} />
          <AlertSelect raw={secondRaw} onRaw={setSecondRaw} label="التنبيه الثاني" value={secondAlert} options={options} custom onChange={typing(setSecondAlert)} />
        </div>
        <Field label="ملاحظة (اختيارية)" multiline value={note} maxLength={TASK_NOTE_MAX} onInput={setNote} />
        {said !== undefined && (
          <p class="field-hint" role="alert">
            {said}
          </p>
        )}
      </form>
    </Drawer>
  );
}
