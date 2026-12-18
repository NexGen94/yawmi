import { fmt } from '../../lib/format';
import { setCelebrationsEnabled, useCelebrationsEnabled } from '../../settings/celebrations';
import type { SettingsOut, SettingsPatch } from '../../settings/data';
import { OFFLINE_NOTE, SaveNote, useSaving } from '../../settings/saving';
import { Card } from '../../ui/Card';
import { Switch } from '../../ui/Switch';
import { ThemeToggle } from '../../shell/ThemeToggle';
import { type Option, Segmented } from '../../ui/Segmented';
import { sectionAnchor } from './sections';
import { readMotion } from '../../settings/motion';
import { setMotion, systemReducesMotion } from '../../settings/motion-choice';
import { useState } from 'preact/hooks';

const OPTIONS: readonly Option<SettingsOut['digits']>[] = [
  { value: 'latn', label: 'أرقام غربية' },
  { value: 'arab', label: 'أرقام هندية' },
];

export interface DisplaySectionProps {
  settings: SettingsOut;
  online: boolean;
  onSave(patch: SettingsPatch): Promise<boolean>;
}

/** «العرض»: the shape of the numbers. The choice is applied to the whole app as soon as the server
 *  has it, and a sample shows what it looks like. */
export function DisplaySection({ settings, online, onSave }: DisplaySectionProps) {
  const saving = useSaving();
  return (
    <Card title="العرض" class="settings-card" id={sectionAnchor('display')}>
      {/* The theme stays on this device: it needs no connection and no save. */}
      <div class="segmented-field">
        <span class="segmented-label" aria-hidden="true">
          المظهر
        </span>
        <ThemeToggle />
      </div>
      <Segmented
        label="شكل الأرقام"
        options={OPTIONS}
        value={settings.digits}
        disabled={!online || saving.busy}
        onChange={(digits) => void saving.run(() => onSave({ digits }))}
      />
      <p class="settings-note">
        {'مثال: '}
        <span data-testid="digits-sample" class="settings-sample">
          {fmt.num(12)}
        </span>
      </p>
      {!online && <p class="settings-hint">{OFFLINE_NOTE}</p>}
      <SaveNote status={saving.status} />
      <CelebrationsSwitch />
      <MotionSwitch />
    </Card>
  );
}

/** The celebrations of «إنجازاتي» on this device (V2-P9): like the theme, it stays here and needs no
 *  connection. The milestones themselves are kept by the server whatever it says. */
function CelebrationsSwitch() {
  const enabled = useCelebrationsEnabled();
  const saving = useSaving();
  return (
    <>
      <Switch
        label="الاحتفال بالمعالم"
        hint="بطاقة هادئة واحدة في اليوم على الأكثر حين تبلغ عادة معلماً. المعالم تبقى في «إنجازاتي» في الحالين."
        checked={enabled ?? true}
        disabled={enabled === undefined || saving.busy}
        onChange={(next) => void saving.run(() => setCelebrationsEnabled(next))}
      />
      <SaveNote status={saving.status} />
    </>
  );
}

/** «تقليل الحركة» on this device (V3-09): the device decides by default; on here, the motion is reduced even when the
 *  system does not ask. When the system asks, it is on and cannot be switched off here (its own settings can). */
export function MotionSwitch() {
  const system = systemReducesMotion();
  const [chosen, setChosen] = useState(() => readMotion() === 'reduce');
  return (
    <>
      <Switch
        label="تقليل الحركة"
        hint="يوقف الحركة والانتقالات على هذا الجهاز، ومنها كرة التنفّس."
        checked={system || chosen}
        disabled={system}
        onChange={(next) => {
          setMotion(next ? 'reduce' : 'system');
          setChosen(next);
        }}
      />
      {system && <p class="settings-hint">مفعّل من إعدادات الجهاز.</p>}
    </>
  );
}

