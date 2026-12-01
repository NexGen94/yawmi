/* الصفحة غير موجودة: inside the full shell with its navigation (02-ia §2.2). It says what happened,
   offers the one way back (the primary) and the three most used places, so an old link costs one tap.
   The shell draws its own fallback for unknown hashes; this page is the designed one, registered at
   #not-found, for the controller to use as the shell's fallback (requested in the group's report). */
import { useLayout } from '@/mock/layout'
import { useDay } from '@/mock/day'
import { useRoute } from '@/router/router'
import { PageHeader } from '@/shell'
import { Button, Card, Icon } from '@/ui'
import type { IconName } from '@/data/mock'
import './day.css'

const PLACES: { to: string; icon: IconName; title: string; sub: string }[] = [
  { to: 'day', icon: 'sun', title: 'اليوم', sub: 'يومية الصباح والمساء' },
  { to: 'habits', icon: 'check', title: 'العادات', sub: 'العادات المستحقة اليوم' },
  { to: 'goals', icon: 'target', title: 'الأهداف', sub: 'الأهداف الكبيرة والأهداف' },
]

export default function NotFoundPage() {
  const layout = useLayout()
  const route = useRoute()
  const day = useDay()
  const asked = route.path === 'not-found' ? null : route.path
  return (
    <>
      <PageHeader title="الصفحة غير موجودة" meta="الرابط قديم أو فيه خطأ، ولم يتغيّر شيء مما هو محفوظ." />
      <Card className="dy-nf" as="section" aria-labelledby="nf-h">
        <div className="dy-nf-top">
          <span className="tile round t-ink" aria-hidden="true"><Icon name="search" /></span>
          <div className="grow">
            <h2 id="nf-h">لا صفحة بهذا العنوان</h2>
            {asked ? <p className="t-label">العنوان المطلوب: <bdi className="ltr">#{asked}</bdi></p> : <p className="t-label">العناوين تتغيّر أحياناً بين النسخ.</p>}
          </div>
        </div>
        <Button variant="primary" icon="home" to="home" wide={layout === 'phone'}>العودة إلى الرئيسية</Button>
      </Card>
      <section aria-labelledby="nf-places" className="dy-nf-places">
        <h2 id="nf-places" className="dy-h2">أو الانتقال إلى</h2>
        <div className="dy-nf-grid">
          {PLACES.map((p) => (
            <Card key={p.to} to={p.to} pad="tight" className="dy-nf-card">
              <span className="tile t-hab" aria-hidden="true"><Icon name={p.icon} /></span>
              <span className="grow"><b>{p.title}</b><span className="t-small" style={{ display: 'block' }}>{p.to === 'day' ? (day.beforeSwitch ? 'يومية الصباح الآن' : 'يومية المساء الآن') : p.sub}</span></span>
              <Icon name="chev" className="muted" />
            </Card>
          ))}
        </div>
      </section>
    </>
  )
}
