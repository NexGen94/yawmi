/* طقس المراجعة الأسبوعية (م9، W8): ثلاثة أسئلة، ثم سطران من الذكاء على الأكثر.
   JTBD: حين ينتهي أسبوعي أريد لحظة تأمل قصيرة حتى أعرف ما أحمله إلى الأسبوع القادم دون أن أحاسب نفسي.
   الأسئلة: ما الذي نجح؟ ما الذي تعثّر؟ ما الخطوة الصغيرة القادمة؟ (Sunsama، Rosebud). الكتابة اختيارية وتبقى للمستخدم.
   سطرا الذكاء بمصدرهما وبلمسة إخفاء (AiLine، م12)، ولا يزيدان على سطرين مهما كان إعداد «عدد الأسطر». */
import { useState } from 'react'
import { actions } from '@/data/store'
import { AiLine, Button, Card, CardHeader, Icon, TextArea } from '@/ui'
import { useRas } from './ras-store'

const QUESTIONS = [
  { id: 'worked', label: 'ما الذي نجح هذا الأسبوع؟', hint: 'ولو كان صغيراً. الكتابة اختيارية.', icon: 'check' as const },
  { id: 'stumbled', label: 'ما الذي تعثّر؟', hint: 'وصف بلا لوم: ماذا حدث، لا من المقصّر. الكتابة اختيارية.', icon: 'wind' as const },
  { id: 'next', label: 'ما الخطوة الصغيرة القادمة؟', hint: 'خطوة واحدة تكفي، والصغيرة أفضل. الكتابة اختيارية.', icon: 'flag' as const },
]
const LINES = [
  { id: 'rt-ai-1', text: 'لاحظنا أن عادتي الماء والتنفّس ثبتتا طوال الأسبوع. غالباً هذا ما نجح.', plain: 'عادتان أُنجزتا في 7 أيام من 7: كوب الماء والتنفّس البطيء.', from: 'سجل عاداتك من 9 إلى 15 نوفمبر (7 أيام، 14 عادة).' },
  { id: 'rt-ai-2', text: 'ربما تخفّ جلسات المحادثة بخطوة أصغر: عشر دقائق بدل عشرين.', plain: 'جلسات المحادثة: مرة واحدة من ثلاث هذا الأسبوع.', from: 'عادة الجلسات الأسبوعية وأيامها هذا الأسبوع (3 مرات مطلوبة).' },
]

export function Ritual() {
  const maxLines = useRas((s) => s.lines)
  const [a, setA] = useState<Record<string, string>>({ worked: '', stumbled: '', next: '' })
  const [saved, setSaved] = useState(false)
  const any = Object.values(a).some((v) => v.trim())
  return (
    <Card aria-labelledby="rt-h">
      <CardHeader id="rt-h" icon="pen" hue="foc" title="طقس الأسبوع" sub="ثلاثة أسئلة قصيرة، والكتابة اختيارية" level={2} />
      <div className="rt-qs">
        {QUESTIONS.map((q) => (
          <div key={q.id} className="rt-q"><span className="tile t-ink" aria-hidden="true"><Icon name={q.icon} /></span><TextArea id={`rt-${q.id}`} label={q.label} hint={q.hint} rows={2} maxLength={400} value={a[q.id]} onChange={(e) => { setSaved(false); setA({ ...a, [q.id]: e.target.value }) }} /></div>
        ))}
      </div>
      <div className="rt-lines" role="group" aria-label="سطران من الذكاء">
        {LINES.slice(0, Math.min(2, maxLines)).map((l) => <AiLine key={l.id} {...l} />)}
      </div>
      <div className="rt-acts">
        <Button variant="tonal" icon="check" disabled={!any} onClick={() => { setSaved(true); actions.toast('حُفظت مراجعتك لهذا الأسبوع.') }}>حفظ المراجعة</Button>
        {saved ? <span className="t-small rt-ok"><Icon name="check" size="xs" />محفوظة. تظهر في «المراجعات السابقة».</span> : !any && <span className="t-small">الحفظ يحتاج جواباً واحداً على الأقل، والباقي اختياري.</span>}
      </div>
    </Card>
  )
}
