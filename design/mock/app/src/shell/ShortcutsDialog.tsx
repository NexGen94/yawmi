/* نافذة «الاختصارات» (م13، W8): تُفتح بمفتاح «؟» (أو «?») وتعرض اختصارات لوحة المفاتيح القائمة فقط.
   JTBD: حين أعمل من حاسوب أريد أن أعرف اختصاراتي بنظرة حتى أنجز أسرع دون لمس الفأرة.
   لا لوحة أوامر: الدليل نافذة معلومات لا أكثر. «؟» اختصار حرف واحد، فيحترم مفتاح «اختصارات الحرف الواحد»
   (WCAG 2.1.4)، وللنافذة مدخل مرئي في اللوحة الجانبية والإعدادات حتى لا تتوقف عليه. */
import { actions, useStore } from '@/data/store'
import { Dialog, Kbd } from '@/ui'
import { SHORTCUT_GROUPS } from './shortcuts'

export function ShortcutsDialog() {
  const open = useStore((s) => s.shortcutsOpen)
  const singleKeys = useStore((s) => s.singleKeys)
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => actions.openShortcuts(o)}
      title="الاختصارات"
      description={singleKeys ? 'لوحة المفاتيح، على الحاسوب. يفتح المفتاح ؟ هذه النافذة في أي وقت.' : 'اختصارات الحرف الواحد موقوفة على هذا الجهاز، وتبقى المركّبة منها.'}
    >
      <div className="sc-body">
        {SHORTCUT_GROUPS.map((g) => (
          <section key={g.title} aria-labelledby={`sc-${g.title}`}>
            <h3 id={`sc-${g.title}`} className="sc-h">{g.title}</h3>
            <ul className="st-keys">
              {g.items.map((s) => (
                <li key={s.does + s.keys.join()}>
                  <span className="grow">{s.does}{s.single && !singleKeys ? ' (موقوف)' : ''}</span>
                  <span className="st-kk" dir="ltr">{s.keys.map((k, i) => <span key={k}>{i > 0 && <span className="t-small"> {s.then ? 'ثم' : '+'} </span>}<Kbd>{k}</Kbd></span>)}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Dialog>
  )
}
