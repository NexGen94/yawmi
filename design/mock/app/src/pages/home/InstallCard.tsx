/* دعوة التثبيت كتطبيق (م14، W8): تظهر مرة واحدة بعد أول إنجاز، لا عند الدخول (Habitify، توقيت المحفّز عند Fogg).
   JTBD: حين أنجزت أول عادة أريد أن أضع «يومي» على شاشتي حتى أعود إليه بلمسة.
   - المتجر لا يضعها في أي حال قبل أول إكمال من المستخدم (state.install: idle ← offered ← dismissed).
   - «ليس الآن» بوزن «ثبّت» نفسه: لا خجل في زر الرفض، ولا تعود في الجلسة.
   - (المحاكاة) الزر «كيف أثبّت؟» يشرح الخطوات فقط. في البناء الحقيقي تُستعمل `beforeinstallprompt` (ويُظهر زر «تثبيت» الأصلي عندما يتيحه المتصفح، وتبقى «كيف أثبّت؟» لـSafari وiOS).
   - تقول ما ستأخذه: فتح أسرع وعمل بلا اتصال، لا وعوداً ولا استعجالاً. */
import { actions, useStore } from '@/data/store'
import { Button, Card, CardHeader } from '@/ui'

export function InstallCard() {
  const install = useStore((s) => s.install)
  if (install !== 'offered') return null
  return (
    <Card aria-labelledby="inst-h" className="inst" hue="hab">
      <CardHeader id="inst-h" icon="phone" hue="hab" title="«يومي» على شاشتك الرئيسية" sub="أحسنت على أول عادة اليوم" level={2} />
      <p className="t-label">يفتح بلمسة من شاشتك الرئيسية، ويعمل بلا اتصال أيضاً. لا شيء آخر يتغير.</p>
      <div className="inst-acts">
        <Button variant="tonal" size="m" icon="info" onClick={() => { actions.dismissInstall(); actions.toast('التثبيت من قائمة المتصفح ثم «تثبيت التطبيق».') }}>كيف أثبّت؟</Button>
        <Button variant="tonal" size="m" onClick={() => actions.dismissInstall()}>ليس الآن</Button>
      </div>
    </Card>
  )
}
