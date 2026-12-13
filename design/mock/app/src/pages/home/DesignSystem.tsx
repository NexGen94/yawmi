/* «نظام التصميم» (#design-system): الرموز، والطبقات الزجاجية الثلاث، والبطاقات والأزرار والرقائق، في الوضعين.
   صفحة مرجعية للعينة لا صفحة في التطبيق. الوضع (فاتح/داكن) والزجاج (حي/مصمت) يتبدّلان من الأزرار هنا
   أو من شريط المحاكاة، فكل ما في الصفحة يقرأ الرموز الدلالية وحدها (لا لون خام). */
import type { ReactNode } from 'react'
import { setMock, useMock } from '@/mock/state'
import { PageHeader } from '@/shell'
import { Badge, Banner, Button, Card, CardHeader, Chip, Icon, Kbd } from '@/ui'

const SURFACES = ['--bg', '--tray', '--surface', '--surface-2', '--surface-3']
const INKS = ['--ink', '--ink-2', '--ink-3']
const HUES: { name: string; label: string }[] = [
  { name: 'hab', label: 'العادات' }, { name: 'foc', label: 'التركيز' }, { name: 'moo', label: 'المزاج' }, { name: 'bre', label: 'التنفّس' }, { name: 'late', label: 'المتأخر' },
]
const RADII = ['--r-card', '--r-row', '--r-field', '--r-item', '--r-inner', '--r-tile', '--r-pill']
const SIZES = ['--fs-display', '--fs-title', '--fs-h2', '--fs-h3', '--fs-body', '--fs-ui', '--fs-label', '--fs-small']

function Section({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section className="ds-sec" aria-labelledby={id}>
      <div className="ds-sec-h"><h2 id={id}>{title}</h2>{note && <p className="t-small">{note}</p>}</div>
      {children}
    </section>
  )
}
const Swatch = ({ token }: { token: string }) => (
  <li className="ds-sw"><span className="ds-chipbox" style={{ background: `var(${token})` }} aria-hidden="true" /><code dir="ltr">{token}</code></li>
)

export default function DesignSystem() {
  const { theme, glass } = useMock()
  const solid = glass === 'solid'
  return (
    <>
      <PageHeader title="نظام التصميم" meta="الرموز والطبقات والمكوّنات · ليست صفحة في التطبيق" />
      <div className="ds">
        <Card className="ds-ctl">
          <CardHeader title="العرض" sub="يتبدّل كل ما في الصفحة معاً، ويمكن التبديل أيضاً من شريط المحاكاة" icon="layers" level={2} />
          <div className="ds-row" role="group" aria-label="الوضع">
            <span className="t-label">الوضع</span>
            <Chip on={theme === 'light'} onClick={() => setMock({ theme: 'light' })}><Icon name="sun" size="s" />فاتح</Chip>
            <Chip on={theme === 'dark'} onClick={() => setMock({ theme: 'dark' })}><Icon name="moon" size="s" />داكن</Chip>
            <Chip on={theme === 'auto'} onClick={() => setMock({ theme: 'auto' })}>حسب الجهاز</Chip>
          </div>
          <div className="ds-row" role="group" aria-label="الزجاج">
            <span className="t-label">الزجاج</span>
            <Chip on={!solid} onClick={() => setMock({ glass: 'live' })}>حي</Chip>
            <Chip on={solid} onClick={() => setMock({ glass: 'solid' })}>مصمت</Chip>
          </div>
          <p className="t-small ds-note">
            الزجاج الحي شفاف مع تمويه الخلفية. المصمت يحوّل الطبقات الثلاث كلها إلى أسطح معتمة بالحدود نفسها، وهو ما يظهر
            تلقائياً حين يطلب الجهاز تقليل الشفافية أو تبايناً أعلى أو ألواناً قسرية، وحين لا يدعم المتصفح التمويه.
          </p>
        </Card>

        <Section id="ds-colors" title="الألوان" note="كل لون يُقرأ من رمز دلالي؛ لا ألوان خام في الصفحات">
          <Card>
            <h3 className="t-label">الأسطح والحبر</h3>
            <ul className="ds-sws">{[...SURFACES, ...INKS, '--accent', '--accent-soft', '--hair', '--line'].map((t) => <Swatch key={t} token={t} />)}</ul>
            <h3 className="t-label">الصبغات (لكل مجال صبغة وصبغة هادئة)</h3>
            <ul className="ds-sws">
              {HUES.map((h) => (
                <li key={h.name} className="ds-sw ds-hue">
                  <span className="ds-chipbox" style={{ background: `var(--${h.name})` }} aria-hidden="true" />
                  <span className="ds-chipbox" style={{ background: `var(--${h.name}-soft)` }} aria-hidden="true" />
                  <b>{h.label}</b><code dir="ltr">--{h.name}</code>
                </li>
              ))}
            </ul>
          </Card>
        </Section>

        <Section id="ds-type" title="الخط والزوايا" note="الأرقام بخط الأرقام، والنص بخط الواجهة العربي">
          <div className="ds-two">
            <Card>
              <h3 className="t-label">سلّم الأحجام</h3>
              <ul className="ds-type">
                {SIZES.map((s) => <li key={s}><span style={{ fontSize: `var(${s})` }}>يومي بخطوة هادئة</span><code dir="ltr">{s}</code></li>)}
              </ul>
            </Card>
            <Card>
              <h3 className="t-label">الزوايا</h3>
              <ul className="ds-radii">
                {RADII.map((r) => <li key={r}><span className="ds-rbox" style={{ borderRadius: `var(${r})` }} aria-hidden="true" /><code dir="ltr">{r}</code></li>)}
              </ul>
            </Card>
          </div>
        </Section>

        <Section id="ds-glass" title="الطبقات الزجاجية الثلاث" note="الزجاج للتنقل والتحكم العائم؛ والمحتوى بطاقات تشفّ خفيفاً">
          <div className="ds-stage" aria-label="مشهد لعرض التمويه">
            <span className="ds-blob b1" aria-hidden="true" /><span className="ds-blob b2" aria-hidden="true" /><span className="ds-blob b3" aria-hidden="true" />
            <div className="ds-tiers">
              <div className="card ds-tier"><b>1 · البطاقة</b><span className="t-small"><code dir="ltr">.card</code> زجاج شفاف خفيف للمحتوى: التمويه أقل والنص فوقه واضح دائماً.</span></div>
              <div className="glass ds-tier"><b>2 · الزجاج</b><span className="t-small"><code dir="ltr">.glass</code> لشريط التبويب والحبّات العائمة وأزرار الرأس.</span></div>
              <div className="glass strong ds-tier"><b>3 · الزجاج القوي</b><span className="t-small"><code dir="ltr">.glass.strong</code> للحوارات فوق المحتوى، كلوحة الأوامر: أكثر كثافة لقراءة مريحة.</span></div>
            </div>
          </div>
          <Banner tone="info">
            {solid ? 'الزجاج الآن مصمت: الطبقات الثلاث أسطح معتمة بحدود وظلال.' : 'الزجاج الآن حي. بدّله إلى «مصمت» من الأعلى لمقارنة المظهرين.'}
          </Banner>
        </Section>

        <Section id="ds-cards" title="البطاقات" note="الرأس بأيقونة وعنوان ووصف، والبطاقة كلها رابط حين يكون لها وجهة">
          <div className="ds-two">
            <Card>
              <CardHeader title="بطاقة عادية" sub="وصف قصير تحت العنوان" icon="check" hue="hab" level={3} end={<Badge hue="hab">3 من 5</Badge>} />
              <p>المحتوى يبدأ هنا بحشوة 18 وزاوية <code dir="ltr">--r-card</code>.</p>
            </Card>
            <Card to="day" hue="foc">
              <CardHeader title="بطاقة رابط" sub="تُفتح كلها بالنقر" icon="timer" hue="foc" chevron level={3} />
              <p>عند المرور تقترب من لون السطح التالي.</p>
            </Card>
          </div>
        </Section>

        <Section id="ds-controls" title="الأزرار والرقائق والحالات" note="أهداف اللمس 44 بكسلاً فأكثر، والحالة لا تعتمد على اللون وحده">
          <Card>
            <h3 className="t-label">الأزرار</h3>
            <div className="ds-row">
              <Button variant="primary" icon="plus">أساسي</Button>
              <Button variant="tonal">هادئ</Button>
              <Button variant="quiet">خفيف</Button>
              <Button variant="danger">حذف</Button>
              <Button variant="tonal" disabled>معطّل</Button>
            </div>
            <h3 className="t-label">الرقائق والشارات</h3>
            <div className="ds-row">
              <Chip on>مفعّلة</Chip><Chip>عادية</Chip><Chip disabled>معطّلة</Chip>
              <Badge>شارة</Badge><Badge tone="solid">صلبة</Badge><Badge tone="late">متأخرة</Badge><Badge hue="bre">تنفّس</Badge>
            </div>
            <h3 className="t-label">الاختصارات والتنبيهات</h3>
            <div className="ds-row"><Kbd>Ctrl</Kbd><Kbd>K</Kbd><span className="t-small">لوحة الأوامر</span><Kbd>Ctrl</Kbd><Kbd>J</Kbd><span className="t-small">اسأل</span></div>
            <div className="ds-stack">
              <Banner tone="info">تنبيه معلوماتي بأيقونة ونص.</Banner>
              <Banner tone="off">بلا اتصال: ما تسجّله يبقى على الجهاز.</Banner>
            </div>
          </Card>
        </Section>
      </div>
    </>
  )
}
