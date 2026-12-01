/* Building blocks: card, tile, buttons, badge, chips, fields, disclosure, steps, group header,
   banners, skeletons, stat numbers. Every colour comes from tokens through classes in ui.css. */
import { useId, useRef, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode, type TextareaHTMLAttributes, type InputHTMLAttributes, type CSSProperties } from 'react'
import { NumberTicker } from '@/components/ui/number-ticker'
import { OUTCOMES, type Hue, type IconName } from '@/data/mock'
import { hrefOf } from '@/router/router'
import { Icon } from './Icon'
import { MONTHS } from './words'
import { useReducedMotion } from './hooks'

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')
/** The class that sets --h and --hs for a data hue: t-hab, t-foc, t-moo, t-bre, t-late, t-ink. */
export const hueClass = (h?: Hue) => (h ? `t-${h}` : '')

/* ---------- Card ---------- */
export interface CardProps {
  children: ReactNode
  className?: string
  /** 'normal' padding 18 · 'tight' 14/16 · 'flush' none */
  pad?: 'normal' | 'tight' | 'flush'
  /** a hue for --h/--hs inside (charts, stats) */
  hue?: Hue
  as?: 'div' | 'section' | 'article'
  /** makes the whole card a link (hover lifts to surface-2) */
  to?: string
  style?: CSSProperties
  'aria-labelledby'?: string
  'aria-label'?: string
}
/** The solid content container: radius 26, hairline, light line on top. Never glass. */
export function Card({ children, className, pad = 'normal', hue, as = 'div', to, ...rest }: CardProps) {
  const cls = cx('card', pad === 'tight' && 'tight', pad === 'flush' && 'flush', hueClass(hue), className)
  if (to) return <a href={hrefOf(to)} className={cls} {...rest}>{children}</a>
  const T = as
  return <T className={cls} {...rest}>{children}</T>
}

export interface CardHeaderProps {
  title: ReactNode
  sub?: ReactNode
  icon?: IconName
  hue?: Hue
  /** heading level of the title (default 3) */
  level?: 2 | 3 | 4
  /** shows a forward chevron (the whole card is a link) */
  chevron?: boolean
  /** anything at the end: a badge, a quiet button */
  end?: ReactNode
  id?: string
  className?: string
}
/** Tile + title + sub line + end slot (d.html .card-h). */
export function CardHeader({ title, sub, icon, hue, level = 3, chevron, end, id, className }: CardHeaderProps) {
  const H = `h${level}` as 'h3'
  return (
    <div className={cx('card-h', className)}>
      {icon && <Tile icon={icon} hue={hue} />}
      <div className="grow">
        <H id={id}>{title}</H>
        {sub && <span className="sub">{sub}</span>}
      </div>
      {end}
      {chevron && <Icon name="chev" className="chev" />}
    </div>
  )
}

/** The small coloured square holding an icon (32, radius 10; `round` 40 circle). */
export function Tile({ icon, hue, round }: { icon: IconName; hue?: Hue; round?: boolean }) {
  return (
    <span className={cx('tile', round && 'round', hueClass(hue))}>
      <Icon name={icon} />
    </span>
  )
}

/* ---------- Buttons: four ranks (م7) ---------- */
export type ButtonVariant = 'primary' | 'tonal' | 'quiet' | 'danger'
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: 'l' | 'm'
  icon?: IconName
  /** full width */
  wide?: boolean
  /** shows a spinner and aria-busy; the label stays */
  loading?: boolean
  /** a hash route: renders a link styled as the button */
  to?: string
}
/** primary: the ONE prominent action of a screen (mint fill) · tonal: secondary · quiet: text action ·
 *  danger: destructive, never shaped like save. Disabled differs from unselected and states its reason
 *  once nearby (use <Why>). */
export function Button({ variant = 'tonal', size, icon, wide, loading, to, children, className, disabled, ...rest }: ButtonProps) {
  const cls = cx('btn', variant, size === 'm' && 'sm', wide && 'wide', className)
  const inner = (
    <>
      {loading ? <span className="spin" aria-hidden="true" /> : icon && <Icon name={icon} size={size === 'm' ? 's' : 'm'} />}
      {children}
    </>
  )
  if (to && !disabled) {
    // a link styled as the button: it keeps onClick, aria-*, id, title and data-* (06-review م2);
    // the button-only attributes (type, form, name, value) have no meaning on a link
    const { type: _t, form: _f, formAction: _fa, formEncType: _fe, formMethod: _fm, formNoValidate: _fn, formTarget: _ft, name: _n, value: _v, ...linkProps } = rest
    void _t; void _f; void _fa; void _fe; void _fm; void _fn; void _ft; void _n; void _v
    return <a href={hrefOf(to)} className={cls} {...(linkProps as AnchorHTMLAttributes<HTMLAnchorElement>)}>{inner}</a>
  }
  return (
    <button type="button" className={cls} disabled={disabled} aria-busy={loading || undefined} {...rest}>
      {inner}
    </button>
  )
}

/** The one sentence that says why something is disabled, said once. */
export function Why({ children }: { children: ReactNode }) {
  return <p className="why">{children}</p>
}

/** A 44×44 icon-only button. `label` is required: it is the accessible name. */
export function IconButton({ icon, label, onClick, to, disabled, className }: { icon: IconName; label: string; onClick?: () => void; to?: string; disabled?: boolean; className?: string }) {
  if (to) return <a href={hrefOf(to)} className={cx('icbtn', className)} aria-label={label}><Icon name={icon} /></a>
  return (
    <button type="button" className={cx('icbtn', className)} aria-label={label} onClick={onClick} disabled={disabled}>
      <Icon name={icon} />
    </button>
  )
}

/* ---------- Small things ---------- */
export function Badge({ children, tone, hue }: { children: ReactNode; tone?: 'solid' | 'late' | 'hue'; hue?: Hue }) {
  return <span className={cx('badge', tone, hueClass(hue))}>{children}</span>
}
export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>
}
/** The name of a big goal (W8: no fixed codes like «O3» are shown any more: the id stays internal, the
 *  user's own words are what is read). Pass the id; it shows the title, isolated as one unit. */
export function Code({ children }: { children: ReactNode }) {
  const title = typeof children === 'string' ? OUTCOMES.find((o) => o.code === children)?.title : undefined
  return <bdi className="code">{title ?? children}</bdi>
}
/** A number in Nunito, tabular. */
export function Num({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx('n', className)}>{children}</span>
}
export function NowTag({ children = 'الآن' }: { children?: ReactNode }) {
  return <span className="now-tag">{children}</span>
}
export function Dot({ hue }: { hue?: Hue }) {
  return <span className={cx('dot', hueClass(hue))} aria-hidden="true" />
}

/** The header of a group of rows: bold name, then quiet notes (d.html .grp-h). */
export function GroupHeader({ title, children, level = 3, id }: { title: ReactNode; children?: ReactNode; level?: 2 | 3; id?: string }) {
  const H = `h${level}` as 'h3'
  return (
    <div className="grp-h">
      <H id={id}>{title}</H>
      {children}
    </div>
  )
}

/* ---------- Chips: one tool for every multi-choice ---------- */
export function Chips({ label, children }: { label: string; children: ReactNode }) {
  return <div className="chips" role="group" aria-label={label}>{children}</div>
}
/** `label` (optional) is the spoken name when the visible word repeats in several groups on one page
 *  («اثنين، تذكير الصباح»); it must start with the visible word. */
export function Chip({ on, onClick, children, disabled, label }: { on?: boolean; onClick?: () => void; children: ReactNode; disabled?: boolean; label?: string }) {
  return (
    <button type="button" className={cx('chip', on && 'on')} aria-pressed={!!on} aria-label={label} onClick={onClick} disabled={disabled}>
      {children}
    </button>
  )
}

/* ---------- Fields ---------- */
interface FieldBase { label: string; hint?: ReactNode; error?: string }
/** A labelled multi-line field. The label is visible, the error is said in words. */
export function TextArea({ label, hint, error, id, ...rest }: FieldBase & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const auto = useId()
  const fid = id ?? auto
  return (
    <div>
      <label className="field-l" htmlFor={fid}>{label}</label>
      <textarea id={fid} className="field" aria-invalid={error ? true : undefined} aria-describedby={error ? `${fid}-e` : hint ? `${fid}-h` : undefined} {...rest} />
      {hint && !error && <span className="field-hint" id={`${fid}-h`}>{hint}</span>}
      {error && <span className="field-err" id={`${fid}-e`}><Icon name="alert" size="xs" />{error}</span>}
    </div>
  )
}
export function TextField({ label, hint, error, id, ...rest }: FieldBase & InputHTMLAttributes<HTMLInputElement>) {
  const auto = useId()
  const fid = id ?? auto
  return (
    <div>
      <label className="field-l" htmlFor={fid}>{label}</label>
      <input id={fid} className="field" aria-invalid={error ? true : undefined} aria-describedby={error ? `${fid}-e` : hint ? `${fid}-h` : undefined} {...rest} />
      {hint && !error && <span className="field-hint" id={`${fid}-h`}>{hint}</span>}
      {error && <span className="field-err" id={`${fid}-e`}><Icon name="alert" size="xs" />{error}</span>}
    </div>
  )
}

/** A date in the app's words («15 نوفمبر 2026») on a field-styled button that opens the system date picker,
 *  instead of the native field that shows «11/15/2026» in the US order (gate B). One Tab stop, 44 high.
 *  The native input stays under the button, out of the tab order, only to host the picker. */
export function DateField({ label, hint, error, id, value, onChange, min, max, disabled, words, empty = 'بلا تاريخ' }: FieldBase & { id?: string; value?: string; onChange: (iso: string) => void; min?: string; max?: string; disabled?: boolean; words?: string; empty?: string }) {
  const auto = useId()
  const fid = id ?? auto
  const input = useRef<HTMLInputElement>(null)
  const text = value ? words ?? `${+value.slice(8, 10)} ${MONTHS[+value.slice(5, 7) - 1]} ${value.slice(0, 4)}` : empty
  const open = () => {
    const el = input.current
    if (!el) return
    try { el.showPicker() } catch { el.focus(); el.click() }
  }
  return (
    <div className="datef">
      <span className="field-l" id={`${fid}-l`}>{label}</span>
      <button type="button" id={fid} className="field datef-btn" disabled={disabled} aria-labelledby={`${fid}-l`} aria-describedby={`${fid}-v${error ? ` ${fid}-e` : hint ? ` ${fid}-h` : ''}`} aria-invalid={error ? true : undefined} aria-haspopup="dialog" onClick={open}>
        <Icon name="cal" size="s" />
        <span id={`${fid}-v`} className="n">{text}</span>
      </button>
      <input ref={input} className="datef-in" type="date" tabIndex={-1} aria-hidden="true" value={value ?? ''} min={min} max={max} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
      {hint && !error && <span className="field-hint" id={`${fid}-h`}>{hint}</span>}
      {error && <span className="field-err" id={`${fid}-e`}><Icon name="alert" size="xs" />{error}</span>}
    </div>
  )
}

/** Optional content, folded: a native <details>. «دقيقة واحدة» is one. */
export function Disclosure({ summary, note, children, defaultOpen, icon = 'down' }: { summary: ReactNode; note?: ReactNode; children: ReactNode; defaultOpen?: boolean; icon?: IconName }) {
  return (
    <details className="disc" open={defaultOpen}>
      <summary>
        <Icon name={icon} className="tw" />
        <span className="grow">{summary}</span>
        {note && <small>{note}</small>}
      </summary>
      <div className="disc-body">{children}</div>
    </details>
  )
}

/** A short ritual's progress: «الخطوة 1 من 3». */
export function Steps({ total, done, label }: { total: number; done: number; label?: string }) {
  return (
    <div className="steps" role="img" aria-label={label ?? `الخطوة ${done} من ${total}`}>
      {Array.from({ length: total }, (_, i) => <i key={i} className={i < done ? 'd' : ''} />)}
    </div>
  )
}

/* ---------- Banners and skeletons ---------- */
/** A line inside the affected card: error (with retry), offline (with its effect), or info. */
export function Banner({ tone, icon, children, action }: { tone: 'err' | 'off' | 'info'; icon?: IconName; children: ReactNode; action?: ReactNode }) {
  const ic: IconName = icon ?? (tone === 'err' ? 'alert' : tone === 'off' ? 'cloud-off' : 'info')
  return (
    <div className={cx('banner', tone)} role={tone === 'err' ? 'alert' : 'status'}>
      <Icon name={ic} size="s" />
      <span className="grow">{children}</span>
      {action}
    </div>
  )
}
/** The corner of a skeleton, from the radius tokens: card 26 · row 20 · field 18 · item 16 · line 14
 *  (default) · pill · round. A skeleton takes the shape of what it stands for, never a literal radius. */
export type SkeletonShape = 'card' | 'row' | 'field' | 'item' | 'line' | 'pill' | 'round'
/** A placeholder in the shape of the content it stands for. `card` draws it on the card surface. */
export function Skeleton({ w, h = 14, round, card, shape, style }: { w?: number | string; h?: number | string; round?: boolean; card?: boolean; shape?: SkeletonShape; style?: CSSProperties }) {
  const sh = shape ?? (round ? 'round' : card ? 'card' : 'line')
  return <span className={cx('skel', `sk-${sh}`, card && 'card')} style={{ width: w ?? '100%', height: h, ...style }} aria-hidden="true" />
}

/* ---------- Big numbers ---------- */
export interface StatNumberProps {
  value: number
  /** «%» or « يوماً»: rendered small after the number */
  unit?: string
  label: string
  hue?: Hue
  decimals?: number
  /** counts up once on first view (Magic UI number-ticker); still under reduced motion */
  animate?: boolean
  align?: 'center' | 'start'
  size?: 'm' | 'xl'
}
/** One hero number with its unit and its sentence (م5). */
export function StatNumber({ value, unit, label, hue, decimals = 0, animate = true, align = 'center', size = 'm' }: StatNumberProps) {
  const reduce = useReducedMotion()
  // a unit in words agrees with the final number only («5 أيام» but «12 يوماً»): no count-up through
  // numbers it would not agree with
  const wordUnit = !!unit && /[؀-ۿ]/.test(unit)
  return (
    <div className={cx('statnum', align === 'start' && 'start', size === 'xl' && 'xl', hueClass(hue))}>
      <span className="n">
        {animate && !reduce && !wordUnit ? <NumberTicker value={value} decimalPlaces={decimals} className="n-tick" /> : value.toFixed(decimals)}
        {unit && <small>{unit}</small>}
      </span>
      <span className="lab">{label}</span>
    </div>
  )
}
/** A row of up to four stat numbers. */
export function Stats({ children, cols = 4 }: { children: ReactNode; cols?: number }) {
  return <div className="stats" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>{children}</div>
}
