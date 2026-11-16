/* The five faces of the mood scale, and the breathing orb with its method rows. */
import { useId, type ReactNode } from 'react'
import type { BreathMethod } from '@/data/mock'
import { MOOD_WORDS } from '@/data/mock'
import { Icon } from './Icon'
import { cx } from './primitives'

/** Shared gradients of the faces: rendered once by the shell (<FaceDefs/>). */
export function FaceDefs() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true" focusable="false">
      <defs>
        {[1, 2, 3, 4, 5].map((i) => (
          <radialGradient key={i} id={`fg${i}`} cx="36%" cy="28%" r="80%">
            <stop offset="0" style={{ stopColor: `var(--f${i}-hi)` }} />
            <stop offset="1" style={{ stopColor: `var(--f${i})` }} />
          </radialGradient>
        ))}
      </defs>
    </svg>
  )
}

/** One face, 1 (hard) to 5 (great). Shapes differ as well as colours, so the scale reads without colour. */
export function Face({ level }: { level: 1 | 2 | 3 | 4 | 5 }) {
  const ink = { fill: 'var(--face-ink)' }
  const shine = <ellipse cx="25" cy={level <= 2 ? 18 : 17} rx="9" ry="4.5" style={{ fill: 'var(--face-shine)' }} />
  const eyes = (y: number) => <g style={ink}><circle cx="24.5" cy={y} r="3" /><circle cx="39.5" cy={y} r="3" /></g>
  const stroke = { fill: 'none', stroke: 'var(--face-ink)' } as const
  switch (level) {
    case 1: return <svg viewBox="0 0 64 64" aria-hidden="true"><path d="M32 7c13 0 23 9.5 23 23.5C55 46 45 57 32 57S9 46 9 30.5C9 16.5 19 7 32 7z" fill="url(#fg1)" />{shine}{eyes(32)}<path d="M23.5 45.5c5-5 12-5 17 0" style={stroke} strokeWidth="3" strokeLinecap="round" /></svg>
    case 2: return <svg viewBox="0 0 64 64" aria-hidden="true"><rect x="8" y="8" width="48" height="48" rx="20" transform="rotate(10 32 32)" fill="url(#fg2)" />{shine}{eyes(31)}<path d="M24.5 43.5c4.5-3 10.5-3 15 0" style={stroke} strokeWidth="3" strokeLinecap="round" /></svg>
    case 3: return <svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="25" fill="url(#fg3)" />{shine}{eyes(30)}<path d="M25 42h14" style={stroke} strokeWidth="3" strokeLinecap="round" /></svg>
    case 4: return <svg viewBox="0 0 64 64" aria-hidden="true"><rect x="7" y="7" width="50" height="50" rx="22" transform="rotate(-8 32 32)" fill="url(#fg4)" />{shine}{eyes(29)}<path d="M24 39.5c4.5 4.5 11.5 4.5 16 0" style={stroke} strokeWidth="3" strokeLinecap="round" /></svg>
    default: return <svg viewBox="0 0 64 64" aria-hidden="true"><rect x="7" y="7" width="50" height="50" rx="17" fill="url(#fg5)" />{shine}{eyes(28)}<path d="M22 37.5c5 7.5 15 7.5 20 0z" style={{ fill: 'var(--face-ink)', stroke: 'var(--face-ink)' }} strokeWidth="2.5" strokeLinejoin="round" /></svg>
  }
}

/** The mood scale 1–5 as a radio group of faces. The two ends are named in words, the middle in
 *  numbers (d.html). Arrow keys move the choice. */
export function MoodFaces({ value, onChange, label = 'المزاج من 1 إلى 5', size = 'l', disabled }: { value: number | null; onChange?: (v: number) => void; label?: string; size?: 's' | 'l'; disabled?: boolean }) {
  const name = useId()
  // from «not chosen», the first arrow chooses 1 (it jumped from 3 to 4); Home is 1, End is 5 (C14)
  const go = (next: number) => {
    onChange?.(next)
    requestAnimationFrame(() => document.getElementById(`${name}-${next}`)?.focus())
  }
  const move = (dir: number) => go(value == null ? 1 : Math.max(1, Math.min(5, value + dir)))
  return (
    <div className="faces" role="radiogroup" aria-label={label}>
      {[1, 2, 3, 4, 5].map((lv) => {
        const word = MOOD_WORDS[lv - 1]
        const on = value === lv
        return (
          <button
            key={lv}
            id={`${name}-${lv}`}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={lv === 1 ? '1، صعب' : lv === 5 ? '5، رائع' : String(lv)}
            tabIndex={on || (value == null && lv === 1) ? 0 : -1}
            className={cx('face', size === 's' && 'sm')}
            disabled={disabled}
            onClick={() => onChange?.(lv)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); move(1) } // RTL: left is forward
              if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); move(-1) }
              if (e.key === 'Home') { e.preventDefault(); go(1) }
              if (e.key === 'End') { e.preventDefault(); go(5) }
            }}
          >
            <Face level={lv as 1 | 2 | 3 | 4 | 5} />
            <span className={lv === 1 || lv === 5 ? '' : 'n'}>{word}</span>
          </button>
        )
      })}
    </div>
  )
}

/** The breathing orb. `live` makes it grow with the inhale and shrink with the exhale at the method's
 *  ratio; it stands still under reduced motion. */
export function BreathOrb({ live, method, big, label }: { live?: boolean; method?: Pick<BreathMethod, 'inhale' | 'exhale' | 'perMinute'>; big?: boolean; label?: string }) {
  const id = useId().replace(/[:«»]/g, '')
  let style: ReactNode = null
  let vars: React.CSSProperties = {}
  if (method) {
    const cycle = 60 / method.perMinute
    const inPct = Math.round((method.inhale / (method.inhale + method.exhale)) * 100)
    const anim = `orb-${id}`
    style = <style>{`@keyframes ${anim}{0%{transform:scale(.8)}${inPct}%{transform:scale(1)}100%{transform:scale(.8)}}`}</style>
    vars = { ['--orb-cycle' as string]: `${cycle}s`, animationName: undefined }
    ;(vars as Record<string, string>)['--orb-anim'] = anim
  }
  const anim = method ? `orb-${id}` : 'breathe'
  return (
    <div className={cx('orb', live && 'live', big && 'big')} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} style={vars}>
      {style}
      <i className="g" />
      <i className="p1" />
      <i className="p2" style={live ? { animationName: anim } : undefined} />
      <i className="p3" style={live ? { animationName: anim } : undefined} />
    </div>
  )
}

/** A breathing method (or any choice in a list): a large icon, the name, its rhythm. Radio when
 *  `onSelect` is given. `extra` follows the name (a «مقترح» mark); `details` replaces the one note
 *  line with several (the breathing page's method card: when, rhythm, length, evidence, caution), and
 *  then the name is the row's label and the lines its description. */
export function PatternRow({ method, selected, onSelect, extra, details, className }: { method: BreathMethod; selected?: boolean; onSelect?: () => void; extra?: ReactNode; details?: ReactNode; className?: string }) {
  const id = useId()
  const body = (
    <>
      <Icon name={method.icon} size="l" />
      <span>
        <b id={`${id}-t`}>{method.title}{extra}</b>
        {details ? <span id={`${id}-d`} className="prow-lines">{details}</span> : <small>{method.note}</small>}
      </span>
      <Icon name={selected ? 'check' : 'chev'} className="chev" />
    </>
  )
  const named = details ? { 'aria-labelledby': `${id}-t`, 'aria-describedby': `${id}-d` } : {}
  // a radio group is ONE Tab stop: the chosen row takes the Tab, the arrows move and choose (C5)
  const onKey = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const dir = e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowRight' ? -1 : 0
    if (!dir) return
    const group = e.currentTarget.closest('[role="radiogroup"]')
    const all = group ? [...group.querySelectorAll<HTMLButtonElement>('button[role="radio"]:not(:disabled)')] : []
    const i = all.indexOf(e.currentTarget)
    const next = all[(i + dir + all.length) % all.length]
    if (!next || next === e.currentTarget) return
    e.preventDefault()
    e.stopPropagation() // a page's own group handler would move twice
    next.focus()
    next.click()
  }
  return onSelect ? (
    <button type="button" role="radio" aria-checked={!!selected} tabIndex={selected ? 0 : -1} data-pattern={method.id} className={cx('prow', !!details && 'detailed', selected && 'on', className)} onClick={onSelect} onKeyDown={onKey} {...named}>{body}</button>
  ) : (
    <div className={cx('prow', !!details && 'detailed', selected && 'on', className)}>{body}</div>
  )
}
