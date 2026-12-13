/* نافذة «الاختصارات» (م13، W8): تُفتح بمفتاح «؟» (أو «?») وتعرض اختصارات لوحة المفاتيح القائمة فقط.
   JTBD: حين أعمل من حاسوب أريد أن أعرف اختصاراتي بنظرة حتى أنجز أسرع دون لمس الفأرة.
   لا لوحة أوامر: الدليل نافذة معلومات لا أكثر. «؟» اختصار حرف واحد، فيحترم مفتاح «اختصارات الحرف الواحد»
   (WCAG 2.1.4)، وللنافذة مدخل مرئي في اللوحة الجانبية والإعدادات حتى لا تتوقف عليه.
   جولة الإصلاح: التسلسلات (G ثم H) تُقرأ بالاتجاه العربي: أول مفتاح عند حافة البداية (اليمين)، وكل مفتاح لاتيني
   معزول بـ<bdi>؛ أما المركّبات (Ctrl + K) فتبقى بترتيبها اللاتيني المعروف داخل عنصر معزول. وللقائمة إشارة تمرير. */
import { useEffect, useRef, useState } from 'react'
import { actions, useStore } from '@/data/store'
import { Dialog, Kbd } from '@/ui'
import { SHORTCUT_GROUPS, keySep } from './shortcuts'

export function ShortcutsDialog() {
  const open = useStore((s) => s.shortcutsOpen)
  const singleKeys = useStore((s) => s.singleKeys)
  const ref = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState(false)
  // the scroll cue: shown while there is more below, gone at the end of the list
  useEffect(() => {
    if (!open) return
    const t = window.setTimeout(() => {
      const el = ref.current
      if (!el) return
      const check = () => setMore(el.scrollHeight - el.clientHeight - el.scrollTop > 6)
      check()
      el.addEventListener('scroll', check, { passive: true })
    }, 60)
    return () => window.clearTimeout(t)
  }, [open])
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => actions.openShortcuts(o)}
      title="الاختصارات"
      description={singleKeys ? 'لوحة المفاتيح، على الحاسوب. يفتح المفتاح ؟ هذه النافذة في أي وقت.' : 'اختصارات الحرف الواحد موقوفة على هذا الجهاز، وتبقى المركّبة منها.'}
    >
      <div className="sc-wrap" data-more={more}>
        <div ref={ref} className="sc-body" tabIndex={0} role="region" aria-label="قائمة الاختصارات">
          {SHORTCUT_GROUPS.map((g) => (
            <section key={g.title} aria-labelledby={`sc-${g.title}`}>
              <h3 id={`sc-${g.title}`} className="sc-h">{g.title}</h3>
              <ul className="st-keys">
                {g.items.map((s) => (
                  <li key={s.does + s.keys.join()}>
                    <span className="grow">{s.does}{s.single && !singleKeys ? ' (موقوف)' : ''}</span>
                    {/* a sequence reads in the Arabic direction (first key at the start edge); a chord keeps Latin order, isolated */}
                    <span className="st-kk" dir={s.then || s.alt ? undefined : 'ltr'}>
                      {s.keys.map((k, i) => <span key={k}>{i > 0 && <span className="t-small"> {keySep(s)} </span>}<bdi><Kbd>{k}</Kbd></bdi></span>)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        {more && <p className="sc-cue" aria-hidden="true">المزيد أسفل القائمة</p>}
      </div>
    </Dialog>
  )
}
