/* Form controls the board does not draw, derived from its segmented pill: the on/off switch and the
   range slider. One of each for every page (before the merge, three pages had their own switch and
   two their own slider). */
import { useId, type ReactNode } from 'react'
import type { Hue } from '@/data/mock'
import { cx, hueClass } from './primitives'

/* ---------- Switch: one on/off choice (role="switch", HIG toggle) ----------
   The whole row is the button, so the label and its hint are part of the target. The track is
   surface-3 with an ink-2 thumb; on, it takes the accent (or the `hue`) and the thumb moves to the
   end side. Space and Enter toggle it (native button). */
export interface SwitchProps {
  label: ReactNode
  checked: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
  /** one quiet line under the label (aria-describedby) */
  hint?: ReactNode
  /** the state as a word beside the track: «مفعّلة» / «متوقفة» (state never by colour alone) */
  stateWord?: boolean
  /** the row as a solid boxed line (surface, hairline, 60px), like the evening's «دقيقة واحدة» */
  boxed?: boolean
  /** the track alone, the label only spoken (a switch inside a list row that already names it) */
  hideLabel?: boolean
  /** the colour of the track when on (default the accent) */
  hue?: Hue
  className?: string
}
export function Switch({ label, checked, onChange, disabled, hint, stateWord, boxed, hideLabel, hue, className }: SwitchProps) {
  const id = useId()
  const track = <span className="sw-track" aria-hidden="true"><i /></span>
  if (hideLabel) {
    return (
      <button type="button" role="switch" aria-checked={checked} aria-label={typeof label === 'string' ? label : undefined} disabled={disabled}
        className={cx('sw solo', hue && 'hued', hueClass(hue), className)} onClick={() => onChange(!checked)}>
        {track}
      </button>
    )
  }
  return (
    <button type="button" role="switch" aria-checked={checked} aria-describedby={hint ? `${id}-h` : undefined} disabled={disabled}
      className={cx('sw', boxed && 'boxed', hue && 'hued', hueClass(hue), className)} onClick={() => onChange(!checked)}>
      <span className="sw-text">
        <span className="sw-label">{label}</span>
        {hint && <span className="sw-hint" id={`${id}-h`}>{hint}</span>}
      </span>
      {stateWord && <span className="sw-word">{checked ? 'مفعّلة' : 'متوقفة'}</span>}
      {track}
    </button>
  )
}

/* ---------- Slider: a range with a handle, filled from the start side (right) ----------
   `value: null` is an honest «unset»: no handle and no fill until a choice is made (the evening's
   scales, ع5); a pointer down on an unset slider sets it. */
export interface SliderProps {
  label: string
  value: number | null
  min: number
  max: number
  step?: number
  onChange: (v: number) => void
  /** the spoken and shown value: «5 دقائق», «7 من 10» */
  valueText: (v: number) => string
  /** what is shown beside the label (default: valueText in bold); an unset slider shows `unsetText` */
  display?: ReactNode
  unsetText?: string
  /** «مسح»: clears an unset-able slider back to null */
  onClear?: () => void
  /** the words (or numbers) under the two ends: [start (min, right), end (max, left)] */
  ends?: [ReactNode, ReactNode]
  hue?: Hue
  disabled?: boolean
  className?: string
}
export function Slider({ label, value, min, max, step = 1, onChange, valueText, display, unsetText = 'لم يُحدَّد', onClear, ends, hue = 'bre', disabled, className }: SliderProps) {
  const id = useId()
  const unset = value === null
  const v = value ?? Math.round((min + max) / 2)
  const pct = unset ? 0 : ((v - min) / (max - min)) * 100
  return (
    <div className={cx('sld', unset && 'unset', hueClass(hue), className)}>
      <div className="sld-h">
        <label htmlFor={id}>{label}</label>
        {unset ? <span className="sld-unset">{unsetText}</span> : <output htmlFor={id} className="sld-v">{display ?? valueText(v)}</output>}
        {!unset && onClear && <button type="button" className="btn quiet sm sld-clear" onClick={onClear} aria-label={`مسح: ${label}`}>مسح</button>}
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={v}
        disabled={disabled}
        aria-valuetext={unset ? unsetText : valueText(v)}
        style={{ ['--p' as string]: `${pct}%` }}
        onChange={(e) => onChange(Number(e.currentTarget.value))}
        onPointerDown={(e) => { if (unset) onChange(Number((e.currentTarget as HTMLInputElement).value)) }}
      />
      {ends && <div className="sld-ends" aria-hidden="true"><span>{ends[0]}</span><span>{ends[1]}</span></div>}
    </div>
  )
}

/** Arabic words for a count of minutes: «دقيقة واحدة»، «دقيقتان»، «5 دقائق»، «15 دقيقة». */
export function minutesWord(n: number) {
  return n === 1 ? 'دقيقة واحدة' : n === 2 ? 'دقيقتان' : n >= 3 && n <= 10 ? `${n} دقائق` : `${n} دقيقة`
}

/** The length of a session in whole minutes (the breath length 1–10). */
export function MinutesSlider({ value, min, max, onChange, label, disabled, hue = 'bre' }: { value: number; min: number; max: number; onChange: (n: number) => void; label: string; disabled?: boolean; hue?: Hue }) {
  return (
    <Slider label={label} value={value} min={min} max={max} onChange={onChange} disabled={disabled} hue={hue} valueText={minutesWord}
      ends={[<span className="n">{min}</span>, <span className="n">{max}</span>]} />
  )
}
