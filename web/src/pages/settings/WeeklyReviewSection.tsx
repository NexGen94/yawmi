import type { SettingsOut, SettingsPatch } from '../../settings/data';
import { OFFLINE_NOTE, SaveNote, useSaving } from '../../settings/saving';
import { Card } from '../../ui/Card';
import { Switch } from '../../ui/Switch';
import { DayReminderRow, saveDayReminder } from './DayRemindersSection';
import { sectionAnchor } from './sections';

export interface WeeklyReviewSectionProps {
  settings: SettingsOut;
  online: boolean;
  onSave(patch: SettingsPatch): Promise<boolean>;
}

/** «المراجعة الأسبوعية» (V2-P9): the weekly review on or off, and its day and time. Off, its card leaves the
 *  review page and its reminder stays quiet; the day and time are kept for when it is on again. */
export function WeeklyReviewSection({ settings, online, onSave }: WeeklyReviewSectionProps) {
  const toggling = useSaving();
  const enabled = settings.weekly_review_enabled;
  return (
    <Card title="المراجعة الأسبوعية" class="settings-card" id={sectionAnchor('weekly-review')}>
      <Switch
        label="المراجعة الأسبوعية"
        hint="بطاقة «الأسبوع» في صفحة المراجعة وتذكيرها. إطفاؤها يخفي البطاقة ويوقف التذكير، ولا يمحو مراجعة محفوظة."
        checked={enabled}
        disabled={!online || toggling.busy}
        onChange={(next) => void toggling.run(() => onSave({ weekly_review_enabled: next }))}
      />
      <SaveNote status={toggling.status} />
      {enabled && (
        <DayReminderRow
          which="weekly"
          value={settings.day_reminders?.weekly}
          disabled={!online}
          onSave={saveDayReminder(settings, onSave, 'weekly')}
        />
      )}
      {!online && <p class="settings-hint">{OFFLINE_NOTE}</p>}
    </Card>
  );
}
