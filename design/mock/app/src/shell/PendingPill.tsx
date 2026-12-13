/* «بانتظار الإرسال»: حبّة زجاجية في الطبقة العائمة تظهر ما دام الاتصال مقطوعاً («بلا اتصال» في شريط
   المحاكاة)، وتقول الأثر بكلمات: ما سُجّل يبقى على هذا الجهاز ويُرسل عند عودة الاتصال. العدّاد من
   المصدر الواحد useConnection (عادات ومهام بانتظار الإرسال). لا لوم: الحالة وصف لا خطأ. */
import { Icon, countWord } from '@/ui'
import { useConnection } from './PageHeader'

export function PendingPill() {
  const c = useConnection()
  if (!c.offline) return null
  return (
    <div className="y-queue glass" role="status" aria-live="polite">
      <Icon name="cloud-off" size="s" />
      <span className="grow">
        <b>بلا اتصال</b>
        <span className="y-queue-sub">{c.count > 0 ? `${countWord(c.count, 'تسجيل')} بانتظار الإرسال، وتُرسل عند عودة الاتصال` : 'ما تسجّله يبقى على هذا الجهاز حتى يعود الاتصال'}</span>
      </span>
      {c.count > 0 && <span className="y-queue-n n" aria-hidden="true">{c.count}</span>}
    </div>
  )
}
