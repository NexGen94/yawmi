/* سطر الذكاء الشفاف (م12، W8): كل سطر يقول لماذا ومن أي بيانات، ويُخفى بلمسة، وله نص بديل حتمي.
   JTBD: حين يقترح التطبيق شيئاً أريد أن أعرف من أين جاء حتى أثق به أو أتجاهله بلا عناء.
   - «لماذا هذا؟» تفتح سطر المصدر (أرقام مسمّاة، لا «نموذج» غامض).
   - «إخفاء» لمسة واحدة (44px) ومعها «تراجع»: لا خجل في زر الرفض، ولا عقوبة على الإخفاء.
   - قبل موافقة الذكاء تظهر النسخة الحتمية `plain` من الأرقام وحدها، بلا ✦ ولا «تقدير».
   - لا تشخيص ولا علاج ولا نصيحة مالية: العبارات وصف («لاحظنا») واحتمال («ربما»). */
import { useId, useState, useSyncExternalStore } from 'react'
import { actions, useStore } from '@/data/store'
import { Icon } from './Icon'
import { cx } from './primitives'

/* the lines the user hid, for this session: one store, so a hidden line stays hidden when the page is left */
let hidden = new Set<string>()
const listeners = new Set<() => void>()
const sub = (l: () => void) => { listeners.add(l); return () => listeners.delete(l) }
const snap = () => hidden
const setHidden = (next: Set<string>) => { hidden = next; listeners.forEach((l) => l()) }
function useHiddenAi() { return useSyncExternalStore(sub, snap, snap) }

export interface AiLineProps {
  /** a stable id: the same line is the same line after a re-render or a new page */
  id: string
  /** the AI's sentence (an estimate) */
  text: string
  /** the deterministic sentence from the numbers alone, shown until the AI consent is given */
  plain: string
  /** «من أي بيانات»: named, countable sources */
  from: string
  className?: string
}

export function AiLine({ id, text, plain, from, className }: AiLineProps) {
  const consent = useStore((s) => s.aiConsent)
  const gone = useHiddenAi().has(id)
  const [open, setOpen] = useState(false)
  const uid = useId()
  if (gone) return null
  const ai = consent
  const hide = () => {
    setHidden(new Set([...hidden, id]))
    actions.toast('أُخفي هذا السطر.', { undo: () => { const n = new Set(hidden); n.delete(id); setHidden(n) } })
  }
  return (
    <div className={cx('ai-line', ai && 'ai', className)} data-ai-line={id}>
      <p className="ai-t">
        <span className="ai-k"><Icon name={ai ? 'sparkle' : 'chart'} size="xs" />{ai ? 'تقدير' : 'من أرقامك'}</span>
        {ai ? text : plain}
      </p>
      <div className="ai-row">
        <button type="button" className="ai-why" aria-expanded={open} aria-controls={`${uid}-w`} onClick={() => setOpen(!open)}>لماذا هذا؟</button>
        <button type="button" className="btn quiet ai-x" aria-label="إخفاء هذا السطر" onClick={hide}><Icon name="x" size="s" />إخفاء</button>
      </div>
      {open && <p id={`${uid}-w`} className="ai-from t-small"><Icon name="info" size="xs" />{ai ? 'من أي بيانات: ' : 'كيف حُسب: '}{from}</p>}
    </div>
  )
}
