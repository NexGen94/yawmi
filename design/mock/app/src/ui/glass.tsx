/* Glass is for the floating navigation and control layer only: round header buttons, the capsule of
   round buttons, the toast, sheets and drawers (plus the shell's tab bar, round button, rail and side
   panel). Cards are never glass. Every glass surface falls back to solid (no backdrop-filter,
   reduced transparency, more contrast, or the mock's «الزجاج: مصمت»). */
import type { ReactNode } from 'react'
import type { IconName } from '@/data/mock'
import { actions, useStore } from '@/data/store'
import { hrefOf } from '@/router/router'
import { Icon } from './Icon'
import { cx } from './primitives'

/** A 48 round glass button for headers: back, close, share, info. `label` is its accessible name. */
export function GlassButton({ icon, label, onClick, to, className, pressed }: { icon: IconName; label: string; onClick?: () => void; to?: string; className?: string; /** a toggle: its state (aria-pressed) */ pressed?: boolean }) {
  if (to) return <a href={hrefOf(to)} className={cx('gbtn glass', className)} aria-label={label}><Icon name={icon} /></a>
  return <button type="button" className={cx('gbtn glass', className)} aria-label={label} aria-pressed={pressed} onClick={onClick}><Icon name={icon} /></button>
}

/** Two or three round glass buttons joined in one capsule. */
export function GlassCapsule({ items }: { items: { icon: IconName; label: string; onClick?: () => void; to?: string }[] }) {
  return (
    <div className="gcap glass">
      {items.map((it) =>
        it.to ? (
          <a key={it.label} href={hrefOf(it.to)} aria-label={it.label}><Icon name={it.icon} /></a>
        ) : (
          <button key={it.label} type="button" aria-label={it.label} onClick={it.onClick}><Icon name={it.icon} /></button>
        ),
      )}
    </div>
  )
}

/** The toast itself (the shell places it: above the tab bar on a phone, under the content on a desk). */
export function ToastView({ text, onUndo, onClose, tone = 'ok', onHold, onRelease }: { text: ReactNode; onUndo?: () => void; onClose?: () => void; tone?: 'ok' | 'warn'; onHold?: () => void; onRelease?: () => void }) {
  return (
    <div className={cx('toast glass', tone === 'warn' && 'warn')} onPointerEnter={onHold} onPointerLeave={onRelease} onFocus={onHold} onBlur={onRelease}>
      <Icon name={tone === 'warn' ? 'alert' : 'check'} />
      <span className="grow">{text}</span>
      {onUndo && <button type="button" className="btn quiet" onClick={onUndo} aria-keyshortcuts="Alt+Z">تراجع</button>}
      {onClose && !onUndo && <button type="button" className="icbtn" aria-label="إغلاق التنبيه" onClick={onClose}><Icon name="x" size="s" /></button>}
    </div>
  )
}

/** The shell's live region of toasts. Pages call actions.toast('سُجّلت: …', { undo }). A toast stops its
 *  clock while the pointer is over it or the focus is in it; Alt+Z runs its undo (the shell binds it). */
export function ToastHost({ className }: { className?: string }) {
  const toasts = useStore((s) => s.toasts)
  return (
    <div className={className} role="status" aria-live="polite">
      {toasts.slice(-1).map((t) => (
        <ToastView
          key={t.id}
          text={t.text}
          tone={t.tone}
          onUndo={t.undo ? () => { t.undo?.(); actions.dismissToast(t.id) } : undefined}
          onClose={() => actions.dismissToast(t.id)}
          onHold={() => actions.pauseToast(t.id)}
          onRelease={() => actions.resumeToast(t.id)}
        />
      ))}
    </div>
  )
}
