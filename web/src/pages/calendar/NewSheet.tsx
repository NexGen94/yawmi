import { useId, useRef, useState } from 'preact/hooks';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { uuidv7 } from '../../domain/uuidv7';
import type { Day } from '../../domain/types';
import { checkText, saveTask, TASK_NOTE_MAX, TaskInvalid } from '../../tasks/save-task';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { Field } from '../../ui/Field';
import { Segmented } from '../../ui/Segmented';
import { Switch } from '../../ui/Switch';
import { AlertSelect } from './AlertSelect';
import { alertMinutes, alertOptions, hourAfter, isTime, zonedInstant } from './alerts';
import { addDays, parseDay } from './model';

type AppointmentIn = components['schemas']['AppointmentIn'];
type AppointmentOut = components['schemas']['AppointmentOut'];
export type NewKind = 'appointment' | 'task';

export const APPOINTMENT_TITLE_MAX = 120;
const KINDS = [
  { value: 'appointment', label: 'موعد' },
  { value: 'task', label: 'مهمة' },
] as const;

export const NEW_WORDS = {
  title: 'جديد',
  saved: { appointment: 'أُضيف الموعد', task: 'أُضيفت المهمة' },
  noTitle: 'العنوان فارغ: كلمة أو كلمتان تكفيان.',
  longTitle: `العنوان أطول من ${APPOINTMENT_TITLE_MAX} حرفاً.`,
  noDay: 'التاريخ غير مكتمل: الصيغة سنة-شهر-يوم، مثل 2026-12-08.',
  noTime: 'الوقت غير مكتمل: الصيغة ساعة:دقيقة، مثل 09:30.',
  full: 'المواعيد القادمة بلغت حدّها (50). حذف موعد قادم من لوحة اليوم، أو انتهاء أحدها، يفسح لموعد جديد.',
  taken: 'لم يُحفظ: هذا الموعد حُذف من قبل. «حفظ الموعد» مرة أخرى يضيفه موعداً جديداً.',
  invalid: 'لم يُحفظ: في التاريخ أو الوقت أو التنبيه قيمة لا يقبلها الخادم. ما كُتب باقٍ هنا.',
  allDay: 'لم يُحفظ: حدّا اليوم الكامل لا يقعان على أول اليوم بالمنطقة الزمنية المحفوظة في الإعدادات. ما كُتب باقٍ هنا.',
  savedEarlier: 'الموعد محفوظ من محاولة سابقة كما أُرسل أول مرة، دون التعديلات الأخيرة',
  lost: 'لم يُحفظ: لا اتصال الآن أو الخادم لا يجيب. ما كُتب باقٍ هنا.',
  taskLost: 'لم تُحفظ المهمة على هذا الجهاز. ما كُتب باقٍ هنا.',
  deleteLost: 'لم يُحذف: لا اتصال الآن أو الخادم لا يجيب.',
} as const;

export interface NewSheetProps {
  /** The day and the hour the sheet opens on (a click on an empty hour fills both). */
  day: Day;
  time: string | null;
  kind: NewKind;
  /** The person's zone: the times typed are its clock. */
  tz: string;
  /** Saved: the title stored. `earlier`: a retry found the appointment saved by a try whose reply was
   *  lost, as it was first sent (the fields changed since were not saved). A task is saved on the device
   *  (the page sends it). */
  onSaved(kind: NewKind, title: string, earlier: boolean): void;
  onClose(): void;
}

interface Typed {
  title: string;
  dayText: string;
  allDay: boolean;
  start: string;
  end: string;
  note: string;
  alerts: number[];
}

/** The appointment the form describes, or the sentence that says what is missing. An end at or before the
 *  start on the clock is on the next day (23:00 to 01:00 crosses midnight); an all-day one runs from
 *  midnight to the next midnight of the person's zone. */
export function appointmentOf(t: Typed, tz: string, id: string): AppointmentIn | string {
  const title = t.title.trim();
  if (title === '') return NEW_WORDS.noTitle;
  if ([...title].length > APPOINTMENT_TITLE_MAX) return NEW_WORDS.longTitle;
  const day = parseDay(t.dayText);
  if (day === undefined) return NEW_WORDS.noDay;
  const note = t.note.trim() === '' ? null : t.note.trim();
  const base = { id, title, note, alert_minutes: t.alerts };
  if (t.allDay) {
    return { ...base, all_day: true, starts_at: zonedInstant(day, '00:00', tz), ends_at: zonedInstant(addDays(day, 1), '00:00', tz) };
  }
  if (!isTime(t.start) || !isTime(t.end)) return NEW_WORDS.noTime;
  const endDay = t.end <= t.start ? addDays(day, 1) : day;
  return { ...base, all_day: false, starts_at: zonedInstant(day, t.start, tz), ends_at: zonedInstant(endDay, t.end, tz) };
}

/** A save: done (the title stored, and whether a retry found it saved as first sent), or the sentence to
 *  show and whether the id must change before the next try (a 409 without the limit's header is an id
 *  the server holds as deleted). A lost reply keeps the id, so a resent create returns the stored row
 *  instead of a second one. */
type Saved = { done: true; title: string; earlier: boolean } | { done: false; said: string; renew: boolean };

const fail = (said: string, renew = false): Saved => ({ done: false, said, renew });

/** Whether the stored appointment is the one sent: instants compared as instants, alerts as a set. */
function sameAs(stored: AppointmentOut, sent: AppointmentIn): boolean {
  const alerts = [...(sent.alert_minutes ?? [])].sort((a, b) => a - b);
  const kept = [...stored.alert_minutes].sort((a, b) => a - b);
  return (
    stored.title === sent.title &&
    stored.note === (sent.note ?? null) &&
    stored.all_day === (sent.all_day ?? false) &&
    Date.parse(stored.starts_at) === Date.parse(sent.starts_at) &&
    Date.parse(stored.ends_at) === Date.parse(sent.ends_at) &&
    kept.length === alerts.length &&
    kept.every((m, i) => m === alerts[i])
  );
}

const sendAppointment = (body: AppointmentIn) => api.POST('/v1/appointments', { body });

/** `tried`: an earlier try with this id may have been stored though its reply was lost. Only then can the
 *  stored row differ from what is sent now; a first save says it was added however the reply is written. */
async function saveAppointment(t: Typed, tz: string, id: string, tried: boolean): Promise<Saved> {
  const body = appointmentOf(t, tz, id);
  if (typeof body === 'string') return fail(body);
  let result: Awaited<ReturnType<typeof sendAppointment>>;
  try {
    result = await sendAppointment(body);
  } catch {
    return fail(NEW_WORDS.lost);
  }
  const { data, error, response } = result;
  if (response.ok && data !== undefined) return { done: true, title: data.title, earlier: tried && !sameAs(data, body) };
  if (response.status === 409) {
    return response.headers.get('X-Yawmi-Error') === 'appointment_limit' ? fail(NEW_WORDS.full) : fail(NEW_WORDS.taken, true);
  }
  if (response.status === 422) {
    const types = ((error as { errors?: { type?: string }[] } | undefined)?.errors ?? []).map((e) => e.type);
    return fail(types.includes('all_day_bounds') ? NEW_WORDS.allDay : NEW_WORDS.invalid);
  }
  return fail(NEW_WORDS.lost);
}

/** A task is saved on the device (the outbox); the page sends it and asks the calendar again. */
async function saveNewTask(t: Typed): Promise<Saved> {
  const day = t.dayText === '' ? null : (parseDay(t.dayText) ?? false);
  if (day === false) return fail(NEW_WORDS.noDay);
  if (t.start !== '' && !isTime(t.start)) return fail(NEW_WORDS.noTime);
  try {
    const text = checkText(t.title, t.note);
    await saveTask({ ...text, due_day: day, goal_ref: null, due_time: day === null || t.start === '' ? null : t.start, alert_minutes: day === null ? [] : t.alerts });
    return { done: true, title: text.title, earlier: false };
  } catch (error: unknown) {
    return fail(error instanceof TaskInvalid ? error.message : NEW_WORDS.taskLost);
  }
}

/** «جديد»: a new appointment or a new task from the calendar, on the day (and the hour) it was opened
 *  on. An appointment is sent to the server at once (it says so when it cannot be), with one id while the
 *  sheet is open; a task is saved on the device like every task and the sheet closes (the page sends it).
 *  One primary: «حفظ». */
export function NewSheet({ day, time, kind: firstKind, tz, onSaved, onClose }: NewSheetProps) {
  const formId = useId();
  const [kind, setKind] = useState<NewKind>(firstKind);
  const [title, setTitle] = useState('');
  const [dayText, setDayText] = useState<string>(day);
  const [allDay, setAllDay] = useState(false);
  const [start, setStart] = useState(time ?? '09:00');
  const [end, setEnd] = useState(hourAfter(time ?? '09:00'));
  const [taskTime, setTaskTime] = useState(time ?? '');
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [note, setNote] = useState('');
  const [said, setSaid] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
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

  const submit = async (event: Event): Promise<void> => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const typed: Typed = { title, dayText, allDay, start: appointment ? start : taskTime, end, note, alerts: alertMinutes(first, second) };
    const problem = appointment ? await saveAppointment(typed, tz, appointmentId.current, triedId.current) : await saveNewTask(typed);
    setBusy(false);
    if (problem.done) {
      if (appointment) renewId();
      onSaved(kind, problem.title, problem.earlier);
      return;
    }
    if (problem.renew) renewId();
    else if (appointment && problem.said === NEW_WORDS.lost) triedId.current = true;
    setSaid(problem.said);
  };

  return (
    <Dialog
      open
      title={NEW_WORDS.title}
      onClose={onClose}
      actions={
        <>
          <Button variant="primary" type="submit" form={formId} disabled={busy}>
            {appointment ? 'حفظ الموعد' : 'حفظ المهمة'}
          </Button>
          <Button onClick={onClose}>إلغاء</Button>
        </>
      }
    >
      <form id={formId} class="cal-new-form" onSubmit={(event) => void submit(event)} noValidate>
        <Segmented label="النوع" options={KINDS} value={kind} onChange={(next) => setKind(next)} />
        <Field label="العنوان" value={title} maxLength={appointment ? APPOINTMENT_TITLE_MAX : 200} required autoComplete="off" onInput={(v) => (setTitle(v), setSaid(undefined))} />
        <Field label="اليوم" type="date" value={dayText} onInput={(v) => (setDayText(v), setSaid(undefined))} />
        {appointment && <Switch checked={allDay} onChange={setAllDay} label="طوال اليوم" />}
        {appointment && !allDay && (
          <div class="cal-new-row">
            <Field label="يبدأ" type="time" value={start} onInput={(v) => (setStart(v), setEnd(isTime(v) ? hourAfter(v) : end))} />
            <Field label="ينتهي" type="time" value={end} hint={end !== '' && end <= start ? 'في اليوم التالي' : undefined} onInput={setEnd} />
          </div>
        )}
        {!appointment && <Field label="الوقت (اختياري)" type="time" value={taskTime} onInput={setTaskTime} />}
        <div class="cal-new-row">
          <AlertSelect label="التنبيه" value={first} options={options} onChange={setFirst} />
          <AlertSelect label="التنبيه الثاني" value={second} options={options} onChange={setSecond} />
        </div>
        <Field label="ملاحظة (اختيارية)" multiline value={note} maxLength={TASK_NOTE_MAX} onInput={setNote} />
        {said !== undefined && (
          <p class="field-hint" role="alert">
            {said}
          </p>
        )}
      </form>
    </Dialog>
  );
}
