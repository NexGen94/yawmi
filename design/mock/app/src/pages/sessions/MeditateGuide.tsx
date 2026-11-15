/* «كيف أتأمل؟» (features round, N6; research §4.3): the six illustrated steps, «أخطاء شائعة», the
   length, the safety line and the sources (folded). A glass sheet on a phone, a solid dialog at 768+;
   the shared layers move the focus in and give it back to the header button on close.
   The six line icons are the research's drawings (64 grid, 2.5 stroke, the teal of the habit for the
   anchor and the return), never mirrored in RTL: they have no direction. `StepIcon id="seat"` (the
   seated figure seen from the front) is also the quiet mark of the idle card and the check-in. */
import type { ReactNode } from 'react'
import { useLayout } from '@/mock/layout'
import { BottomSheet, Button, Dialog, Disclosure, cx } from '@/ui'
import {
  MEDITATE_DURATION_NOTE, MEDITATE_GUIDE_INTRO, MEDITATE_MISTAKES, MEDITATE_SAFETY, MEDITATE_SOURCES, MEDITATE_STEPS,
  MEDITATE_VS_BREATH, type StepIcon as StepIconId,
} from './meditate-extra'

/* `ac` = the accent stroke, `acf` = the accent fill (sessions.css: var(--bre)) */
const DRAW: Record<StepIconId, ReactNode> = {
  seat: (
    <>
      <circle cx="32" cy="13" r="6" />
      <path d="M23 42C23 30 26 22 32 22s9 8 9 20" />
      <path d="M13 47c0-5 9-7 19-4 10-3 19-1 19 4 0 4-8 7-19 7s-19-3-19-7z" />
      <path className="ac" d="M9 58h46" />
    </>
  ),
  spine: (
    <>
      <path className="ac" d="M32 3v7M28.5 6.5 32 3l3.5 3.5" />
      <circle cx="32" cy="19" r="6" />
      <rect x="25" y="30" width="14" height="7" rx="3.5" />
      <rect x="25" y="40" width="14" height="7" rx="3.5" />
      <rect x="25" y="50" width="14" height="7" rx="3.5" />
      <path className="ac" d="M15 60h34" />
    </>
  ),
  hand: (
    <>
      <path d="M20 36V16a3 3 0 0 1 6 0v14" />
      <path d="M26 30V10a3 3 0 0 1 6 0v20" />
      <path d="M32 30V12a3 3 0 0 1 6 0v18" />
      <path d="M38 30V18a3 3 0 0 1 6 0v22c0 10-6 17-14 17-7 0-11-4-15-10l-6-9a3 3 0 0 1 5-3l6 6" />
      <path className="ac" d="M14 61h36" />
    </>
  ),
  anchor: (
    <>
      <path d="M5 34c6-11 13-11 19 0s14 11 20 0 8-8 15 0" />
      <circle className="acf" cx="32" cy="34" r="3.2" />
      <circle className="ac" cx="32" cy="34" r="9" strokeDasharray="2 4" />
    </>
  ),
  return: (
    <>
      <circle className="acf" cx="26" cy="50" r="3.2" />
      <circle className="ac" cx="26" cy="50" r="8" strokeDasharray="2 4" />
      <path d="M26 41C26 33 30 27 38 24" strokeDasharray="1 5" />
      <path d="M36 26a5 5 0 0 1 3-9 7 7 0 0 1 13 1 4.5 4.5 0 0 1 1 8z" />
      <path className="ac" d="M52 28C56 38 48 49 36 51M40 46l-5 5 6 3" />
    </>
  ),
  open: (
    <>
      <path d="M8 38c8-12 40-12 48 0" />
      <path d="M8 38c8 10 40 10 48 0" />
      <circle className="ac" cx="32" cy="38" r="6" />
      <path d="M32 10v6M18 15l3 5M46 15l-3 5" />
    </>
  ),
}

/** One of the six step drawings. Decorative (aria-hidden): the step's title says what it shows. At
 *  32 px or less the stroke rises to 3 (research §4.3). */
export function StepIcon({ id, size = 56, className }: { id: StepIconId; size?: number; className?: string }) {
  return (
    <svg
      className={cx('mt-ico', className)}
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={size <= 32 ? 3 : 2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {DRAW[id]}
    </svg>
  )
}

function GuideBody() {
  return (
    <div className="mt-guide">
      <ol className="mt-steps">
        {MEDITATE_STEPS.map((s, i) => (
          <li key={s.icon} className="mt-step">
            <span className="mt-tile"><StepIcon id={s.icon} /></span>
            <div className="mt-step-t">
              <h3><span className="mt-step-n n" aria-hidden="true">{i + 1}</span>{s.title}</h3>
              <p>{s.text}</p>
              {s.icon === 'anchor' && <p className="mt-vs">{MEDITATE_VS_BREATH}</p>}
            </div>
          </li>
        ))}
      </ol>
      <section className="mt-box" aria-labelledby="mt-mist-h">
        <h3 id="mt-mist-h">أخطاء شائعة</h3>
        <ul>
          {MEDITATE_MISTAKES.map((m) => <li key={m.lead}><b>{m.lead}:</b> {m.text}</li>)}
        </ul>
      </section>
      <section className="mt-box" aria-labelledby="mt-len-h">
        <h3 id="mt-len-h">المدة</h3>
        <p>{MEDITATE_DURATION_NOTE}</p>
      </section>
      <p className="safety">{MEDITATE_SAFETY}</p>
      <Disclosure summary="المصادر">
        <ul className="mt-sources">{MEDITATE_SOURCES.map((s) => <li key={s} lang="en" dir="ltr">{s}</li>)}</ul>
      </Disclosure>
    </div>
  )
}

/** The explainer layer. `onStart` closes it and starts a session with the current choice. */
export default function MeditateGuide({ open, onOpenChange, onStart, startDisabled }: { open: boolean; onOpenChange: (o: boolean) => void; onStart: () => void; startDisabled?: boolean }) {
  const layout = useLayout()
  const footer = (
    <div className="mt-guide-acts">
      <Button variant="tonal" icon="play" onClick={onStart} disabled={startDisabled}>بدء التأمل</Button>
      <Button variant="quiet" onClick={() => onOpenChange(false)}>إغلاق</Button>
    </div>
  )
  if (layout === 'phone') {
    return (
      <BottomSheet open={open} onOpenChange={onOpenChange} title="كيف أتأمل؟" description={MEDITATE_GUIDE_INTRO} footer={footer}>
        <GuideBody />
      </BottomSheet>
    )
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="كيف أتأمل؟" description={MEDITATE_GUIDE_INTRO} footer={footer}>
      <GuideBody />
    </Dialog>
  )
}
