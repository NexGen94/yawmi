/* A page registered before it is built: its header and one card saying what will be here. It keeps
   the five page states like any page (a skeleton while loading, the error and offline banners), so the
   navigation, the tab bar, the rail, the side panel and the checks work end to end before the page
   exists. (Phase 5 used it for every page; the features round uses it for «المهام» and «التأمل» until
   their tasks build them.) */
import { Card, Skeleton, StateFrame } from '@/ui'
import { PageHeader, type Crumb } from './PageHeader'

export function Placeholder({ title, note, back, crumbs }: { title: string; note?: string; back?: string; crumbs?: Crumb[]; group?: string }) {
  return (
    <>
      <PageHeader title={title} meta="صفحة مؤقتة في المحاكاة" back={back} crumbs={crumbs} />
      <StateFrame
        skeleton={<Skeleton card h={120} shape="card" />}
        errorText="تعذّر تحديث هذه الصفحة الآن."
        offlineText="بلا اتصال: هذه الصفحة المؤقتة لا تتأثر بالاتصال."
      >
        <Card>
          <p>تُبنى هذه الصفحة في جولة المزايا.</p>
          {note && <p className="t-label" style={{ marginTop: 6 }}>{note}</p>}
        </Card>
      </StateFrame>
    </>
  )
}
