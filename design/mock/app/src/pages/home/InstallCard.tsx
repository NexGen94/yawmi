/* دعوة التثبيت كتطبيق (م14، W8): تظهر مرة واحدة بعد أول إنجاز، لا عند الدخول (Habitify، توقيت المحفّز عند Fogg).
   JTBD: حين أنجزت أول عادة أريد أن أضع «يومي» على شاشتي حتى أعود إليه بلمسة.
   - المتجر لا يضعها في أي حال قبل أول إكمال من المستخدم (state.install: idle ← offered ← dismissed).
   - «ليس الآن» بوزن «كيف أثبّت؟» نفسه: لا خجل في زر الرفض، ولا تعود في الجلسة.
   - (المحاكاة) «كيف أثبّت؟» تبسط الخطوات داخل البطاقة نفسها (تبقى حتى «ليس الآن»). في البناء الحقيقي تُستعمل
     `beforeinstallprompt` ليظهر زر «تثبيت» الأصلي حين يتيحه المتصفح، وتبقى «كيف أثبّت؟» لـSafari وiOS.
   - تقول ما ستأخذه: فتح أسرع وعمل بلا اتصال، لا وعوداً ولا استعجالاً. صياغتها لا تخاطب بجنس. */
import { useId, useState } from 'react'
import { actions, useStore } from '@/data/store'
import { Button, Card, CardHeader } from '@/ui'

export function InstallCard() {
  const install = useStore((s) => s.install)
  const [how, setHow] = useState(false)
  const id = useId()
  if (install !== 'offered') return null
  return (
    <Card aria-labelledby="inst-h" className="inst" hue="hab">
      <CardHeader id="inst-h" icon="phone" hue="hab" title="«يومي» على شاشتك الرئيسية" sub="تمّت أول عادة اليوم" level={2} />
      <p className="t-label">يفتح بلمسة من شاشتك الرئيسية، ويعمل بلا اتصال أيضاً. لا شيء آخر يتغير.</p>
      {how && (
        <ol id={`${id}-steps`} className="inst-steps">
          <li>فتح قائمة المتصفح.</li>
          <li>اختيار «تثبيت التطبيق»، أو «إضافة إلى الشاشة الرئيسية» في Safari.</li>
          <li>يظهر «يومي» بين التطبيقات، ويُفتح بلا شريط المتصفح.</li>
        </ol>
      )}
      <div className="inst-acts">
        <Button variant="tonal" size="m" icon="info" aria-expanded={how} aria-controls={`${id}-steps`} onClick={() => setHow(!how)}>كيف أثبّت؟</Button>
        <Button variant="tonal" size="m" onClick={() => actions.dismissInstall()}>ليس الآن</Button>
      </div>
    </Card>
  )
}
