import { useRef, useState } from 'preact/hooks';

import { clampCustom, CUSTOM_MAX, CUSTOM_MIN, CUSTOM_STEP, PRESET_MINUTES, type FocusPlanOut } from '../../focus/calc';
import { rememberChoice, rememberCustom } from '../../focus/custom';
import { fmt } from '../../lib/format';
import { Field } from '../../ui/Field';
import { Segmented } from '../../ui/Segmented';

export interface PresetButtonsProps {
  /** The minutes now chosen. A plan with other minutes leaves the three unselected, and «مخصص» chosen. */
  minutes: number;
  /** The minutes are the person's own custom value (the one this device remembers): «مخصص» is chosen even when they
   *  are one of the three. */
  custom?: boolean;
  onMinutes(minutes: number): void;
  /** The favourite plans (`favorite` and active): each one starts a session with one tap. */
  favorites: FocusPlanOut[];
  onStartPlan(plan: FocusPlanOut): void;
  /** Another session runs: the favourites offer no start. */
  disabled?: boolean;
}

const minutesLabel = (n: number): string => fmt.count(n, 'minute');

const CUSTOM = 'custom';
const isPreset = (n: number): boolean => (PRESET_MINUTES as readonly number[]).includes(n);

/** The three durations (a preference, not a rule), a fourth of the person's own from 5 to 180
 *  minutes, and the favourite combinations (design 4). A plan keeps its own minutes: they are shown
 *  in the field as they are, not cut. */
export function PresetButtons({ minutes, custom: own = false, onMinutes, favorites, onStartPlan, disabled = false }: PresetButtonsProps) {
  // «مخصص» was pressed, or a custom value was typed or stepped (it may land on one of the three, 45 + 5 = 50): the
  // segment is the person's choice, not the number.
  // It holds for the minutes it was made on: a change that is not from here (a plan, the saved custom value) is a new
  // choice, and the segment follows the minutes again. Kept with its minutes, not reset by an effect, which may run
  // only after the next tap.
  const [armedAt, setArmedAt] = useState<number | null>(null);
  const custom = armedAt === minutes || own || !isPreset(minutes);

  // The text of the field while it is typed: «4» on the way to «40» is not cut to 5 meanwhile. Null
  // when nothing is being typed: the field shows the minutes.
  const [draft, setDraft] = useState<string | null>(null);
  // Something was typed since the last commit. Leaving a field that was only looked at commits nothing.
  const typed = useRef(false);

  const hand = (n: number): void => {
    onMinutes(n);
  };
  // `change` only fires when the text differs from what the field had (a person edited it); `focusout`
  // fires on every blur, so it commits only what was typed and not yet committed.
  const commit = (event: Event, force: boolean): void => {
    if (!force && !typed.current) return;
    typed.current = false;
    const input = event.target as HTMLInputElement;
    const n = clampCustom(Number(fmt.latin(input.value.trim()) || Number.NaN));
    // The screen shows the kept number even when the state would not change (an emptied field).
    input.value = String(n);
    setDraft(null);
    setArmedAt(n);
    hand(n);
    rememberCustom(n);
    rememberChoice({ kind: 'custom', minutes: n });
  };
  // «−5» and «+5» beside the field (V3-09): a step of the limits, kept like a typed value.
  const step = (by: number): void => {
    const n = clampCustom(minutes + by);
    setDraft(null);
    typed.current = false;
    setArmedAt(n);
    hand(n);
    rememberCustom(n);
    rememberChoice({ kind: 'custom', minutes: n });
  };
  const choose = (value: string): void => {
    // every pick keeps its kind, so the page opens on the last one: a preset picked after a custom value is the preset
    if (value === CUSTOM) {
      setArmedAt(minutes);
      rememberChoice({ kind: 'custom', minutes });
      return;
    }
    setArmedAt(null);
    hand(Number(value));
    rememberChoice({ kind: 'preset', minutes: Number(value) });
  };

  const options = [...PRESET_MINUTES.map((n) => ({ value: String(n), label: minutesLabel(n) })), { value: CUSTOM, label: 'مخصص' }];
  const chosen = custom ? CUSTOM : String(minutes);
  return (
    <div class="focus-presets">
      <Segmented<string> label="المدة" options={options} value={chosen} onChange={choose} />
      {custom && (
        // `change` and `focusout` bubble from the input: a value is cut to the limits when it is committed
        // or when the field is left, not on every key.
        <div class="focus-custom" onChange={(event) => commit(event, true)} onFocusOut={(event) => commit(event, false)}>
          <Field
            label="دقائق"
            type="number"
            inputMode="numeric"
            value={draft ?? String(minutes)}
            min={CUSTOM_MIN}
            max={CUSTOM_MAX}
            step={CUSTOM_STEP}
            hint={`من ${fmt.num(CUSTOM_MIN)} إلى ${fmt.num(CUSTOM_MAX)} دقيقة`}
            onInput={(text) => {
              typed.current = true;
              setDraft(text);
            }}
          />
          <div class="focus-stepper">
            <button type="button" class="btn" aria-label="إنقاص 5 دقائق" disabled={minutes <= CUSTOM_MIN} onClick={() => step(-CUSTOM_STEP)}>
              −
            </button>
            <button type="button" class="btn" aria-label="زيادة 5 دقائق" disabled={minutes >= CUSTOM_MAX} onClick={() => step(CUSTOM_STEP)}>
              +
            </button>
          </div>
        </div>
      )}
      <p class="focus-note">المدد الثلاث تفضيل، لا قاعدة</p>
      {favorites.length > 0 && (
        <fieldset class="focus-favorites" aria-label="التركيبات المفضلة">
          {favorites.map((plan) => (
            <button key={plan.id} type="button" class="chip" disabled={disabled} onClick={() => onStartPlan(plan)}>
              <bdi>{plan.title_ar}</bdi>
              {` · ${minutesLabel(plan.minutes)}`}
            </button>
          ))}
        </fieldset>
      )}
    </div>
  );
}
