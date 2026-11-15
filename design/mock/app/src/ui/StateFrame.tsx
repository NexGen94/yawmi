/* The data states of a page area, driven by the mock's «حالة الصفحة» (useMock().pageState):
   normal · empty · loading · error · offline. The shell is never wiped: a StateFrame lives inside
   the content, around one card or one column.
   - loading: the skeleton you pass, in the shape of the content (same columns, same place).
   - empty:   one sentence saying what will appear, and the page's own action.
   - error:   keeps the last saved content and adds a banner with «إعادة المحاولة» (no full-page error).
   - offline: keeps the content and adds a banner saying the effect, only when this area is affected. */
import type { ReactNode } from 'react'
import { useMock } from '@/mock/state'
import type { Hue, IconName } from '@/data/mock'
import { Icon } from './Icon'
import { Banner, Button, cx, hueClass } from './primitives'

export interface StateFrameProps {
  children: ReactNode
  /** drawn while loading; build it from <Skeleton> in the shape of children */
  skeleton: ReactNode
  /** the empty state: what will appear here, and the action that fills it */
  empty?: { icon?: IconName; hue?: Hue; title: string; text?: string; action?: ReactNode }
  /** the sentence of the error banner (default: «تعذّر التحديث الآن. هذه آخر نسخة محفوظة.») */
  errorText?: string
  /** the effect of being offline on this area; omit when the area works the same offline */
  offlineText?: string
  /** «آخر تحديث …» under the content when it is a saved copy */
  staleText?: string
  /** force a state instead of reading the mock (for a page that shows two areas in two states) */
  state?: 'normal' | 'empty' | 'loading' | 'error' | 'offline'
  className?: string
}

export function StateFrame({ children, skeleton, empty, errorText, offlineText, staleText, state, className }: StateFrameProps) {
  const mock = useMock()
  const s = state ?? mock.pageState
  if (s === 'loading') {
    return <div className={className} aria-busy="true" aria-label="جارٍ التحميل">{skeleton}</div>
  }
  if (s === 'empty' && empty) {
    return (
      <div className={cx('state-msg', className)}>
        {empty.icon && <span className={cx('tile', hueClass(empty.hue ?? 'hab'))}><Icon name={empty.icon} /></span>}
        <h3>{empty.title}</h3>
        {empty.text && <p>{empty.text}</p>}
        {empty.action}
      </div>
    )
  }
  return (
    <div className={cx(className)} style={{ display: 'grid', gap: 12 }}>
      {s === 'error' && (
        <Banner tone="err" action={<Button variant="quiet" icon="refresh">إعادة المحاولة</Button>}>
          {errorText ?? 'تعذّر التحديث الآن. هذه آخر نسخة محفوظة.'}
        </Banner>
      )}
      {s === 'offline' && offlineText && <Banner tone="off">{offlineText}</Banner>}
      {children}
      {(s === 'error' || s === 'offline') && staleText && <p className="stale">{staleText}</p>}
    </div>
  )
}

/** Reads the page state for code that needs to branch itself (e.g. disable «إرسال» when offline). */
export function usePageState() {
  return useMock().pageState
}
