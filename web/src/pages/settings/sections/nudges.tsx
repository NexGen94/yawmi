// «تنبيهات ذكية» (V2-P8), a part of the card «الإشعارات والتذكيرات»: the tone, the most a day and the quiet hours, with
// three examples that follow the tone. Each change is in force at once, kept on this device and sent to the
// person's other devices (nudges-store.ts); it needs no connection. Nothing is sent as a nudge yet.

import { useEffect, useId, useState } from 'preact/hooks';

import { fmt } from '../../../lib/format';
import { Field } from '../../../ui/Field';
import { Icon } from '../../../ui/Icon';
import { bell } from '../../../ui/icons';
import { type Option, Segmented } from '../../../ui/Segmented';
import { sectionAnchor } from '../sections';
import { isClock, MAX_NUDGES_PER_DAY, type Nudges, type NudgeTone, nudgeExamples, useNudges } from './nudges-store';
import './nudges.css';

const TONES: readonly Option<NudgeTone>[] = [
  { value: 'calm', label: 'هادئة' },
  { value: 'direct', label: 'مباشرة' },
];
const LIMITS: readonly Option<string>[] = Array.from({ length: MAX_NUDGES_PER_DAY + 1 }, (_, n) => ({ value: String(n), label: fmt.num(n) }));

const limitNote = (n: number): string => (n === 0 ? 'لا تنبيهات في اليوم.' : `${fmt.num(n)} في اليوم على الأكثر، ولا شيء في ساعات الهدوء.`);

/** One end of the quiet hours: typed freely, kept once it is a whole time. Left empty or unfinished, it goes
 *  back to the time it had. */
function QuietClock({ label, value, onTake }: { label: string; value: string; onTake(clock: string): void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <div
      onFocusOut={() => {
        if (!isClock(draft)) setDraft(value);
      }}
    >
      <Field
        label={label}
        type="time"
        value={draft}
        onInput={(next) => {
          setDraft(next);
          if (isClock(next) && next !== value) onTake(next);
        }}
      />
    </div>
  );
}

export function NudgesSection() {
  const { nudges, update } = useNudges();
  const change = (patch: Partial<Nudges>): void => update({ ...nudges, ...patch });
  const titleId = useId();
  const examplesId = useId();
  // a part of the notifications card, with its own link (`?section=nudges` focuses its heading)
  return (
    <section class="nudges" id={sectionAnchor('nudges')} aria-labelledby={titleId}>
      <h3 id={titleId} class="card-title nudges-title">
        تنبيهات ذكية
      </h3>
      <p class="settings-note">كيف تبدو التنبيهات ومتى تصمت. للمعاينة فقط، فلا يُرسل منها شيء بعد.</p>
      <Segmented label="النبرة" showLabel options={TONES} value={nudges.tone} onChange={(tone) => change({ tone })} />
      <div class="nudges-limit">
        <Segmented
          label="الحد اليومي"
          showLabel
          options={LIMITS}
          value={String(nudges.daily_limit)}
          onChange={(n) => change({ daily_limit: Number(n) })}
        />
      </div>
      <p class="settings-hint">{limitNote(nudges.daily_limit)}</p>
      <div class="nudges-quiet">
        <QuietClock label="بداية ساعات الهدوء" value={nudges.quiet_from} onTake={(quiet_from) => change({ quiet_from })} />
        <QuietClock label="نهاية ساعات الهدوء" value={nudges.quiet_to} onTake={(quiet_to) => change({ quiet_to })} />
      </div>
      <h4 id={examplesId} class="settings-subhead">
        أمثلة
      </h4>
      <ul class="nudges-examples" aria-labelledby={examplesId}>
        {nudgeExamples(nudges.tone).map((line) => (
          <li key={line} class="nudges-example">
            <Icon icon={bell} size={16} class="nudges-mark" />
            {line}
          </li>
        ))}
      </ul>
    </section>
  );
}
