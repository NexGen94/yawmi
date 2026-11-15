/* A page not built yet: its header and one card saying which group builds it. Phase 5 replaces it. */
import { Card } from '@/ui'
import { PageHeader } from './PageHeader'

export function Placeholder({ title, group, note }: { title: string; group: string; note?: string }) {
  return (
    <>
      <PageHeader title={title} meta="صفحة مؤقتة في المحاكاة" />
      <Card>
        <p>تبنيها مجموعة «{group}» في المرحلة 5.</p>
        {note && <p className="t-label" style={{ marginTop: 6 }}>{note}</p>}
      </Card>
    </>
  )
}
