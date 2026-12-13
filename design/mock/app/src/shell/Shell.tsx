/* The app shell of «يومي» in «بلّور الليل»: the glass tab bar and round button at 390, the glass icon
   rail at 768, the glass side panel (82%) at 1440; the running session bar, «اسأل» with Ctrl+J and
   «/», the connection state, the toasts, the update banner. It routes by hash and never wipes itself:
   the page states live inside the content. Pages do not edit this folder. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { actions, useStore } from '@/data/store'
import { LayoutContext, OverlayRootContext } from '@/mock/layout'
import { useMock, setMock, type Layout } from '@/mock/state'
import { LAYERS, NAV_GROUPS, hrefOf, navigate, setQuery as setRouteQuery, useDocumentTitle, useRoute } from '@/router/router'
import type { NavKey } from '@/router/types'
import { BottomSheet, BrandMark, Drawer, FaceDefs, Icon, Kbd, Segmented, ToastHost } from '@/ui'
import NotFoundPage from '@/pages/day/NotFoundPage'
import { useConnection } from './PageHeader'
import { CommandPalette } from './CommandPalette'
import { isPaletteOpen, openPalette, togglePalette } from './palette-state'
import { PendingPill } from './PendingPill'
import { QuickLogList } from './QuickLog'
import { ShortcutsDialog } from './ShortcutsDialog'
import { SessionBar } from './SessionBar'

/* ---------- which tab is active ---------- */
type TabKey = 'home' | 'day' | 'progress' | 'sessions'
function tabOf(nav: NavKey): TabKey | null {
  if (nav === 'home') return nav
  if (nav === 'day' || nav === 'calendar') return 'day'
  if (nav === 'habits' || nav === 'tasks' || nav === 'goals' || nav === 'review') return 'progress'
  if (nav === 'focus' || nav === 'breath' || nav === 'meditate') return 'sessions'
  return null
}
const TABS: { key: TabKey; label: string; icon: 'home' | 'sun' | 'chart' | 'timer'; to: string }[] = [
  { key: 'home', label: 'الرئيسية', icon: 'home', to: 'home' },
  { key: 'day', label: 'اليوم', icon: 'sun', to: 'day' },
  { key: 'progress', label: 'التقدّم', icon: 'chart', to: 'habits' },
  { key: 'sessions', label: 'الجلسات', icon: 'timer', to: 'focus' },
]

function TabBar({ active, showAsk }: { active: TabKey | null; showAsk: boolean }) {
  const { round } = useMock()
  return (
    <nav className="y-tabs" aria-label="التنقل الرئيسي">
      <div className="tabbar glass">
        {TABS.map((t) => (
          <a key={t.key} href={hrefOf(t.to)} className="tab" aria-current={active === t.key ? 'page' : undefined}>
            {active === t.key && <span className="tab-pill" aria-hidden="true" />}
            <span className="tab-in"><Icon name={t.icon} />{t.label}</span>
          </a>
        ))}
      </div>
      {round === 'ask' ? (
        <button type="button" className="roundbtn glass" aria-label="اسأل" onClick={() => askOrFocus(showAsk)}><Icon name="chat" /></button>
      ) : (
        <button type="button" className="roundbtn glass" data-round="log" aria-label="تسجيل سريع" onClick={() => actions.openQuickLog()}><Icon name="plus" /></button>
      )}
    </nav>
  )
}

function Rail({ nav }: { nav: NavKey }) {
  const c = useConnection()
  return (
    <nav className="y-rail glass strong" aria-label="التنقل الرئيسي">
      <div className="rail-brand"><BrandMark size={30} /><span className="sr">يومي</span></div>
      <button type="button" className="rail-log" aria-label="تسجيل عادة" aria-keyshortcuts="N" onClick={() => actions.openQuickLog()}><Icon name="plus" /></button>
      {NAV_GROUPS.map((g, gi) => (
        <div key={g.title} style={{ display: 'contents' }}>
          {gi > 0 && <div className="rail-sep" aria-hidden="true" />}
          {g.items.map((it) => (
            <a key={it.key} href={hrefOf(it.to)} className="rail-item" aria-current={nav === it.key ? 'page' : undefined}>
              <Icon name={it.icon} />{it.label}
            </a>
          ))}
        </div>
      ))}
      <div className="rail-foot">
        <button type="button" className="rail-item" aria-keyshortcuts="Control+K" onClick={() => openPalette()}><Icon name="search" />الأوامر</button>
        <a href={hrefOf('ask')} className="rail-item" aria-current={nav === 'ask' ? 'page' : undefined}><Icon name="chat" />اسأل</a>
        <button type="button" className="rail-item" aria-keyshortcuts="?" onClick={() => actions.openShortcuts()}><Icon name="grid" />الاختصارات</button>
        <a href={hrefOf('settings')} className="rail-item" aria-current={nav === 'settings' ? 'page' : undefined}><Icon name="gear" />الإعدادات</a>
        <div className="rail-conn"><span className={`live ${c.offline ? 'off' : ''}`} aria-hidden="true" />{c.word}{c.count > 0 && <span>{c.count} ينتظر</span>}</div>
      </div>
    </nav>
  )
}

function Side({ nav }: { nav: NavKey }) {
  const c = useConnection()
  return (
    <aside className="y-side glass strong" aria-label="التنقل الرئيسي">
      <div className="y-brand"><BrandMark />يومي</div>
      <button type="button" className="y-log" aria-keyshortcuts="N" onClick={() => actions.openQuickLog()}><Icon name="plus" />تسجيل عادة<Kbd>N</Kbd></button>
      <nav aria-label="الصفحات" style={{ display: 'contents' }}>
        {NAV_GROUPS.map((g) => (
          <div key={g.title} style={{ display: 'contents' }}>
            <div className="y-grp" aria-hidden="true">{g.title}</div>
            {g.items.map((it) => (
              <a key={it.key} href={hrefOf(it.to)} className="y-nav" aria-current={nav === it.key ? 'page' : undefined}>
                <Icon name={it.icon} />{it.label}{it.kbd && <Kbd>{it.kbd}</Kbd>}
              </a>
            ))}
          </div>
        ))}
      </nav>
      <div className="y-side-foot">
        <button type="button" className="y-nav" aria-keyshortcuts="Control+K" onClick={() => openPalette()}><Icon name="search" />لوحة الأوامر<Kbd>Ctrl+K</Kbd></button>
        <a href={hrefOf('ask')} className="y-nav" aria-current={nav === 'ask' ? 'page' : undefined}><Icon name="chat" />اسأل<Kbd>Ctrl+J</Kbd></a>
        <button type="button" className="y-nav" aria-keyshortcuts="?" onClick={() => actions.openShortcuts()}><Icon name="grid" />الاختصارات<Kbd>?</Kbd></button>
        <a href={hrefOf('settings')} className="y-nav" aria-current={nav === 'settings' ? 'page' : undefined}><Icon name="gear" />الإعدادات</a>
        <div className="y-conn" role="status"><span className={`live ${c.offline ? 'off' : ''}`} aria-hidden="true" />{c.word}{c.detail && ` · ${c.detail}`}</div>
      </div>
    </aside>
  )
}

/** On a phone, the pages of «التقدّم» and «الجلسات» open with a link switcher between them. The
 *  features round made them four (العادات · المهام · الأهداف · المراجعة) and three (التركيز · التنفّس ·
 *  التأمل); the options come from NAV_GROUPS, one list for the switch, the rail and the side panel. */
const SWITCH: Partial<Record<TabKey, string>> = { day: 'اليوم', progress: 'التقدّم', sessions: 'الجلسات' }
function SectionSwitch({ nav }: { nav: NavKey }) {
  const tab = tabOf(nav)
  const title = tab ? SWITCH[tab] : undefined
  if (!title) return null
  // «اليوم» and «التقويم» are the two pages of the day tab (W8); the group «يومي» also holds «الرئيسية»
  const items = (NAV_GROUPS.find((g) => g.title === (tab === 'day' ? 'يومي' : title))?.items ?? []).filter((it) => tab !== 'day' || it.key !== 'home')
  return <Segmented className="section-switch" label={title} value={nav as string} options={items.map((it) => ({ id: it.key, label: it.label, to: it.to }))} />
}

function UpdateBanner() {
  const { update } = useMock()
  if (!update) return null
  return (
    <div className="update glass" role="status">
      <Icon name="refresh" />
      <span className="grow">نسخة جديدة متاحة</span>
      <button type="button" className="btn quiet" onClick={() => setMock({ update: false })}>تحديث الآن</button>
    </div>
  )
}

function QuickPop() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    ref.current?.querySelector<HTMLElement>('.hcheck, a')?.focus()
    return () => before?.focus()
  }, [])
  return (
    <div ref={ref} className="qlog-pop glass strong" role="region" aria-label="تسجيل عادة">
      <div className="ov-head"><h2 className="grow">تسجيل عادة</h2><button type="button" className="icbtn" aria-label="إغلاق" onClick={() => actions.openQuickLog(false)}><Icon name="x" /></button></div>
      <QuickLogList />
    </div>
  )
}

const ASK_DESCRIPTION = 'سؤال عن الأيام المسجّلة، والجواب بمصادره.'

/* ---------- the toast over a sticky bottom bar ----------
   A page's sticky bottom bar (the day's save panel, the habit editor's save bar, the ask composer)
   carries `data-dock`. While a toast shows, the floating layer is lifted above the highest dock in
   view, so «سُجّلت · تراجع» never covers «حفظ» (and stays above the tab bar, which sits lower). */
function useFloatLift(appRef: React.RefObject<HTMLDivElement | null>, floatRef: React.RefObject<HTMLDivElement | null>, scrollRef: React.RefObject<HTMLDivElement | null>) {
  const toasts = useStore((s) => s.toasts.length)
  const route = useRoute()
  useLayoutEffect(() => {
    const app = appRef.current, float = floatRef.current, scroller = scrollRef.current
    if (!app || !float) return
    const docks = toasts ? [...app.querySelectorAll<HTMLElement>('[data-dock]')] : []
    const place = () => {
      float.style.bottom = ''
      if (!toasts) return
      const a = app.getBoundingClientRect()
      const scale = a.width / (app.offsetWidth || a.width) || 1
      let lift = 0
      docks.forEach((d) => {
        const r = d.getBoundingClientRect()
        if (!r.height || r.bottom <= a.top || r.top >= a.bottom) return
        lift = Math.max(lift, (a.bottom - r.top) / scale + 10)
      })
      const base = parseFloat(getComputedStyle(float).bottom) || 0
      if (lift > base) float.style.bottom = `${Math.round(lift)}px`
    }
    place()
    if (!toasts || !docks.length) return
    scroller?.addEventListener('scroll', place, { passive: true })
    window.addEventListener('resize', place)
    return () => {
      scroller?.removeEventListener('scroll', place)
      window.removeEventListener('resize', place)
    }
  }, [toasts, route.path, appRef, floatRef, scrollRef])
}

/* ---------- a focused field never hides under a sticky dock or the tab bar (06-review A2) ----------
   The tallest dock in view is measured into --dock-h on .app (ResizeObserver), which sets the scroll
   padding of .app-scroll, so the browser scrolls a focused field above the dock and the tab bar. And
   when the focus lands under them anyway (a field the browser thinks is in view), it is scrolled up. */
function useDockClearance(appRef: React.RefObject<HTMLDivElement | null>, scrollRef: React.RefObject<HTMLDivElement | null>, layout: Layout) {
  const route = useRoute()
  useLayoutEffect(() => {
    const app = appRef.current, scroller = scrollRef.current
    if (!app || !scroller) return
    const float = app.querySelector<HTMLElement>('.y-float')
    const bars = () => app.querySelectorAll<HTMLElement>('[data-dock], .y-float > .sessbar, .y-float > .y-queue, .y-float > .update')
    const measure = () => {
      let h = 0
      app.querySelectorAll<HTMLElement>('[data-dock]').forEach((d) => { h = Math.max(h, d.offsetHeight) })
      app.style.setProperty('--dock-h', `${h}px`)
      // the bars that float over the end of the page (the running session, «بلا اتصال», the update banner): the page's
      // bottom padding covers them, so the last row and the quick-add chips are never hidden under the stack
      let f = 0
      let n = 0
      float?.querySelectorAll<HTMLElement>(':scope > .sessbar, :scope > .y-queue, :scope > .update').forEach((b) => { f += b.offsetHeight; n++ })
      app.style.setProperty('--float-h', `${n ? f + n * 8 : 0}px`)
      // a page with its own add action or a sticky save dock does not also carry the round «+» (fewer bars stacked)
      app.toggleAttribute('data-no-fab', !!scroller.querySelector('[data-dock], [data-own-add]'))
    }
    measure()
    const ro = new ResizeObserver(measure)
    bars().forEach((d) => ro.observe(d))
    const mo = new MutationObserver(() => {
      ro.disconnect()
      bars().forEach((d) => ro.observe(d))
      measure()
    })
    mo.observe(scroller, { childList: true, subtree: true })
    if (float) mo.observe(float, { childList: true })
    const onFocus = (e: FocusEvent) => {
      const el = e.target as HTMLElement
      if (!el || el.closest('[data-dock]') || !scroller.contains(el)) return
      // only a keyboard focus is scrolled clear of the docks: a mouse press focuses too, and scrolling
      // under the pointer then lost the click (a toast raises the dock limit) (final wave)
      try { if (!el.matches(':focus-visible')) return } catch { /* no :focus-visible: keep the scroll */ }
      const a = app.getBoundingClientRect()
      const scale = a.width / (app.offsetWidth || a.width) || 1
      let limit = a.bottom
      app.querySelectorAll<HTMLElement>('[data-dock], .y-tabs, .y-float > *').forEach((d) => {
        const r = d.getBoundingClientRect()
        if (r.height && r.top < limit && r.bottom > a.top) limit = Math.min(limit, r.top)
      })
      const r = el.getBoundingClientRect()
      const over = r.bottom + 12 - limit
      if (over > 0 && r.top - over > a.top) scroller.scrollBy({ top: over / scale })
    }
    scroller.addEventListener('focusin', onFocus)
    return () => { ro.disconnect(); mo.disconnect(); scroller.removeEventListener('focusin', onFocus); app.removeAttribute('data-no-fab') }
  }, [appRef, scrollRef, route.path, layout])
}

function AskPlaceholder() {
  return <p className="t-label">محتوى «اسأل» غير متاح في هذه النسخة.</p>
}


/* ---------- keyboard: Ctrl+K opens the command palette, Ctrl+J and «/» open «اسأل»; G then H D A T O; N logs ---------- */
/** «اسأل» where the page has no layer for it: the ask page moves the focus to its own field
 *  (02-ia §2.1), the bare pairing page does nothing. */
function askOrFocus(showAsk: boolean) {
  if (showAsk) return actions.openAsk()
  document.querySelector<HTMLElement>('.as-composer textarea, .as-composer input')?.focus()
}

function useShortcuts(layout: Layout, showAsk: boolean) {
  const singleKeys = useStore((s) => s.singleKeys)
  useEffect(() => {
    let g = false
    let gt = 0
    const typing = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
    const onKey = (e: KeyboardEvent) => {
      // Ctrl+K (Cmd+K): the command palette, from anywhere, also inside a field (the common practice; «اسأل» is its first command).
      // Ctrl+/ stays as a quiet alias of it.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.code === 'KeyK' || e.code === 'Slash')) { e.preventDefault(); togglePalette(); return }
      // Ctrl+J (Cmd+J): «اسأل». With the command palette open it closes the palette first, so the ask layer never stacks on a second dialog.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === 'KeyJ') { e.preventDefault(); if (isPaletteOpen()) openPalette(false); askOrFocus(showAsk); return }
      // Alt+Z: «تراجع» of the toast on screen, reachable without walking to it (06-review B9)
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyZ') { if (actions.undoLast()) e.preventDefault(); return }
      // the single-key shortcuts can be turned off in «هذا الجهاز» (WCAG 2.1.4, 06-review م13)
      if (!singleKeys) return
      if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === '/') { e.preventDefault(); askOrFocus(showAsk); return }
      // (م13) «؟» (Arabic keyboards) and «?» open the shortcuts dialog; a one-key shortcut, so the setting above turns it off
      if (e.key === '?' || e.key === '؟') { e.preventDefault(); actions.openShortcuts(); return }
      if (g) {
        const map: Record<string, string> = { KeyH: 'home', KeyD: 'day', KeyC: 'calendar', KeyA: 'habits', KeyT: 'tasks', KeyO: 'goals' }
        if (map[e.code]) { e.preventDefault(); navigate(map[e.code]) }
        g = false
        return
      }
      if (e.code === 'KeyG') { g = true; window.clearTimeout(gt); gt = window.setTimeout(() => (g = false), 1200); return }
      if (e.code === 'KeyN' && layout !== 'phone') { e.preventDefault(); actions.openQuickLog() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [layout, showAsk, singleKeys])
}

export function Shell({ layout, style, frameLabel }: { layout: Layout; style?: React.CSSProperties; frameLabel?: string }) {
  const route = useRoute()
  const mock = useMock()
  const session = useStore((s) => s.session)
  const askOpen = useStore((s) => s.askOpen)
  const quickOpen = useStore((s) => s.quickLogOpen)
  const appRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const floatRef = useRef<HTMLDivElement>(null)
  const [root, setRoot] = useState<HTMLElement | null>(null)
  useEffect(() => setRoot(appRef.current), [])
  const page = route.page
  const showAsk = (page?.chrome ?? 'full') !== 'bare' && !page?.hideAsk
  useShortcuts(layout, showAsk)
  useFloatLift(appRef, floatRef, scrollRef)
  useDockClearance(appRef, scrollRef, layout)
  // a page without the ask layer (the ask page, pairing) never keeps it open for the next page
  useEffect(() => { if (!showAsk && askOpen) actions.openAsk(false) }, [showAsk, askOpen])
  useDocumentTitle(page?.title ?? 'غير موجودة')
  // a new page starts at the top, and the focus moves to its title (the h1 the <main> is named by), so a
  // screen reader says where it is and Tab starts from the page, not from a link that left (06-review م5)
  const firstPath = useRef(true)
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 })
    if (firstPath.current) { firstPath.current = false; return }
    const t = window.setTimeout(() => appRef.current?.querySelector<HTMLElement>('#page-title')?.focus({ preventScroll: true }), 0)
    return () => window.clearTimeout(t)
  }, [route.path])
  // Escape closes the quick-log panel on desk/tablet (the sheet closes itself)
  useEffect(() => {
    if (!quickOpen || layout === 'phone') return
    const k = (e: KeyboardEvent) => e.key === 'Escape' && actions.openQuickLog(false)
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [quickOpen, layout])

  const chrome = page?.chrome ?? 'full'
  const nav = page?.nav ?? null
  const aurora = page?.aurora ?? 'time'
  const auClass = aurora === 'breath' ? 'au-breath' : aurora === 'none' ? '' : `au-${mock.time}`
  const Page = page?.component
  const Ask = LAYERS.ask ?? AskPlaceholder

  // an unknown hash renders the day group's designed «الصفحة غير موجودة» (also registered at #not-found)
  const Shown = Page ?? NotFoundPage
  const content: ReactNode = <Shown params={route.params} query={route.query} setQuery={setRouteQuery} />

  return (
    <LayoutContext.Provider value={layout}>
      <OverlayRootContext.Provider value={root}>
        <div ref={appRef} className="app" dir="rtl" lang="ar" data-layout={layout} data-chrome={chrome} data-session={session && layout === 'phone' ? '' : undefined} style={style} aria-label={frameLabel}>
          <FaceDefs />
          <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus() }}>تخطي إلى المحتوى</a>
          {auClass && <div className={`y-au ${auClass}`} aria-hidden="true" />}
          <div className="app-scroll" ref={scrollRef}>
            <main id="main" tabIndex={-1} className="page" aria-labelledby="page-title">
              {layout === 'phone' && chrome === 'full' && <SectionSwitch nav={nav} />}
              {content}
            </main>
          </div>

          {chrome === 'full' && layout === 'desk' && <Side nav={nav} />}
          {chrome === 'full' && layout === 'tablet' && <Rail nav={nav} />}
          {layout === 'phone' && chrome !== 'immersive' && <div className="y-edge" aria-hidden="true" />}
          {layout === 'phone' && chrome === 'full' && <TabBar active={tabOf(nav)} showAsk={showAsk} />}

          {/* the shell's polite live region for short statuses (loading…), separate from the toasts */}
          <div className="sr" role="status" aria-live="polite" data-announce="" />
          <div className="y-float" ref={floatRef}>
            <PendingPill />
            {layout === 'phone' && session && chrome === 'full' && <SessionBar />}
            <UpdateBanner />
            <ToastHost />
          </div>

          {/* «اسأل»: a full-height sheet on a phone, a drawer from the end side elsewhere */}
          {showAsk && layout === 'phone' && (
            <BottomSheet full open={askOpen} onOpenChange={(o) => actions.openAsk(o)} title="اسأل" description={ASK_DESCRIPTION}>
              <Ask onClose={() => actions.openAsk(false)} mode="sheet" />
            </BottomSheet>
          )}
          {showAsk && layout !== 'phone' && (
            <Drawer open={askOpen} onOpenChange={(o) => actions.openAsk(o)} title="اسأل" description={ASK_DESCRIPTION}>
              <Ask onClose={() => actions.openAsk(false)} mode="drawer" />
            </Drawer>
          )}

          <ShortcutsDialog />
          <CommandPalette onAsk={() => askOrFocus(showAsk)} showAsk={showAsk} />

          {/* quick log: the «+» sheet on a phone, a panel under «تسجيل عادة» elsewhere */}
          {layout === 'phone' ? (
            <BottomSheet open={quickOpen} onOpenChange={(o) => actions.openQuickLog(o)} title="تسجيل سريع" description="العادات الباقية اليوم، والمجموعة الحالية أولاً.">
              <QuickLogList />
            </BottomSheet>
          ) : (
            quickOpen && (
              <QuickPop />
            )
          )}
        </div>
      </OverlayRootContext.Provider>
    </LayoutContext.Provider>
  )
}
