/* «يوم راحة» (م5، W8): مدخل واحد لطيف للإجازة والمرض والسفر. يُفتح من العادات ومن التقويم.
   JTBD: حين أمرض أو أسافر أو آخذ إجازة أريد أن أعلن ذلك بلمسة حتى لا تنكسر سلاسلي ولا أُحاسَب.
   لا سبب إلزامي، ولا حدّ مدفوع، ولا لوم: الجملة الثابتة «لا يُحتسب شيء ضدّك». يُلغى بـ«تراجع». */
import { useState } from 'react'
import { TODAY } from '@/data/mock'
import { REST_KINDS, REST_MAX_DAYS, restActions, type RestKind } from '@/data/rest'
import { Button, Chip, Chips, Dialog, Icon } from '@/ui'
import { dayLong } from './hb-format'

const LENGTHS = [
  { n: 1, label: 'يوم واحد' },
  { n: 3, label: '3 أيام' },
  { n: 7, label: 'أسبوع' },
  { n: REST_MAX_DAYS, label: 'أسبوعان' },
]

export function RestDayDialog({ open, onOpenChange, from = TODAY.iso }: { open: boolean; onOpenChange: (o: boolean) => void; from?: string }) {
  const [kind, setKind] = useState<RestKind>('vacation')
  const [n, setN] = useState(1)
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => { if (o) { setKind('vacation'); setN(1) } onOpenChange(o) }}
      title="يوم راحة"
      description="لا يُحتسب شيء ضدّك، وسلاسلك محفوظة."
      footer={
        <>
          <Button variant="tonal" onClick={() => onOpenChange(false)}>إغلاق</Button>
          <Button variant="primary" icon="check" onClick={() => { restActions.declare(kind, from, n); onOpenChange(false) }}>تسجيل يوم راحة</Button>
        </>
      }
    >
      <div className="rest-body">
        <p className="t-label"><Icon name="cal" size="xs" /> يبدأ من {dayLong(from)}</p>
        <div>
          <span className="field-l" id="rest-kind-l">السبب (اختياري)</span>
          <Chips label="السبب">
            {REST_KINDS.map((k) => <Chip key={k.id} on={kind === k.id} onClick={() => setKind(k.id)}>{k.label}</Chip>)}
          </Chips>
          <span className="field-hint">{REST_KINDS.find((k) => k.id === kind)?.hint}</span>
        </div>
        <div>
          <span className="field-l">المدة</span>
          <Chips label="المدة">
            {LENGTHS.map((l) => <Chip key={l.n} on={n === l.n} onClick={() => setN(l.n)}>{l.label}</Chip>)}
          </Chips>
        </div>
        <p className="t-small">العادات المجدولة في هذه الأيام تصير «يوم راحة»، فلا تُعدّ فائتة ولا تقطع السلسلة. تستطيع التراجع من الإشعار.</p>
      </div>
    </Dialog>
  )
}
