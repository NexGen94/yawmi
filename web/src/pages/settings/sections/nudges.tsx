// «تنبيهات ذكية» (V2-P8), a part of the card «الإشعارات والتذكيرات»: the tone, the most a day and the quiet hours, with
// three examples that follow the tone. Each change is in force at once, kept on this device and sent to the
// person's other devices (nudges-store.ts); it needs no connection. Nothing is sent as a nudge yet.

import { useEffect, useId, useRef, useState } from 'preact/hooks';

import { fmt } from '../../../lib/format';
import { Field } from '../../../ui/Field';
import { Icon } from '../../../ui/Icon';
import { bell } from '../../../ui/icons';
import { type Option, Segmented } from '../../../ui/Segmented';
import { Switch } from '../../../ui/Switch';
import { sectionAnchor } from '../sections';
import { isClock, MAX_NUDGES_PER_DAY, type Nudges, type NudgeTone, nudgeExamples, rememberLastOn, restoreLastOn, useNudges } from './nudges-store';
import './nudges.css';

const TONES: readonly Option<NudgeTone>[] = [
  { value: 'calm', label: 'هادئة' },
  { value: 'direct', label: 'مباشرة' },
];
// While they are on, one to three a day (V3-09); off is its own switch. A larger limit kept from before (up to
// MAX_NUDGES_PER_DAY) is still offered, so it is shown as chosen and never changed by looking.
const SHOWN_LIMIT = 3;
const limitsUpTo = (current: number): Option<string>[] =>
  Array.from({ length: Math.min(MAX_NUDGES_PER_DAY, Math.max(SHOWN_LIMIT, current)) }, (_, i) => ({ value: String(i + 1), label: fmt.num(i + 1) }));
const DEFAULT_ON_LIMIT = 2;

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
  const { nudges, update, loaded } = useNudges();
  const change = (patch: Partial<Nudges>): void => update({ ...nudges, ...patch });
  const on = nudges.daily_limit > 0;
  // Until the copy of the person in force is read, the nudges are the default (two a day, on), not theirs: the limit
  // they had is neither kept from it nor brought back over it. A change of person starts this again.
  const ready = loaded !== null;
  // the limit they had while on: turning them on again brings it back, also after a reload (kept on this device)
  const lastOn = useRef(DEFAULT_ON_LIMIT);
  if (ready && on) lastOn.current = nudges.daily_limit;
  const onNow = useRef(on);
  onNow.current = on;
  useEffect(() => {
    if (loaded === null) return;
    let live = true;
    // while they are on, the limit in force is the one to bring back; the kept one is for when they are off
    if (!onNow.current) lastOn.current = DEFAULT_ON_LIMIT;
    void restoreLastOn().then((saved) => {
      if (live && saved !== undefined && !onNow.current) lastOn.current = saved;
    });
    return () => {
      live = false;
    };
  }, [loaded]);
  // kept whenever it is in force, so an off that comes from another device still leaves it here
  useEffect(() => {
    if (ready && on) rememberLastOn(nudges.daily_limit);
  }, [ready, on, nudges.daily_limit]);
  const turn = (next: boolean): void => change({ daily_limit: next ? lastOn.current : 0 });
  const titleId = useId();
  const examplesId = useId();
  // a part of the notifications card, with its own link (`?section=nudges` focuses its heading)
  return (
    <section class="nudges" id={sectionAnchor('nudges')} aria-labelledby={titleId}>
      <h3 id={titleId} class="card-title nudges-title">
        تنبيهات ذكية
      </h3>
      <p class="settings-note">كيف تبدو التنبيهات ومتى تصمت. للمعاينة فقط، فلا يُرسل منها شيء بعد.</p>
      <Switch label="تشغيل التنبيهات الذكية" checked={on} onChange={turn} />
      <Segmented label="النبرة" showLabel options={TONES} value={nudges.tone} onChange={(tone) => change({ tone })} />
      {on && (
        <div class="nudges-limit">
          <Segmented
            label="الحد اليومي"
            showLabel
            options={limitsUpTo(nudges.daily_limit)}
            value={String(nudges.daily_limit)}
            onChange={(n) => change({ daily_limit: Number(n) })}
          />
        </div>
      )}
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
