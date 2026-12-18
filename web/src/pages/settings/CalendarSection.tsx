import { useMemo, useState } from 'preact/hooks';

import type { SettingsOut, SettingsPatch } from '../../settings/data';
import { OFFLINE_NOTE, SaveNote, useSaving } from '../../settings/saving';
import { allZones, detectedZone, searchZones, zoneName } from '../../settings/zones';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Field } from '../../ui/Field';
import { type Option, Segmented } from '../../ui/Segmented';
import { sectionAnchor } from './sections';

const WEEK_STARTS: readonly Option<SettingsOut['week_start']>[] = [
  { value: 'sat', label: 'السبت' },
  { value: 'sun', label: 'الأحد' },
  { value: 'mon', label: 'الاثنين' },
];

export interface CalendarSectionProps {
  settings: SettingsOut;
  online: boolean;
  onSave(patch: SettingsPatch): Promise<boolean>;
}

/** A zone as the person reads it: its Arabic name, then the identifier (a left-to-right island). */
function ZoneText({ zone }: { zone: string }) {
  return (
    <>
      {zoneName(zone)} <bdi dir="ltr">{zone}</bdi>
    </>
  );
}

/** «اليوم والأسبوع»: the time zone that decides the person's day and the day their week starts on.
 *  The zone of this browser is offered, never saved on its own: the person chooses it, then saves. */
export function CalendarSection({ settings, online, onSave }: CalendarSectionProps) {
  const [zone, setZone] = useState(settings.time_zone);
  const [weekStart, setWeekStart] = useState(settings.week_start);
  const [text, setText] = useState('');
  const saving = useSaving();
  const zones = useMemo(allZones, []);
  const found = useMemo(() => searchZones(zones, text), [zones, text]);
  const detected = detectedZone();

  const patch: SettingsPatch = {};
  if (zone !== settings.time_zone) patch.time_zone = zone;
  if (weekStart !== settings.week_start) patch.week_start = weekStart;
  const changed = Object.keys(patch).length > 0;

  const choose = (next: string): void => {
    saving.reset();
    setZone(next);
    setText('');
  };

  return (
    <Card title="اليوم والأسبوع" class="settings-card" id={sectionAnchor('calendar')}>
      <p class="settings-note">
        تُحسب الأيام والتذكيرات وحدود الأسبوع وفق المنطقة الزمنية المحددة، لا بساعة الجهاز.
      </p>
      <p class="settings-note">
        المنطقة الزمنية: <ZoneText zone={zone} />
      </p>
      <Field
        label="البحث عن منطقة زمنية"
        type="text"
        value={text}
        hint="اسم المنطقة الزمنية بالعربية، أو اسم المدينة بالإنجليزية"
        disabled={!online || saving.busy}
        onInput={(value) => setText(value)}
      />
      {found.length > 0 && (
        <ul class="settings-zones" aria-label="مناطق مطابقة">
          {found.map((candidate) => (
            <li key={candidate}>
              <button
                type="button"
                class="settings-zone"
                aria-pressed={candidate === zone}
                disabled={!online || saving.busy}
                onClick={() => choose(candidate)}
              >
                <ZoneText zone={candidate} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {text.trim() !== '' && found.length === 0 && <p class="settings-hint">لا منطقة مطابقة لما كُتب.</p>}
      {detected !== undefined && detected !== zone && (
        <div class="settings-detected">
          <p class="settings-note">
            هذا المتصفح يعمل بتوقيت <ZoneText zone={detected} />. لن يُحفظ إلا إن اخترته.
          </p>
          <Button disabled={!online || saving.busy} onClick={() => choose(detected)}>
            اختيار منطقة هذا المتصفح
          </Button>
        </div>
      )}
      <Segmented
        label="بداية الأسبوع"
        showLabel
        options={WEEK_STARTS}
        value={weekStart}
        disabled={!online || saving.busy}
        onChange={(next) => {
          saving.reset();
          setWeekStart(next);
        }}
      />
      <div class="settings-actions">
        <Button
          variant="primary"
          disabled={!online || saving.busy || !changed}
          onClick={() => void saving.run(() => onSave(patch))}
        >
          حفظ اليوم والأسبوع
        </Button>
        {!online && <span class="settings-hint">{OFFLINE_NOTE}</span>}
      </div>
      <SaveNote status={saving.status} />
    </Card>
  );
}
