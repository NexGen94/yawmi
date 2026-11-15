/* The three layers over a page, built on the Radix Dialog primitive (focus trap, Escape, aria) that
   shadcn dialog/sheet wrap, dressed in this language (the shadcn files were read and replaced):
   - BottomSheet: glass, from the bottom, grabber; `full` for the ask sheet on a phone.
   - Drawer: glass (82%), from the end side (left in RTL), for ask and pending edits on a desk.
   - ConfirmDialog / Dialog: solid card in the centre; the destructive action is distinct from save.
   Each adds a history step in the real app; here Escape and the scrim close them.
   Focus (06-review A1, C13): on open it moves to the layer's first field (a question, a date) or to
   an element marked `data-autofocus`, else to the close button; on close it returns to the element
   that was focused when the layer opened (the button, or the field that had Ctrl+K), because the
   layers are opened by state, without a Radix Trigger to return to. */
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { Dialog as R } from 'radix-ui'
import { useOverlayRoot } from '@/mock/layout'
import { Icon } from './Icon'
import { Button } from './primitives'
import { cx } from './primitives'

interface LayerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  /** one line under the title; also the accessible description */
  description?: ReactNode
  children?: ReactNode
  /** sticky actions at the bottom of the layer */
  footer?: ReactNode
  /** hides the visible title (still announced) */
  hideTitle?: boolean
}

const TABBABLE = 'a[href], button:not([disabled]), input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
const FIRST_FIELD = '[data-autofocus], textarea:not([disabled]), input:not([type="hidden"]):not([type="range"]):not([type="radio"]):not([type="checkbox"]):not([disabled]), select:not([disabled])'

/** Remembers the opener and gives it the focus back; moves the focus to the first field on open. */
function useLayerFocus(open: boolean) {
  const opener = useRef<HTMLElement | null>(null)
  const was = useRef(false)
  // read during the render that opens the layer: before React's autoFocus or Radix move the focus
  if (open && !was.current && typeof document !== 'undefined') {
    const a = document.activeElement
    opener.current = a instanceof HTMLElement && a !== document.body ? a : null
  }
  useLayoutEffect(() => { was.current = open }, [open])
  return {
    onOpenAutoFocus: (e: Event) => {
      const box = e.currentTarget as HTMLElement | null
      if (!box) return
      // an element marked data-autofocus wins; else the first control after the head, when it is a
      // field (the date) or a choice of a segmented control (the indicator's measure); a layer that
      // starts with an action (consent, confirm) keeps the close button, so Enter never accepts
      const marked = box.querySelector<HTMLElement>('[data-autofocus]')
      const first = [...box.querySelectorAll<HTMLElement>(TABBABLE)].find((el) => !el.closest('.ov-head') && el.offsetParent !== null)
      const target = marked ?? (first && (first.matches(FIRST_FIELD) || first.closest('.segc')) ? first : null)
      if (target) { e.preventDefault(); target.focus() }
    },
    onCloseAutoFocus: (e: Event) => {
      e.preventDefault()
      const el = opener.current
      opener.current = null
      if (el && el.isConnected) { el.focus(); return }
      // the opener left the page (a row that changed state): the page title, which names where we are
      document.getElementById('page-title')?.focus()
    },
  }
}

function Head({ title, description, hideTitle }: Pick<LayerProps, 'title' | 'description' | 'hideTitle'>) {
  return (
    <div className="ov-head">
      <div className="grow">
        <R.Title className={hideTitle ? 'sr' : 'sheet-title'}>{title}</R.Title>
        {description ? <R.Description className="sheet-sub">{description}</R.Description> : <R.Description className="sr">{title}</R.Description>}
      </div>
      <R.Close asChild>
        <button type="button" className="gbtn glass" aria-label="إغلاق"><Icon name="x" /></button>
      </R.Close>
    </div>
  )
}

/** A glass sheet from the bottom (390). `container` keeps it inside the mock device frame. */
export function BottomSheet({ open, onOpenChange, title, description, children, footer, hideTitle, full, container }: LayerProps & { full?: boolean; container?: HTMLElement | null }) {
  const root = useOverlayRoot()
  const focus = useLayerFocus(open)
  return (
    <R.Root open={open} onOpenChange={onOpenChange}>
      <R.Portal container={container ?? root ?? undefined}>
        <R.Overlay className="ov-scrim" />
        <R.Content {...focus} className={cx('ov-sheet glass strong', full && 'full')}>
          <div className="grabber" aria-hidden="true" />
          <Head title={title} description={description} hideTitle={hideTitle} />
          <div className="ov-body" style={{ marginTop: 14 }}>{children}</div>
          {footer && <div style={{ paddingTop: 12 }}>{footer}</div>}
        </R.Content>
      </R.Portal>
    </R.Root>
  )
}

/** A glass drawer from the end side (left in RTL), for 768 and 1440. */
export function Drawer({ open, onOpenChange, title, description, children, footer, hideTitle, container }: LayerProps & { container?: HTMLElement | null }) {
  const root = useOverlayRoot()
  const focus = useLayerFocus(open)
  return (
    <R.Root open={open} onOpenChange={onOpenChange}>
      <R.Portal container={container ?? root ?? undefined}>
        <R.Overlay className="ov-scrim" />
        <R.Content {...focus} className="ov-drawer glass strong">
          <Head title={title} description={description} hideTitle={hideTitle} />
          <div className="ov-body">{children}</div>
          {footer}
        </R.Content>
      </R.Portal>
    </R.Root>
  )
}

/** A solid dialog in the centre. For the indicator dialog, consent, and confirmations. */
export function Dialog({ open, onOpenChange, title, description, children, footer, container }: LayerProps & { container?: HTMLElement | null }) {
  const root = useOverlayRoot()
  const focus = useLayerFocus(open)
  return (
    <R.Root open={open} onOpenChange={onOpenChange}>
      <R.Portal container={container ?? root ?? undefined}>
        <R.Overlay className="ov-scrim" />
        <R.Content {...focus} className="ov-dialog">
          <Head title={title} description={description} />
          {children}
          {footer && <div className="ov-acts">{footer}</div>}
        </R.Content>
      </R.Portal>
    </R.Root>
  )
}

/** «حذف كل البنود؟»: the consequence in words, the destructive action named by what it does, and a
 *  calm way out that is the default focus. */
export function ConfirmDialog({ open, onOpenChange, title, consequence, confirmLabel, cancelLabel = 'إبقاء كما هو', onConfirm, container }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; consequence: ReactNode; confirmLabel: string; cancelLabel?: string; onConfirm: () => void; container?: HTMLElement | null
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={consequence}
      container={container}
      footer={
        <>
          <R.Close asChild><Button variant="tonal" data-autofocus>{cancelLabel}</Button></R.Close>
          <Button variant="danger" onClick={() => { onConfirm(); onOpenChange(false) }}>{confirmLabel}</Button>
        </>
      }
    />
  )
}
