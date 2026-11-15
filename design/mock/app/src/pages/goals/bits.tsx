/* Small pieces of the «الأهداف» group, built only from the shared components and tokens.
   - OutcomeName: the code always beside its name (م5، ع11), the code in Readex so O is never 0.
   - DateTile: the board's «الأقرب استحقاقاً» date square: the day big, the month under it.
   - PendingTag: «معلّق · ينتظر Notion», said in words with a cloud (ع22), never colour alone.
   - StatusWord: a dot and the word of the pace. */
import type { ReactNode } from 'react'
import type { Hue, PaceStatus } from '@/data/mock'
import { Code, Icon, cx, hueClass } from '@/ui'
import { daysBetween, monthName, outcomeOf, statusWord } from './model'
import { TODAY } from '@/data/mock'
import { PACE_HUE } from '@/data/mock'

export function OutcomeName({ code, short }: { code: string; short?: boolean }) {
  const o = outcomeOf(code)
  return (
    <span className="gl-oname">
      <Code>{code}</Code>
      {!short && o && <span className="gl-oname-t">{o.title}</span>}
    </span>
  )
}

export function DateTile({ iso, done }: { iso: string; done?: boolean }) {
  const d = daysBetween(TODAY.iso, iso)
  const late = !done && d < 0
  const hue: Hue = done ? 'hab' : late ? 'late' : d <= 3 ? 'moo' : 'foc'
  const day = +iso.slice(8, 10)
  const m = +iso.slice(5, 7)
  const word = late && d === -1 ? 'أمس' : d === 0 ? 'اليوم' : null
  return (
    <span className={cx('gl-date', hueClass(hue))} aria-hidden="true">
      {word ? <b className="gl-date-w">{word}</b> : <b className="n">{day}</b>}
      <small>{word ? `${day} ${monthName(m)}` : monthName(m)}</small>
    </span>
  )
}

/* «Notion» is the one Latin word left in these pages: an open question for the owner (an Arabic word,
   or a written exception: 06-review م1، م-13). Until then it is isolated and kept from translation. */
export function NotionName() {
  return <bdi translate="no">Notion</bdi>
}
/** A sentence of this group with «Notion» in it, the name wrapped as above. */
export function NText({ children }: { children: string }): ReactNode {
  const parts = children.replace(/\u2068|\u2069/g, '').split('Notion')
  return parts.flatMap((p, i) => (i === 0 ? [p] : [<NotionName key={i} />, p]))
}

export function PendingTag({ compact }: { compact?: boolean }) {
  return (
    <span className="gl-pend" title={'حُفظ هنا وينتظر تطبيقه على \u2068Notion\u2069'}>
      <Icon name="cloud" size="xs" />
      {compact ? 'معلّق' : <>معلّق · ينتظر <NotionName /></>}
    </span>
  )
}

export function StatusWord({ status, note }: { status: PaceStatus; note?: string }) {
  return (
    <span className={cx('gl-status', hueClass(PACE_HUE[status]))}>
      <span className="dot" aria-hidden="true" />
      {note ?? statusWord(status)}
    </span>
  )
}
