/* خط اليوم: كتل ملوّنة على سكة عمودية، لكل كتلة أيقونة بحسب نوعها (عادة، مهمة، جلسة، راحة)،
   وخط «الآن» الحيّ، والكتلة الجارية مبرزة. السكة عند بداية السطر، فهي على اليمين في العربية.
   قائمة مرتّبة بالأزمنة، لا لوحة رسم: كل عنصر بوقته ونوعه واسمه، والحالي يحمل aria-current="time".
   النوع بالأيقونة والكلمة معاً، لا باللون وحده. الوقت من ساعة المحاكاة، فيتبدل مع شريط الأدوات. */
import { useEffect, useRef, type CSSProperties } from 'react'
import { useDay } from '@/mock/day'
import { Button, Card, CardHeader, Disclosure, Icon } from '@/ui'
import { clockOf, lenOf, lenSpoken } from './fmt'
import { DAY_BLOCKS, KIND_HUE, KIND_WORD, type BlockKind, type DayBlock } from './mock-extra'
import './timeline.css'

type State = 'past' | 'now' | 'next' | 'later'
type Row = { type: 'block'; b: DayBlock; state: State } | { type: 'now' }

/** The blocks with their state at `now`, and the «الآن» line between two blocks when none holds it. */
export function rowsAt(blocks: DayBlock[], now: number): { rows: Row[]; current: DayBlock | null; next: DayBlock | null } {
  const sorted = [...blocks].sort((a, b) => a.start - b.start)
  const current = sorted.find((b) => b.start <= now && now < b.start + b.dur) ?? null
  const next = sorted.find((b) => b.start > now) ?? null
  const rows: Row[] = []
  let lineDone = !!current
  for (const b of sorted) {
    if (!lineDone && b.start > now) { rows.push({ type: 'now' }); lineDone = true }
    rows.push({ type: 'block', b, state: b === current ? 'now' : b === next ? 'next' : b.start + b.dur <= now ? 'past' : 'later' })
  }
  if (!lineDone) rows.push({ type: 'now' })
  return { rows, current, next }
}

const KINDS: BlockKind[] = ['habit', 'task', 'session', 'rest']
const KIND_ICON = { habit: 'flame', task: 'tasks', session: 'timer', rest: 'leaf' } as const

function Legend() {
  return (
    <ul className="tl-legend" aria-label="أنواع الكتل">
      {KINDS.map((k) => (
        <li key={k} className={`t-${KIND_HUE[k]}`}><span className="tl-mini" aria-hidden="true"><Icon name={KIND_ICON[k]} size="xs" /></span>{KIND_WORD[k]}</li>
      ))}
    </ul>
  )
}

function Rail({ now, blocks }: { now: number; blocks: DayBlock[] }) {
  const { rows } = rowsAt(blocks, now)
  const box = useRef<HTMLDivElement>(null)

  // the list opens on the current block (inside its own box: the page does not jump)
  useEffect(() => {
    const c = box.current
    if (!c) return
    const run = () => {
      if (!c.clientHeight) return false
      const el = c.querySelector<HTMLElement>('[data-focus="1"]')
      if (el) c.scrollTop = Math.max(0, el.offsetTop - c.clientHeight / 2 + el.offsetHeight / 2)
      return true
    }
    if (run()) return
    const ro = new ResizeObserver(() => { if (run()) ro.disconnect() })
    ro.observe(c)
    return () => ro.disconnect()
  }, [now, blocks])

  return (
    <div className="tl-scroll" ref={box} tabIndex={0} role="region" aria-label="خط اليوم، يتمرّر بالأسهم">
      <ol className="tl" aria-label="جدول اليوم بالأزمنة">
        {rows.map((r) => {
          if (r.type === 'now') {
            return (
              <li key="now" className="tl-nowrow" data-focus="1" aria-label={`الآن ${clockOf(now)}`}>
                <span className="tl-time"><b className="now-tag n">{clockOf(now)}</b></span>
                <span className="tl-dot" aria-hidden="true" />
                <span className="tl-nowline" aria-hidden="true" />
              </li>
            )
          }
          const { b, state } = r
          const hue = KIND_HUE[b.kind]
          const pct = state === 'now' ? Math.min(90, Math.max(10, ((now - b.start) / b.dur) * 100)) : 0
          const h = Math.round(Math.min(132, Math.max(64, b.dur * 1.3)))
          const word = state === 'now' ? 'جارية الآن' : state === 'next' ? 'التالية' : state === 'past' ? 'مضت' : ''
          return (
            <li
              key={b.id} className={`tl-b t-${hue}`} data-kind={b.kind} data-state={state} data-focus={state === 'now' ? '1' : undefined}
              aria-current={state === 'now' ? 'time' : undefined} style={{ '--tl-h': `${h}px` } as CSSProperties}
            >
              <span className="tl-time"><time className="n">{clockOf(b.start)}</time><small className="n">{lenOf(b.dur)}</small></span>
              <span className="tl-node" aria-hidden="true"><Icon name={KIND_ICON[b.kind]} size="s" /></span>
              <div className="tl-card">
                <p className="tl-title"><Icon name={b.icon} size="s" className="tl-ico" />{b.title}</p>
                <p className="tl-sub">
                  <span>{KIND_WORD[b.kind]}</span>
                  {word && <span className={state === 'now' ? 'now-tag' : 'tl-word'}>{word}</span>}
                </p>
                <span className="sr">{`${KIND_WORD[b.kind]}: ${b.title}، من ${clockOf(b.start)} إلى ${clockOf(b.start + b.dur)}، ${lenSpoken(b.dur)}${word ? `، ${word}` : ''}`}</span>
                {state === 'now' && <i className="tl-line" aria-hidden="true" style={{ insetBlockStart: `max(${pct}%, 42px)` }} />}
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

/** `card`: the side column of a desk. `fold`: one folded line under the page head (tablet and phone). */
export function DayTimeline({ empty, mode, openByDefault }: { empty: boolean; mode: 'card' | 'fold'; openByDefault?: boolean }) {
  const { minutes, clockLong } = useDay()
  const blocks = empty ? [] : DAY_BLOCKS
  const { current, next } = rowsAt(blocks, minutes)
  const note = empty ? 'لا شيء مجدول' : current ? `الآن: ${current.title}` : next ? `التالي: ${next.title} ${clockOf(next.start)}` : 'انتهت كتل اليوم'

  const body = empty ? (
    <div className="tl-empty">
      <p className="t-label">لا شيء مجدول لهذا اليوم بعد. العادات والمهام والجلسات تظهر هنا بأوقاتها حين تُجدول.</p>
      <Button variant="tonal" size="m" icon="cal" to="calendar?view=week">فتح التقويم</Button>
    </div>
  ) : (
    <>
      <Legend />
      <p className="tl-now-line" role="status">
        <span className="n">{clockLong}</span>
        {current && <> · الآن: <b>{current.title}</b></>}
        {next && <> · التالي: <b>{next.title}</b> <span className="n">{clockOf(next.start)}</span></>}
      </p>
      <Rail now={minutes} blocks={blocks} />
    </>
  )

  if (mode === 'fold') {
    return (
      <div className="dy-ctxline tl-fold">
        <Disclosure summary="خط اليوم" note={note} icon="clock" defaultOpen={openByDefault}>
          <div className="tl-body"><h2 className="sr">خط اليوم</h2>{body}</div>
        </Disclosure>
      </div>
    )
  }
  return (
    <Card as="section" aria-labelledby="tl-h" className="tl-card-wrap">
      <CardHeader
        icon="clock" hue="foc" id="tl-h" title="خط اليوم" sub="الكتل بأوقاتها، والآن بينها" level={2}
        end={!empty ? <Button variant="quiet" size="m" to="calendar?view=week">التقويم</Button> : undefined}
      />
      <div className="tl-body">{body}</div>
    </Card>
  )
}
