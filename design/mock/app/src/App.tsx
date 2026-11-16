/* The mock around the app: toolbar, stage (fill or device frame), screen index, window.__mock. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { MotionConfig } from 'motion/react'
import { resetDay, syncSessionFromMock } from '@/data/store'
import { IndexPage } from '@/mock/IndexPage'
import { layoutOf } from '@/mock/layout'
import { applyRoot, getMock, resetMock, setMock, useMock, type Layout } from '@/mock/state'
import { Toolbar } from '@/mock/Toolbar'
import { ROUTES, navigate, useRoute } from '@/router/router'
import { Shell } from '@/shell/Shell'

const DEVICE: Record<390 | 768 | 1440, { w: number; h: number; layout: Layout }> = {
  390: { w: 390, h: 844, layout: 'phone' },
  768: { w: 768, h: 1024, layout: 'tablet' },
  1440: { w: 1440, h: 900, layout: 'desk' },
}

function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    setSize({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [ref])
  return size
}

export default function App() {
  const mock = useMock()
  const route = useRoute()
  const stageRef = useRef<HTMLDivElement>(null)
  const stage = useSize(stageRef)

  useEffect(() => { applyRoot() }, [mock.theme, mock.glass, mock.tall])
  // Layout effects: they run before any page's (passive) effects, so a page that starts a session or
  // closes the day at mount is not undone by the shell's first sync (a parent's useEffect runs after
  // its children's). The store already starts from the mock's time, so the first reset is a no-op.
  useLayoutEffect(() => { resetDay(mock.time) }, [mock.time])
  useLayoutEffect(() => { syncSessionFromMock(mock.session) }, [mock.session])
  useEffect(() => {
    window.__mock = {
      get: getMock, set: setMock, reset: resetMock, go: navigate, ready: () => true,
      // every registered page with its index entries (the sweep and check tools iterate them)
      routes: () => ROUTES.map((r) => ({ id: r.id, path: r.path, title: r.title, group: r.group, nav: r.nav, chrome: r.chrome ?? 'full', index: r.index ?? [] })),
    }
    // on a narrow window the toolbar starts small, unless it was set before
    try { if (!window.localStorage.getItem('yawmi-mock-v2') && !window.localStorage.getItem('yawmi-mock-v1') && window.innerWidth < 700) setMock({ toolbar: 'min' }) } catch { /* optional */ }
  }, [])

  const isIndex = route.path === 'index'
  let body: React.ReactNode
  if (isIndex) {
    body = <IndexPage />
  } else if (mock.size === 'auto') {
    const layout = layoutOf(stage.w)
    body = <Shell layout={layout} style={{ width: '100%', height: mock.tall ? 'auto' : stage.h || '100%' }} />
  } else {
    const d = DEVICE[mock.size]
    const s = Math.min(1, (stage.w - 24) / d.w, (stage.h - 24) / d.h)
    body = (
      <div className={`frame-box ${d.layout}`} style={{ width: d.w * s, height: d.h * s }}>
        <Shell layout={d.layout} frameLabel={`إطار ${d.w}`} style={{ width: d.w, height: d.h, transform: `scale(${s})` }} />
      </div>
    )
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="stage-root">
        <Toolbar onIndex={isIndex} />
        <div ref={stageRef} className={`stage ${mock.size !== 'auto' && !isIndex ? 'framed' : ''}`} style={isIndex ? { overflowY: 'auto' } : undefined}>
          {body}
        </div>
      </div>
    </MotionConfig>
  )
}
