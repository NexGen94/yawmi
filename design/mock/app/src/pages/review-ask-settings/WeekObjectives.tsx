/* «أهداف الأسبوع» في المراجعة الأسبوعية (W23، نمط الأهداف الأسبوعية في Sunsama).
   JTBD: حين أنهي أسبوعي أريد أن أختار واحداً إلى ثلاثة أهداف للأسبوع القادم، كل هدف يخدم هدفاً كبيراً،
   وأن أرى ما كنت قد اخترته للأسبوع الماضي: تحقّق، أو أنقله، أو يبقى مفتوحاً.
   لا حكم: «ما زال مفتوحاً» وصف لا لوم، والنقل بلمسة واحدة وبتراجع. لا خطاب بجنس (مصادر وأسماء أفعال).
   تواريخ ميلادية. الحالة في ras-store (weekObj)، والنص في mock-extra. لا لون إلا برموز tokens. */
import { useState, type FormEvent } from 'react'
import { OUTCOMES } from '@/data/mock'
import { actions } from '@/data/store'
import { Badge, Button, Card, CardHeader, Code, Icon, IconButton, Select, TextField, Why, cx } from '@/ui'
import { WEEK_OBJ_LAST_RANGE, WEEK_OBJ_MAX, WEEK_OBJ_NEXT_RANGE, type WeekObjState } from './mock-extra'
import { ras, useRas } from './ras-store'

const STATE_WORD: Record<WeekObjState, string> = { achieved: 'تحقّق', carried: 'نُقل إلى القادم', open: 'ما زال مفتوحاً' }
const STATE_HUE: Record<WeekObjState, 't-hab' | 't-foc' | 't-ink'> = { achieved: 't-hab', carried: 't-foc', open: 't-ink' }
const STATE_ICON = { achieved: 'check', carried: 'chev', open: 'clock' } as const

export function WeekObjectives() {
  const last = useRas((s) => s.weekObj.last)
  const next = useRas((s) => s.weekObj.next)
  const [text, setText] = useState('')
  const [outcome, setOutcome] = useState(OUTCOMES[0].code)
  const full = next.length >= WEEK_OBJ_MAX
  const ready = text.trim().length > 0 && !full
  const achieved = last.filter((o) => o.state === 'achieved').length
  const carried = last.filter((o) => o.state === 'carried').length
  const open = last.length - achieved - carried

  const add = (e: FormEvent) => {
    e.preventDefault()
    if (!ready) return
    if (ras.addObjective(text, outcome)) {
      setText('')
      actions.toast('أُضيف هدف للأسبوع القادم')
    }
  }

  return (
    <Card aria-labelledby="wo-h" className="wo">
      <CardHeader
        id="wo-h"
        icon="flag"
        hue="foc"
        title="أهداف الأسبوع"
        sub={`من هدف إلى ${WEEK_OBJ_MAX} أهداف للأسبوع القادم، وكل هدف يخدم هدفاً كبيراً`}
        level={2}
      />

      {/* ----- next week ----- */}
      <section className="wo-sec" aria-labelledby="wo-next-h">
        <h3 id="wo-next-h" className="wo-h">
          <span className="grow">{`الأسبوع القادم · ${WEEK_OBJ_NEXT_RANGE}`}</span>
          <Badge hue="foc" tone="hue"><span className="n" aria-live="polite">{`${next.length} من ${WEEK_OBJ_MAX}`}</span></Badge>
        </h3>
        {next.length === 0 ? (
          <p className="t-label">لا أهداف بعد. هدف واحد يكفي للبداية.</p>
        ) : (
          <ol className="wo-list" aria-label="أهداف الأسبوع القادم">
            {next.map((o, i) => (
              <li key={o.id} className="wo-i">
                <span className="tile t-foc n" aria-hidden="true">{i + 1}</span>
                <span className="wo-b">
                  <span className="wo-t">{o.text}</span>
                  <span className="wo-g"><Icon name="link" size="xs" />{'يخدم: '}<Code>{o.outcome}</Code></span>
                </span>
                <IconButton icon="x" label={`حذف هدف الأسبوع: ${o.text}`} onClick={() => ras.removeObjective(o.id)} />
              </li>
            ))}
          </ol>
        )}
        <form className="wo-add" onSubmit={add} aria-label="إضافة هدف للأسبوع القادم">
          <TextField
            label="هدف للأسبوع القادم"
            value={text}
            maxLength={80}
            placeholder="مثل: ثلاث جلسات تركيز عميق"
            disabled={full}
            onChange={(e) => setText(e.target.value)}
          />
          <Select label="يخدم الهدف الكبير" value={outcome} disabled={full} onChange={(e) => setOutcome(e.target.value)}>
            {OUTCOMES.map((o) => <option key={o.code} value={o.code}>{o.title}</option>)}
          </Select>
          <Button type="submit" variant="tonal" icon="plus" disabled={!ready}>إضافة</Button>
        </form>
        {full
          ? <Why>{`بلغت الأهداف ${WEEK_OBJ_MAX}. يُحذف هدف ليُضاف غيره.`}</Why>
          : <p className="t-small wo-hint">هدف قابل للإنجاز في أسبوع، وبصيغة يُجاب عنها بنعم أو لا.</p>}
      </section>

      {/* ----- last week ----- */}
      <section className="wo-sec" aria-labelledby="wo-last-h">
        <h3 id="wo-last-h" className="wo-h">
          <span className="grow">{`الأسبوع الماضي · ${WEEK_OBJ_LAST_RANGE}`}</span>
          <span className="t-small n">{`تحقّق ${achieved} من ${last.length}`}</span>
        </h3>
        <ul className="wo-list" aria-label="أهداف الأسبوع الماضي">
          {last.map((o) => (
            <li key={o.id} className={cx('wo-i', `is-${o.state}`)}>
              <span className={cx('tile', STATE_HUE[o.state])} aria-hidden="true"><Icon name={STATE_ICON[o.state]} /></span>
              <span className="wo-b">
                <span className="wo-t">{o.text}</span>
                <span className="wo-g"><Code>{o.outcome}</Code><span className="wo-st">{STATE_WORD[o.state]}</span></span>
              </span>
              <span className="wo-acts">
                {o.state === 'open' && (
                  <>
                    <Button variant="tonal" size="m" icon="check" aria-label={`تحقّق: ${o.text}`} onClick={() => ras.setLastObjective(o.id, 'achieved')}>تحقّق</Button>
                    <Button variant="quiet" size="m" icon="chev" aria-label={`نقل إلى القادم: ${o.text}`} disabled={full} onClick={() => ras.setLastObjective(o.id, 'carried')}>نقل إلى القادم</Button>
                  </>
                )}
                {o.state === 'achieved' && (
                  <Button variant="quiet" size="m" icon="undo" aria-label={`إعادة فتحه: ${o.text}`} onClick={() => ras.setLastObjective(o.id, 'open')}>إعادة فتحه</Button>
                )}
                {o.state === 'carried' && (
                  <Button variant="quiet" size="m" icon="undo" aria-label={`تراجع عن النقل: ${o.text}`} onClick={() => ras.setLastObjective(o.id, 'open')}>تراجع عن النقل</Button>
                )}
              </span>
            </li>
          ))}
        </ul>
        <p className="t-small wo-hint">{`تحقّق ${achieved} · نُقل ${carried} · ما زال مفتوحاً ${open}. المفتوح لا يعني تقصيراً، ويُنقل بلمسة إن بقي مهماً.`}</p>
        {full && last.some((o) => o.state === 'open') && <Why>النقل يحتاج مكاناً في أهداف الأسبوع القادم، وهي ممتلئة الآن.</Why>}
      </section>
    </Card>
  )
}
