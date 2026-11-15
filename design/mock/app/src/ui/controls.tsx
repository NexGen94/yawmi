/* Form controls the board does not draw, derived from its segmented pill: the on/off switch and the
   range slider. One of each for every page (before the merge, three pages had their own switch and
   two their own slider). */
import { useId, type ReactNode, type SelectHTMLAttributes } from 'react'
import type { Hue } from '@/data/mock'
import { Icon } from './Icon'
import { cx, hueClass } from './primitives'
import { minutesWord } from './words'

/* ---------- Switch: one on/off choice (role="switch", HIG toggle) ----------
   The whole row is the button, so the label and its hint are part of the target. The track is
   surface-3 with an ink-2 thumb; on, it takes the accent (or the `hue`) and the thumb moves to the
   end side. Space and Enter toggle it (native button). */
export interface SwitchProps {
  /** the visible label. With `hideLabel` it must be a string: it becomes the spoken name */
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
  /** the track alone, the label only spoken (a switch inside a list row that already names it);
   *  then `label` must be a plain string */
  hideLabel?: boolean
  /** the colour of the track when on (default the accent) */
  hue?: Hue
  className?: string
}
export function Switch(props: SwitchProps & ({ hideLabel?: false } | { hideLabel: true; label: string })) {
  const { label, checked, onChange, disabled, hint, stateWord, boxed, hideLabel, hue, className } = props
  const id = useId()
  const track = <span className="sw-track" aria-hidden="true"><i /></span>
  if (hideLabel) {
    // the name is the label alone; the state is said by aria-checked, never in the name (06-review B5, م3)
    return (
      <button type="button" role="switch" aria-checked={checked} aria-label={label as string} disabled={disabled}
        className={cx('sw solo', hue && 'hued', hueClass(hue), className)} onClick={() => onChange(!checked)}>
        {track}
      </button>
    )
  }
  return (
    // the name is the label; the hint is the description (inside the row, it would join the name)
    <button type="button" role="switch" aria-checked={checked} aria-label={typeof label === 'string' ? label : undefined} aria-describedby={hint ? `${id}-h` : undefined} disabled={disabled}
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


/** The length of a session in whole minutes (the breath length 1–10). */
export function MinutesSlider({ value, min, max, onChange, label, disabled, hue = 'bre' }: { value: number; min: number; max: number; onChange: (n: number) => void; label: string; disabled?: boolean; hue?: Hue }) {
  return (
    <Slider label={label} value={value} min={min} max={max} onChange={onChange} disabled={disabled} hue={hue} valueText={minutesWord}
      ends={[<span className="n">{min}</span>, <span className="n">{max}</span>]} />
  )
}

/* ---------- Select: one native choice list, dressed as a field (one style for every page) ----------
   The chevron sits at the end side; the list is the system's own (no custom popup), so it works with
   the keyboard, a screen reader and the phone's picker. (06-review م10: three pages had three styles.) */
export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'children'> {
  label: ReactNode
  /** a quiet word after the label: «اختياري» */
  optional?: ReactNode
  hint?: ReactNode
  children: ReactNode
}
export function Select({ label, optional, hint, id, className, children, ...rest }: SelectProps) {
  const auto = useId()
  const fid = id ?? auto
  return (
    <div>
      <label className="field-l" htmlFor={fid}>{label}{optional && <span className="field-opt"> {optional}</span>}</label>
      <div className="selwrap">
        <select id={fid} className={cx('field select', className)} aria-describedby={hint ? `${fid}-h` : undefined} {...rest}>{children}</select>
        <Icon name="down" size="s" />
      </div>
      {hint && <span className="field-hint" id={`${fid}-h`}>{hint}</span>}
    </div>
  )
}

/* ---------- SaveDock: the sticky glass save panel (the board's «إغلاق اليوم» over the tab bar) ----------
   ONE component for the day's save and the habit editor's save (06-review م8): radius --r-panel, the
   board's padding, `data-dock` so the shell lifts the toast above it and keeps a focused field clear
   of it (scroll padding, 06-review A2). On a phone it sits above the tab bar; on a desk at the bottom. */
export function SaveDock({ label, line, children, className }: { label: string; line?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cx('savedock glass', className)} role="group" aria-label={label} data-dock="">
      {children}
      {line !== undefined && <div className="savedock-line" aria-live="polite">{line}</div>}
    </div>
  )
}

/* ---------- CheckMark: the ONE «done» mark (a circle in the hue, filled with a check when done) ----------
   The habit row's check, a milestone's and a task's (06-review م11: three shapes before). `size` m is
   the row's 34 circle in a 44 target, s is 28 in a 44 target. As a button it is the target itself. */
export function CheckMark({ done, size = 'm', hue, label, onClick, disabled }: { done: boolean; size?: 's' | 'm'; hue?: import('@/data/mock').Hue; label?: string; onClick?: () => void; disabled?: boolean }) {
  const mark = <span className={cx('tick', size === 's' && 's', done && 'on')} aria-hidden="true"><Icon name="check" /></span>
  if (!onClick) return <span className={cx('tickbox', hueClass(hue))} aria-hidden="true">{mark}</span>
  return (
    <button type="button" className={cx('tickbox', hueClass(hue))} aria-pressed={done} aria-label={label} onClick={onClick} disabled={disabled}>
      {mark}
    </button>
  )
}
