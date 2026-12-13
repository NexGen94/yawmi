/* The head of every page. Pages render it first; the shell decides what goes around it by size:
   - phone: title + meta, and at the end the glass connection pill with the settings icon (02-ia §2.3),
     or a round glass back button at level 3 (`back`).
   - tablet/desk: breadcrumbs at level 3 (`crumbs`), title + meta, and at the end the running session
     bar, the «اسأل» capsule with Ctrl+K, and the page's own actions (`actions`, e.g. the ONE primary). */
import type { ReactNode } from 'react'
import { SYNC } from '@/data/mock'
import { actions, useStore } from '@/data/store'
import { useLayout } from '@/mock/layout'
import { useMock } from '@/mock/state'
import { hrefOf, useRoute } from '@/router/router'
import { GlassButton, Icon, Kbd } from '@/ui'
import { useTasks } from '@/data/tasks'
import { openPalette } from './palette-state'
import { RouteCrumbs, useCrumbs } from './RouteCrumbs'
import { SessionBar } from './SessionBar'

export interface Crumb { label: string; to?: string }

export interface PageHeaderProps {
  title: ReactNode
  /** one quiet line under the title: «اليوم 16 من الدورة · 3 مهام» */
  meta?: ReactNode
  /** level 3 on a phone: the hash route the back arrow goes to */
  back?: string
  /** level 3 on tablet/desk: «العادات ‹ قراءة 20 دقيقة» */
  crumbs?: Crumb[]
  /** the page's own actions at the end (desk/tablet beside «اسأل»; phone under the title row) */
  actions?: ReactNode
  /** replace the phone end slot (default: connection pill with settings) */
  phoneEnd?: ReactNode
  /** id for aria-labelledby */
  id?: string
}

/** «متصل» or «بلا اتصال · 1 بانتظار الإرسال»: one source, a word and a dot, never colour alone. */
export function useConnection() {
  const { pageState } = useMock()
  const pendingHabits = useStore((s) => Object.values(s.habitToday).filter((h) => h.state === 'pending').length)
  // a task added or ticked while offline waits in the same queue (the quick add of the command palette too)
  const pendingTasks = useTasks((s) => s.tasks.filter((t) => t.pending).length)
  const pending = pendingHabits + pendingTasks
  const offline = pageState === 'offline'
  const count = pending || (offline ? SYNC.pending : 0)
  const word = offline ? 'بلا اتصال' : 'متصل'
  const detail = count > 0 ? `${count} بانتظار الإرسال` : ''
  return { offline, word, detail, count }
}

/** The connection pill. `ask` («+» mode on a phone) joins a round «اسأل» button to it, the board's
 *  capsule of round glass buttons, so the date keeps its one line (06-review ع-2). */
export function ConnPill({ withSettings = true, ask = false }: { withSettings?: boolean; ask?: boolean }) {
  const c = useConnection()
  return (
    <div className={`conn glass ${withSettings ? '' : 'solo'} ${ask ? 'with-ask' : ''}`}>
      {ask && <button type="button" className="conn-ask" aria-label="اسأل" onClick={() => actions.openAsk()}><Icon name="chat" /></button>}
      <span className={`live ${c.offline ? 'off' : ''}`} aria-hidden="true" />
      <span>{c.word}{c.detail && <span className="sr">، {c.detail}</span>}</span>
      {withSettings && <a href={hrefOf('settings')} aria-label="الإعدادات"><Icon name="gear" /></a>}
    </div>
  )
}

/** The round glass button of the command palette (desk and tablet headers). Ctrl+/ opens it; Ctrl+K stays «اسأل». */
export function PaletteButton() {
  return (
    <button type="button" className="gbtn glass" aria-label="لوحة الأوامر" aria-keyshortcuts="Control+/" title="لوحة الأوامر · Ctrl+/" onClick={() => openPalette()}>
      <Icon name="search" />
    </button>
  )
}

export function AskCapsule() {
  return (
    // «اسأل من هذه الصفحة»: told apart from the side panel's «اسأل» link to the ask page
    <button type="button" className="askcap glass" onClick={() => actions.openAsk()} aria-keyshortcuts="Control+K" aria-label="اسأل من هذه الصفحة">
      {/* the key is shown, and said by aria-keyshortcuts, not read into the name (C8) */}
      <Icon name="chat" />اسأل<span aria-hidden="true"><Kbd>Ctrl+K</Kbd></span>
    </button>
  )
}

/** gate B: a meta line breaks only between its «·» parts, never inside one («الأحد 15 نوفمبر», «اليوم 16
 *  من 84»): each part is kept whole (a string meta only; a node is the page's own). A part longer than the
 *  line still wraps inside itself. */
function metaParts(meta: ReactNode): ReactNode {
  if (typeof meta !== 'string' || !meta.includes(' · ')) return meta
  return meta.split(' · ').map((part, i) => <span key={i}>{i > 0 && ' · '}<span className="meta-part">{part}</span></span>)
}

export function PageHeader({ title, meta, back, crumbs, actions: acts, phoneEnd, id = 'page-title' }: PageHeaderProps) {
  const layout = useLayout()
  const { page } = useRoute()
  const session = useStore((s) => s.session)
  const { round } = useMock()
  const trail = useCrumbs(crumbs, title)
  const askInHeader = round === 'plus' && (page?.chrome ?? 'full') === 'full' && !page?.hideAsk
  if (layout === 'phone') {
    return (
      <header style={{ display: 'grid', gap: 12 }}>
        <div className={back ? 'ytop has-back' : 'ytop'}>
          {back && <GlassButton icon="back" label="رجوع" to={back} />}
          <div className="grow">
            <h1 id={id} tabIndex={-1}>{title}</h1>
            {meta && <p className="meta">{metaParts(meta)}</p>}
          </div>
          {/* «+» mode (the default since 2026-11-16): the round button logs, so «اسأل» is a round glass
              button in the header capsule, on every page that has the ask layer (06-review ع-2) */}
          <div className="end">{phoneEnd ?? (page?.chrome === 'bare' ? <ConnPill withSettings={false} /> : <ConnPill ask={askInHeader} />)}</div>
        </div>
        {acts && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>{acts}</div>}
      </header>
    )
  }
  return (
    <header>
      <div className="y-head">
        <div className="grow">
          <h1 id={id} tabIndex={-1}>{title}</h1>
          {meta && <p className="meta">{metaParts(meta)}</p>}
        </div>
        <div className="end">
          {session && <SessionBar />}
          {page?.chrome === 'bare' ? <ConnPill withSettings={false} /> : <>{!page?.hideAsk && <AskCapsule />}<PaletteButton /></>}
          {acts}
        </div>
      </div>
      {/* under the head: the trail of a nested page (the page's own, or the registry's parents) */}
      <RouteCrumbs crumbs={trail} />
    </header>
  )
}
