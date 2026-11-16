/* «اسأل»: one panel for the page, the sheet (390) and the drawer (768, 1440), like web AskPanel.
   Order changed for ع17 (02-ia §2.2): the ready questions first, then the reply, then the composer
   pinned at the bottom (range, field and «سؤال» side by side, as in any conversation).
   The consent is a step INSIDE the panel and nothing loads before it. The reply is an estimate in
   at most two lines, with «من أيام: …», the source cards, one question and «أسئلة أخرى».
   Offline: the field stays, «سؤال» is disabled with its reason beside it (ع8). */
import { useStore, getStore } from '@/data/store'
import { useEffect, useRef } from 'react'
import { ASK_SCOPES } from '@/data/mock'
import { useAskSuggested } from '@/data/domains'
import { useLayout } from '@/mock/layout'
import { useMock } from '@/mock/state'
import { hrefOf } from '@/router/router'
import { Banner, Button, Icon, Segmented, Why, cx } from '@/ui'
import { ConsentNotice, ConsentStep, InsightBlock, Thinking } from './ai'
import { ASK_ANSWERS, ASK_FALLBACK, type AskAnswer } from './mock-extra'
import { THINK_MS, getRas, ras, setAsk, setRas, useRas } from './ras-store'
import './ras.css'

let timer = 0
const NO_DATA: AskAnswer = { lines: ['لا بيانات كافية.'], days: [], sources: [], question: '', deeper: [] }

function answerFor(q: string, empty: boolean): AskAnswer {
  if (empty) return NO_DATA
  return ASK_ANSWERS[q] ?? ASK_FALLBACK
}

/** Sends a question: the consent first if it was never given, then the mock's model. */
export function sendQuestion(q: string, pageState: string) {
  const asked = q.trim()
  if (!asked) return
  window.clearTimeout(timer)
  setAsk({ asked, question: '', saved: false, answer: null })
  if (!getStore().aiConsent) { setAsk({ phase: 'consent' }); return }
  think(pageState)
}
function think(pageState: string) {
  setAsk({ phase: 'loading' })
  timer = window.setTimeout(() => {
    const s = getRas().ask
    if (pageState === 'error') setAsk({ phase: 'error' })
    else setAsk({ phase: 'ok', answer: answerFor(s.asked, pageState === 'empty') })
  }, THINK_MS)
}

export function AskPanel({ mode, onClose }: { mode: 'sheet' | 'drawer' | 'page'; onClose?: () => void }) {
  const { pageState } = useMock()
  const layout = useLayout()
  const ask = useRas((s) => s.ask)
  const lines = useRas((s) => s.lines)
  const consent = useStore((s) => s.aiConsent)
  const offline = pageState === 'offline'
  const empty = pageState === 'empty'
  const field = useRef<HTMLInputElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const busy = ask.phase === 'loading'
  const inConsent = ask.phase === 'consent'

  // a new reply scrolls into view (inside the sheet/drawer body or the page). In a sheet or drawer the
  // question's bubble comes to the top, so the reply reads from its start and the bubble is not cut
  // under the sheet's head (06-review م-12)
  const me = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (ask.phase !== 'ok' && ask.phase !== 'consent' && ask.phase !== 'error') return
    if (mode !== 'page' && me.current) me.current.scrollIntoView({ block: 'start' })
    else end.current?.scrollIntoView({ block: 'nearest' })
  }, [ask.phase, mode])

  const send = (q: string) => sendQuestion(q, pageState)
  const suggested = useAskSuggested()
  const ready = (
    <section className="as-ready" aria-labelledby={`as-ready-${mode}`}>
      {/* h2 on the page (under its h1), h3 inside the sheet or drawer (under the layer's h2) */}
      {mode === 'page' ? <h2 id={`as-ready-${mode}`} className="as-h">أسئلة جاهزة</h2> : <h3 id={`as-ready-${mode}`} className="as-h">أسئلة جاهزة</h3>}
      <div className="as-ready-grid">
        {suggested.map((q) => (
          <button key={q} type="button" className="as-rq" disabled={busy || offline || inConsent} onClick={() => send(q)}>
            <Icon name="sparkle" size="s" />
            <span>{q}</span>
          </button>
        ))}
      </div>
    </section>
  )

  let body = null
  switch (ask.phase) {
    case 'consent':
      body = (
        <ConsentStep
          onConsent={(personal) => { ras.grant(personal); think(pageState) }}
          onLater={() => setAsk({ phase: 'idle' as const, asked: '' })}
        />
      )
      break
    case 'loading':
      body = <Thinking />
      break
    case 'error':
      body = (
        <Banner tone="err" action={<Button variant="quiet" icon="refresh" onClick={() => think(pageState === 'error' ? 'normal' : pageState)}>إعادة المحاولة</Button>}>
          تعذّر التحليل الآن. السؤال باقٍ كما كُتب.
        </Banner>
      )
      break
    case 'ok':
      if (ask.answer) {
        const a = ask.answer
        body = a.sources.length === 0 ? (
          <div className="as-insight"><p className="as-kicker"><Icon name="sparkle" size="xs" />تقدير</p><div className="as-lines"><p>{a.lines[0]}</p></div><p className="t-small">يظهر الجواب حين تُسجَّل أيام في المدى المختار.</p></div>
        ) : (
          <InsightBlock lines={a.lines} maxLines={lines} days={a.days} sources={a.sources} question={a.question} deeper={a.deeper}>
            <div className="as-after">
              {ask.saved ? (
                <p className="as-saved" role="status"><Icon name="check" size="s" />حُفظ في الذاكرة · <a href={hrefOf('settings?section=memory')} onClick={onClose}>الذاكرة</a><button type="button" className="btn quiet" onClick={ras.unsaveNote}>تراجع</button></p>
              ) : (
                <Button variant="tonal" size="m" icon="layers" disabled={offline} onClick={() => ras.saveNote(a.lines.join(' ').slice(0, 300))}>حفظ في الذاكرة</Button>
              )}
            </div>
          </InsightBlock>
        )
      }
      break
  }

  return (
    <div className={cx('as-panel', `as-${mode}`)}>
      <div className="as-thread">
        {empty && ask.phase === 'idle' && (
          <div className="state-msg as-empty">
            <span className="tile t-foc"><Icon name="cal" /></span>
            <h3>لا أيام مسجّلة بعد</h3>
            <p>الجواب «لا بيانات كافية» حتى تُسجَّل عادات أو يوميات في المدى المختار. الأسئلة الجاهزة تعمل بعدها.</p>
          </div>
        )}
        {ready}
        {ask.phase === 'idle' && !consent && <ConsentNotice onEnable={() => setAsk({ phase: 'consent', asked: '' })} />}
        {ask.asked && (
          <div className="as-me" ref={me}><span className="as-bubble">{ask.asked}</span><span className="t-small">{ask.range}</span></div>
        )}
        {body}
        <div ref={end} className="as-end" />
      </div>

      <form
        className={cx('as-composer', mode === 'page' && layout === 'phone' && 'glass strong')}
        data-dock={mode === 'page' ? '' : undefined}
        onSubmit={(e) => {
          e.preventDefault()
          if (ask.question.trim() === '') { setAsk({ hint: true }); field.current?.focus(); return }
          send(ask.question)
        }}
        aria-label="سؤال جديد"
      >
        <Segmented label="المدى" layout={layout === 'phone' || mode !== 'page' ? 'scroll' : 'fill'} value={ask.range} onChange={(id) => setAsk({ range: id })} options={ASK_SCOPES.map((s) => ({ id: s, label: s, disabled: busy }))} />
        <div className="as-field">
          <label htmlFor={`as-q-${mode}`} className="sr">السؤال</label>
          <input
            ref={field}
            data-ask-field
            data-autofocus={mode !== 'page' ? '' : undefined}
            id={`as-q-${mode}`}
            className="field"
            value={ask.question}
            maxLength={500}
            placeholder="سؤال عن الأيام المسجّلة"
            autoComplete="off"
            aria-describedby={ask.hint ? `as-h-${mode}` : undefined}
            onChange={(e) => setAsk({ question: e.target.value, hint: false })}
          />
          <Button type="submit" variant={inConsent ? 'tonal' : 'primary'} icon="send" disabled={busy || offline || inConsent}>سؤال</Button>
        </div>
        {ask.hint && !offline && <p className="field-err" id={`as-h-${mode}`}><Icon name="alert" size="xs" />يُكتب السؤال أولاً، أو يُختار سؤال جاهز.</p>}
        {offline ? (
          mode !== 'page' && <Why>«سؤال» يحتاج اتصالاً. يبقى النص هنا حتى يعود.</Why>
        ) : (
          mode !== 'page' && (
            <a className="as-open" href={hrefOf('ask')} onClick={onClose}>فتح في صفحة<Icon name="chev" size="xs" /></a>
          )
        )}
      </form>
    </div>
  )
}

/** The body the shell puts in the ask sheet (390) and drawer (768, 1440). */
export function AskBody({ onClose, mode }: { onClose: () => void; mode: 'sheet' | 'drawer' }) {
  return <AskPanel mode={mode} onClose={onClose} />
}

/** Resets the thread (a «سؤال جديد» from the page). */
export function newThread() {
  window.clearTimeout(timer)
  setRas((s) => ({ ask: { ...s.ask, phase: 'idle', asked: '', answer: null, saved: false, question: '' } }))
}
