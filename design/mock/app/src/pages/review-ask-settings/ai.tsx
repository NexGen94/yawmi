/* The AI pieces this group shares (from web/src/ai): the consent (a step inside «اسأل», a dialog
   elsewhere), the reply with «تقدير», its days and the cards of its sources, «أسئلة أخرى», and the
   switch used by the consent and the settings. Every reply is an estimate: never therapy, a
   diagnosis or financial advice. */
import { useId, useState, type ReactNode } from 'react'
import { ASK_CONSENT } from '@/data/mock'
import { Button, Dialog, Icon, Skeleton, Sparkline, cx } from '@/ui'
import type { Hue } from '@/data/mock'

/* ---------- a switch (the app has a checkbox «role=switch»; the board has none, so it is built from
   the segmented pill: a track in surface-3, the thumb in ink, mint when on) ---------- */
export function Switch({ label, checked, onChange, disabled, note }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; note?: ReactNode }) {
  const id = useId()
  return (
    <div className="as-switchrow">
      <span className="grow">
        <span id={id} className="as-switch-l">{label}</span>
        {note && <span className="as-switch-n">{note}</span>}
      </span>
      <button type="button" role="switch" aria-checked={checked} aria-labelledby={id} className="as-switch" disabled={disabled} onClick={() => onChange(!checked)}>
        <i aria-hidden="true" />
      </button>
    </div>
  )
}

/* ---------- consent ---------- */
/** What goes to the provider once the consent is given (web/src/ai/ConsentDialog.tsx). */
export const SENT_ITEMS = ['أرقام العادات وتقدّمها', 'أرقام الأهداف والمحطات', 'كلمات اليومية والمزاج', 'العدسات والملاحظات المفعّلة في الذاكرة']

export function ConsentBody({ personal, setPersonal }: { personal: boolean; setPersonal: (v: boolean) => void }) {
  return (
    <div className="as-consent">
      <p>
        الذكاء الاصطناعي يعمل عبر مزوّد خارجي: <b>{ASK_CONSENT.provider}</b>. بعد الموافقة يُرسل إليه:
      </p>
      <ul className="as-list" aria-label="ما يُرسل">
        {SENT_ITEMS.map((s) => <li key={s}><Icon name="check" size="xs" />{s}</li>)}
      </ul>
      <p className="t-label">ولا يُرسل أبداً: {ASK_CONSENT.never.join('، ')}.</p>
      <Switch label="إرسال «رسالتي» و«رؤيتي» أيضاً" note="مغلق افتراضاً. يُرسل النص كما كُتب، ولا يكتب الذكاء الاصطناعي بدلاً عنه." checked={personal} onChange={setPersonal} />
      <p className="t-small">الموافقة قابلة للسحب من الإعدادات في أي وقت.</p>
    </div>
  )
}

/** The consent inside a layer or a card: the step itself, then «موافقة» (the one primary) and «ليس الآن». */
export function ConsentStep({ onConsent, onLater }: { onConsent: (personal: boolean) => void; onLater: () => void }) {
  const [personal, setPersonal] = useState(false)
  return (
    <section className="as-step" aria-labelledby="as-consent-h">
      <div className="card-h" style={{ marginBottom: 6 }}>
        <span className="tile t-foc"><Icon name="key" /></span>
        <div className="grow"><h3 id="as-consent-h">الموافقة على إرسال البيانات</h3><span className="sub">مرة واحدة، قبل أول طلب</span></div>
      </div>
      <ConsentBody personal={personal} setPersonal={setPersonal} />
      <div className="as-acts">
        <Button variant="primary" icon="check" onClick={() => onConsent(personal)}>موافقة</Button>
        <Button variant="tonal" onClick={onLater}>ليس الآن</Button>
      </div>
    </section>
  )
}

/** The same consent as a solid dialog (the review page and the settings). */
export function ConsentDialog({ open, onOpenChange, onConsent }: { open: boolean; onOpenChange: (o: boolean) => void; onConsent: (personal: boolean) => void }) {
  const [personal, setPersonal] = useState(false)
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => { if (o) setPersonal(false); onOpenChange(o) }}
      title={`الموافقة على إرسال البيانات إلى ${ASK_CONSENT.provider}`}
      description="مرة واحدة، قبل أول طلب للذكاء الاصطناعي."
      footer={
        <>
          <Button variant="tonal" onClick={() => onOpenChange(false)}>ليس الآن</Button>
          <Button variant="primary" icon="check" onClick={() => { onConsent(personal); onOpenChange(false) }}>موافقة</Button>
        </>
      }
    >
      <div style={{ marginTop: 14 }}><ConsentBody personal={personal} setPersonal={setPersonal} /></div>
    </Dialog>
  )
}

/** «الذكاء الاصطناعي متوقف حتى الموافقة» with the way to give it (web ConsentNotice). */
export function ConsentNotice({ onEnable, disabled, primary }: { onEnable: () => void; disabled?: boolean; primary?: boolean }) {
  return (
    <div className="as-paused">
      <p><Icon name="pause" size="s" />الذكاء الاصطناعي متوقف حتى الموافقة</p>
      <Button variant={primary ? 'primary' : 'tonal'} size="m" icon="sparkle" disabled={disabled} onClick={onEnable}>تفعيل الذكاء الاصطناعي</Button>
    </div>
  )
}

/* ---------- the reply ---------- */
export interface SourceCard { kind: string; title: string; day?: string; value?: string | null; trend?: number[] }

/** The cards of the sources behind a reply: what each one is, its number or words, its last days. */
export function SourceCards({ cards, days, hue = 'foc' }: { cards: SourceCard[]; days: string[]; hue?: Hue }) {
  return (
    <div className="as-sources">
      <p className="as-days"><Icon name="cal" size="xs" />من أيام: {days.join('، ')}</p>
      <ul className="as-cards" aria-label="مصادر الجواب">
        {cards.map((c, i) => (
          <li key={i} className={cx('as-card', `t-${hue}`)}>
            <span className="as-card-k">{c.kind}{c.day && <> · {c.day}</>}</span>
            <span className="as-card-t">{c.title}</span>
            {(c.value || (c.trend && c.trend.length > 1)) && (
              <span className="as-card-f">
                {c.value && <span className="as-card-v n">{c.value}</span>}
                {c.trend && c.trend.length > 1 && <span className="as-card-s" role="img" aria-label={`آخر الأيام · ${c.title}`}><Sparkline values={c.trend} width={72} height={28} /></span>}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** «أسئلة أخرى»: one question, and behind a quiet button up to three others as chips. A chip becomes
 *  the question, and the one it replaces goes into the chips (web DeeperChips). */
export function DeeperChips({ question, options }: { question: string; options: string[] }) {
  const [shown, setShown] = useState(question)
  const [others, setOthers] = useState(options.slice(0, 3))
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className="as-deeper">
      <p className="as-q" aria-live="polite"><Icon name="chat" size="s" />{shown}</p>
      {others.length > 0 && (
        <>
          <button type="button" className="btn quiet as-more" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
            أسئلة أخرى<Icon name="down" size="s" className={open ? 'as-flip' : ''} />
          </button>
          {open && (
            <div id={id} className="chips" role="group" aria-label="أسئلة أخرى">
              {others.map((q, i) => (
                <button key={q} type="button" className="chip" onClick={() => { setOthers(others.map((x, j) => (j === i ? shown : x))); setShown(q) }}>{q}</button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}

/** A reply: «تقدير», its lines (at most `maxLines`), the days, the source cards, the question. */
export function InsightBlock({ lines, maxLines, days, sources, question, deeper, children, hue }: {
  lines: string[]; maxLines: 1 | 2; days: string[]; sources: SourceCard[]; question?: string; deeper?: string[]; children?: ReactNode; hue?: Hue
}) {
  return (
    <div className="as-insight">
      <p className="as-kicker"><Icon name="sparkle" size="xs" />تقدير</p>
      <div className="as-lines">
        {lines.slice(0, maxLines).map((l) => <p key={l}>{l}</p>)}
      </div>
      <SourceCards cards={sources} days={days} hue={hue} />
      {question && <DeeperChips key={question} question={question} options={deeper ?? []} />}
      {children}
    </div>
  )
}

/** «جارٍ التحليل» in the shape of a reply. */
export function Thinking() {
  return (
    <div className="as-insight" aria-busy="true">
      <p className="as-kicker" role="status"><span className="as-pulse" aria-hidden="true" />جارٍ التحليل</p>
      <Skeleton w="92%" h={16} />
      <Skeleton w="74%" h={16} />
      <div className="as-cards" aria-hidden="true">
        <Skeleton h={84} style={{ borderRadius: 18 }} />
        <Skeleton h={84} style={{ borderRadius: 18 }} />
      </div>
    </div>
  )
}
