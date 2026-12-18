import { useState } from 'preact/hooks';

import { ALL_DAYS, daysWord, maskOf, namesOf, WEEKDAYS } from '../../habits/days';
import type { ReminderIn } from '../../habits/types';
import { reminderError } from '../../indicators/RemindersSection';
import type { SettingsOut, SettingsPatch } from '../../settings/data';
import { OFFLINE_NOTE, SaveNote, useSaving } from '../../settings/saving';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Chips } from '../../ui/Chips';
import { Disclosure } from '../../ui/Disclosure';
import { Field, settled, UNFINISHED } from '../../ui/Field';
import { Switch } from '../../ui/Switch';
import { sectionAnchor } from './sections';

export type DayReminderKey = 'morning' | 'evening' | 'weekly';
type DayReminders = NonNullable<SettingsOut['day_reminders']>;

/** The weekly review is on the last day of the plan's week, Saturday (bit 6), unless the person picks another. */
const DEFAULT_MASK: Record<DayReminderKey, number> = { morning: ALL_DAYS, evening: ALL_DAYS, weekly: 0b1000000 };
const LABEL: Record<DayReminderKey, string> = { morning: 'الصباح', evening: 'المساء', weekly: 'المراجعة' };
const DAY_OPTIONS = WEEKDAYS.map((name) => ({ value: name, label: name }));

interface RowProps {
  which: DayReminderKey;
  value: ReminderIn | null | undefined;
  disabled: boolean;
  /** Saves the reminder (`null`: no reminder at that time of day); true when the server took it. */
  onSave(next: ReminderIn | null): Promise<boolean>;
}

/** One of the three reminders of the day: a time and the days, saved on their own. */
export function DayReminderRow({ which, value, disabled, onSave }: RowProps) {
  const word = LABEL[which];
  const [time, setTime] = useState(value?.time ?? '');
  const [mask, setMask] = useState(value?.days_mask ?? DEFAULT_MASK[which]);
  const [error, setError] = useState<string | undefined>(undefined);
  const saving = useSaving();
  const changed = time !== (value?.time ?? '') || mask !== (value?.days_mask ?? DEFAULT_MASK[which]);
  const days = (
    <Chips
      label={`أيام تذكير ${word}`}
      options={DAY_OPTIONS}
      selected={namesOf(mask)}
      onChange={(names) => {
        saving.reset();
        setMask(maskOf(names));
      }}
    />
  );

  const save = async (): Promise<void> => {
    const next = { time, days_mask: mask };
    const problem = reminderError(next);
    setError(problem);
    if (problem === undefined) await saving.run(() => onSave(next));
  };
  const stop = async (): Promise<void> => {
    if (await saving.run(() => onSave(null))) {
      setTime('');
      setMask(DEFAULT_MASK[which]);
    }
  };

  return (
    <div class="settings-reminder">
      <Field
        label={`وقت تذكير ${word}`}
        type="time"
        value={time}
        error={error}
        onInput={(next) => {
          saving.reset();
          setError(undefined);
          setTime(next);
        }}
      />
      {/* The weekly review's days are a strip in view (V3-09): it has one or two days, so they are the point of the row.
          The two daily reminders keep theirs folded under the days they hold. */}
      {which === 'weekly' ? (
        days
      ) : (
        <Disclosure summary={`الأيام: ${daysWord(mask)}`}>{days}</Disclosure>
      )}
      <div class="settings-actions">
        <Button disabled={disabled || saving.busy || !changed || time === ''} onClick={() => void save()}>
          {`حفظ تذكير ${word}`}
        </Button>
        {value != null && (
          <Button disabled={disabled || saving.busy} onClick={() => void stop()}>
            {`إيقاف تذكير ${word}`}
          </Button>
        )}
      </div>
      <SaveNote status={saving.status} />
    </div>
  );
}

/** Whether the browser lets this app show notifications. The late notice is a push: it does nothing
 *  until they are enabled. */
function notificationsEnabled(): boolean {
  return typeof Notification !== 'undefined' && Notification.permission === 'granted';
}

function LateNotice({ settings, online, onSave }: DayRemindersSectionProps) {
  const [time, setTime] = useState(settings.late_notice_time);
  // A time that is not one yet (R-handover C-1): said on the field, and nothing is sent.
  const [unfinished, setUnfinished] = useState(false);
  const saving = useSaving();
  const toggling = useSaving();
  const disabled = !online;
  return (
    <div class="settings-late">
      {/* The shared Switch: a 44px row with its track (R-handover M-3), not a 24px checkbox. */}
      <Switch
        label="إشعار يومي بالمتأخرات"
        checked={settings.late_notice_enabled}
        disabled={disabled || toggling.busy}
        onChange={(next) => void toggling.run(() => onSave({ late_notice_enabled: next }))}
      />
      <p class="settings-note">إشعار واحد في اليوم يلخّص ما تأخر، ما دام فيه متأخر.</p>
      {!notificationsEnabled() && <p class="settings-note">يعمل بعد تفعيل الإشعارات</p>}
      <Field
        label="وقت إشعار المتأخرات"
        type="time"
        value={time}
        error={unfinished ? UNFINISHED.time : undefined}
        onInput={(next) => {
          saving.reset();
          setUnfinished(false);
          setTime(next);
        }}
      />
      <div class="settings-actions">
        <Button
          disabled={disabled || saving.busy || time === settings.late_notice_time || time === ''}
          onClick={() => {
            if (!settled('time', time)) setUnfinished(true);
            else void saving.run(() => onSave({ late_notice_time: time }));
          }}
        >
          حفظ وقت الإشعار
        </Button>
      </div>
      <SaveNote status={saving.status} />
      <SaveNote status={toggling.status} />
    </div>
  );
}

export interface DayRemindersSectionProps {
  settings: SettingsOut;
  online: boolean;
  onSave(patch: SettingsPatch): Promise<boolean>;
}

/** The reminders of the morning and the evening, and the daily notice of what is late (design 16 and
 *  A2). */
/** Saves one of the three reminders: a nested `day_reminders` replaces the stored one whole, so the
 *  three keys are always sent together, the two others as they are. */
export function saveDayReminder(settings: SettingsOut, onSave: (patch: SettingsPatch) => Promise<boolean>, which: DayReminderKey) {
  const current: DayReminders = settings.day_reminders ?? {};
  return (next: ReminderIn | null): Promise<boolean> =>
    onSave({
      day_reminders: {
        morning: current.morning ?? null,
        evening: current.evening ?? null,
        weekly: current.weekly ?? null,
        [which]: next,
      },
    });
}

export function DayRemindersSection({ settings, online, onSave }: DayRemindersSectionProps) {
  const current: DayReminders = settings.day_reminders ?? {};
  const saveOne = (which: DayReminderKey) => saveDayReminder(settings, onSave, which);
  // The weekly review's day and time are in its own section («المراجعة الأسبوعية», V2-P9).
  return (
    <Card title="تذكيرات اليوم والمتأخرات" class="settings-card" id={sectionAnchor('day-reminders')}>
      {(['morning', 'evening'] as const).map((which) => (
        <DayReminderRow key={which} which={which} value={current[which]} disabled={!online} onSave={saveOne(which)} />
      ))}
      {!online && <p class="settings-hint">{OFFLINE_NOTE}</p>}
      <LateNotice settings={settings} online={online} onSave={onSave} />
    </Card>
  );
}
