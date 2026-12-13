/* `#ask`: the same panel as the sheet and the drawer, in the page (web pages/ask). The shell hides the
   «اسأل» capsule here (hideAsk). 1440/768: the conversation in the main column, and beside it what
   goes with every request (the consent, the memory) with the way to the settings. 390: the panel, and
   the memory in one line above it. The composer is pinned at the bottom (above the tab bar on a phone). */
import { useEffect } from 'react'
import { ASK_CONSENT } from '@/data/mock'
import { askSuggested, getDomains } from '@/data/domains'
import { useLayout } from '@/mock/layout'
import { hrefOf } from '@/router/router'
import type { PageProps } from '@/router/types'
import { PageHeader } from '@/shell'
import { Button, Card, CardHeader, Icon, Skeleton, StateFrame } from '@/ui'
import { AskPanel, newThread, sendQuestion } from './AskPanel'
import { useRas, setAsk } from './ras-store'
import { useMock } from '@/mock/state'
import { actions, useStore } from '@/data/store'
import './ras.css'

const OFFLINE = '«اسأل» يحتاج اتصالاً. الحقل يبقى، والإرسال يعود مع الاتصال.'

function MemorySide() {
  const consent = useStore((s) => s.aiConsent)
  const notes = useRas((s) => s.notes)
  const lenses = useRas((s) => s.lenses)
  const personal = useStore((s) => s.aiPersonal)
  const lines = useRas((s) => s.lines)
  return (
    <div className="rv-col">
      <Card>
        <CardHeader icon="key" hue="foc" title="الموافقة" sub={ASK_CONSENT.provider} level={2} />
        <p className="as-state"><span className={`as-dot ${consent ? 'on' : ''}`} aria-hidden="true" />{consent ? 'قائمة: الأرقام وكلمات اليومية تُرسل مع كل طلب' : 'متوقفة: أول سؤال يطلبها'}</p>
        <a className="btn quiet" href={hrefOf('settings?section=ai')}>الذكاء الاصطناعي في الإعدادات</a>
      </Card>
      <Card>
        <CardHeader icon="layers" hue="moo" title="الذاكرة" sub="ما يُرفق بكل طلب" level={2} />
        <ul className="as-attached">
          <li><span>العدسات المفعّلة</span><b className="n">{lenses.filter((l) => l.active).length}</b></li>
          <li><span>الملاحظات المحفوظة</span><b className="n">{notes.filter((n) => n.active).length}</b></li>
          <li><span>«رسالتي» و«رؤيتي»</span><b>{personal ? 'تُرفقان' : 'لا تُرفقان'}</b></li>
          <li><span>طول الرد</span><b>{lines === 1 ? 'سطر واحد' : 'سطران'}</b></li>
        </ul>
        {notes.length > 0 && (
          <ul className="as-notes" aria-label="الملاحظات المحفوظة">
            {notes.slice(-3).map((n) => <li key={n.id}>{n.text}</li>)}
          </ul>
        )}
        <a className="btn quiet" href={hrefOf('settings?section=memory')}>الذاكرة وإعادة الضبط</a>
      </Card>
      <p className="t-small as-limit">كل جواب تقدير من أرقام الأيام وكلماتها، وليس علاجاً ولا تشخيصاً ولا نصيحة مالية.</p>
    </div>
  )
}

function MemoryLine() {
  const notes = useRas((s) => s.notes)
  const consent = useStore((s) => s.aiConsent)
  return (
    <a className="as-memline" href={hrefOf('settings?section=memory')}>
      <Icon name="layers" size="s" />
      <span className="grow">{`الذاكرة: ${notes.filter((n) => n.active).length} ملاحظات`} · {consent ? 'الموافقة قائمة' : 'الموافقة متوقفة'}</span>
      <Icon name="chev" size="s" />
    </a>
  )
}

function PanelSkeleton() {
  return (
    <div className="as-panel as-page">
      <Skeleton w={110} h={16} />
      <div className="as-ready-grid">{[0, 1, 2, 3].map((i) => <Skeleton key={i} h={64} shape="row" />)}</div>
      <Skeleton h={52} shape="pill" />
    </div>
  )
}

export default function AskPage({ query }: PageProps) {
  const layout = useLayout()
  const { pageState } = useMock()
  const asked = useRas((s) => s.ask.asked)
  // on this page the shell's «اسأل» (round button, Ctrl+J, «/») has no layer to open (hideAsk):
  // it moves the focus to the field that is already here, as the real app does
  const askOpen = useStore((s) => s.askOpen)
  useEffect(() => {
    if (!askOpen) return
    actions.openAsk(false)
    document.querySelector<HTMLInputElement>('[data-ask-field]')?.focus()
  }, [askOpen])
  // `#ask?q=…` asks a ready question at once (index entries); `?consent=1` skips the step
  useEffect(() => {
    const q = askSuggested(getDomains().show)[Number(query.q) - 1]
    if (q) {
      if (query.consent === '1') actions.grantConsent()
      setAsk({ phase: 'idle', asked: '', answer: null })
      sendQuestion(q, pageState)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query.q])
  const header = (
    <PageHeader
      title="اسأل"
      meta="سؤال عن الأيام المسجّلة، والجواب بمصادره وأيامه"
      actions={asked ? <Button variant="quiet" icon="plus" onClick={newThread}>سؤال جديد</Button> : undefined}
    />
  )
  if (layout === 'phone') {
    return (
      <>
        {header}
        <StateFrame skeleton={<PanelSkeleton />} offlineText={OFFLINE}>
          <MemoryLine />
          <AskPanel mode="page" />
        </StateFrame>
      </>
    )
  }
  return (
    <>
      {header}
      <StateFrame offlineText={OFFLINE} skeleton={<div className={layout === 'desk' ? 'rv-grid' : 'rv-col'}><PanelSkeleton /><Skeleton card h={320} shape="card" /></div>}>
        {/* 1440: two columns. 768: one column, the side under it (02-ia §2.3); the two columns
            overlapped the ready questions and the composer there (06-review ع-1) */}
        <div className={layout === 'desk' ? 'rv-grid as-pagegrid' : 'rv-col'}>
          <Card className="as-pagecard"><AskPanel mode="page" /></Card>
          <MemorySide />
        </div>
      </StateFrame>
    </>
  )
}
