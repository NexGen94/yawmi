/* المراجعة · السجل (web JournalTimeline + MonthCard, feature 15). Fixes ع15: a timeline grouped by
   week, newest first, each day one card with its mood face, feelings, and the morning and evening
   parts labelled; the month in one sentence with the commitment line. The first slot is today: when
   its journal is the next step, the one primary button is there. Six days at first, then «عرض المزيد». */
import { withHijri } from '@/lib/hijri'
import { useState } from 'react'
import { useDay } from '@/mock/day'
import { useLayout } from '@/mock/layout'
import { Badge, Button, Card, CardHeader, GroupHeader, Icon, SegBar, Skeleton, StateFrame, countWord } from '@/ui'
import { MoodMark } from './mood-charts'
import { JOURNAL_DAYS, MONTH_CARDS, type JournalDay } from './mock-extra'

const PAGE = 6

function Entry({ d }: { d: JournalDay }) {
  return (
    <article className="rv-entry" aria-labelledby={`je-${d.iso}`}>
      <header className="rv-entry-h">
        <h4 id={`je-${d.iso}`}>{withHijri(d.day)}</h4>
        {d.mood != null && <MoodMark value={d.mood} />}
      </header>
      {d.feelings.length > 0 && (
        <ul className="rv-feel" aria-label="المشاعر">{d.feelings.map((f) => <li key={f}><Badge>{f}</Badge></li>)}</ul>
      )}
      <div className="rv-parts">
        {d.morning && (
          <div className="rv-part t-moo">
            <span className="rv-part-k"><Icon name="sun" size="xs" />الصباح</span>
            <dl>
              <div><dt>الأولويات</dt><dd>{d.morning.priorities.join('، ')}</dd></div>
              {d.morning.minutes && <div><dt>الدقائق المقررة</dt><dd><span className="n">{d.morning.minutes}</span> دقيقة</dd></div>}
            </dl>
          </div>
        )}
        {d.evening && (
          <div className="rv-part t-foc">
            <span className="rv-part-k"><Icon name="moon" size="xs" />المساء</span>
            <dl>
              {d.evening.win && <div><dt>إنجاز اليوم</dt><dd>{d.evening.win}</dd></div>}
              {d.evening.learned && <div><dt>تعلّمت</dt><dd>{d.evening.learned}</dd></div>}
              {d.evening.note && <div><dt>ملاحظة</dt><dd>{d.evening.note}</dd></div>}
            </dl>
          </div>
        )}
      </div>
    </article>
  )
}

/** Today, the first slot of the timeline: what is written, and the next step when it is a journal. */
function TodaySlot() {
  const day = useDay()
  let sub: string
  let act = null
  if (day.next === 'morning') {
    sub = 'يومية الصباح لم تُكتب بعد'
    act = <Button variant="primary" size="m" icon="sun" to="day/morning">بدء يومية الصباح</Button>
  } else if (day.next === 'close') {
    sub = 'الصباح محفوظ · المساء لم يُكتب'
    act = <Button variant="primary" size="m" icon="moon" to="day/evening">إغلاق اليوم</Button>
  } else if (day.next === 'closed') {
    sub = 'الصباح والمساء محفوظان'
    act = <Button variant="tonal" size="m" icon="edit" to="day/evening">عرض الإغلاق</Button>
  } else {
    sub = 'الصباح محفوظ · المساء بعد 3:00 مساءً'
    act = <Button variant="tonal" size="m" icon="sun" to="day/morning">عرض يومية الصباح</Button>
  }
  return (
    <div className="rv-entry rv-entry-today">
      <CardHeader className="rv-wrap" icon="pen" hue="moo" title={withHijri('اليوم، الأحد 15 نوفمبر')} sub={sub} level={3} end={act} />
    </div>
  )
}

function Months() {
  return (
    <div className="rv-col">
      {MONTH_CARDS.map((m) => {
        const pct = Math.round((m.commitment.reached / m.commitment.total) * 100)
        return (
          <Card key={m.month} aria-labelledby={`jm-${m.month}`}>
            <CardHeader id={`jm-${m.month}`} icon="cal" hue="foc" title={m.month} sub="الشهر في جملة" level={3} />
            <p className="rv-month">{m.sentence}</p>
            <SegBar value={pct} inset icon="check" caption="الالتزام بالعادات اليومية" spoken={`الالتزام بالعادات اليومية في ${m.month}: ${pct} بالمئة، ${m.commitment.reached} من ${m.commitment.total}`} />
            <p className="t-small rv-under">{`${m.commitment.reached} من ${m.commitment.total} يوماً`}</p>
          </Card>
        )
      })}
    </div>
  )
}

function Timeline() {
  const [shown, setShown] = useState(PAGE)
  const visible = JOURNAL_DAYS.slice(0, shown)
  const weeks = [...new Set(visible.map((d) => d.week))]
  return (
    <Card aria-labelledby="jt-h">
      <CardHeader id="jt-h" icon="book" hue="moo" title="الإدخالات" sub="الأحدث أولاً، مجمّعة بالأسبوع" level={2} />
      <div className="rv-timeline">
        <TodaySlot />
        {weeks.map((w) => (
          <section key={w} className="rv-week" aria-label={withHijri(w)}>
            <GroupHeader title={withHijri(w)} level={3}><span className="grow" /><span>{countWord(visible.filter((d) => d.week === w).length, 'يوم')}</span></GroupHeader>
            {visible.filter((d) => d.week === w).map((d) => <Entry key={d.iso} d={d} />)}
          </section>
        ))}
      </div>
      {JOURNAL_DAYS.length > shown && <Button variant="tonal" icon="down" wide onClick={() => setShown(shown + PAGE)}>عرض المزيد</Button>}
    </Card>
  )
}

export default function ReviewJournal() {
  const layout = useLayout()
  const empty = {
    icon: 'book' as const,
    hue: 'moo' as const,
    title: 'لا إدخالات بعد',
    text: 'تظهر هنا يوميات الصباح والمساء، الأحدث أولاً ومجمّعة بالأسبوع، ومعها الشهر في جملة.',
    action: <Button variant="primary" icon="sun" to="day/morning">بدء يومية الصباح</Button>,
  }
  const skel = (
    <div className={layout === 'desk' ? 'rv-grid' : 'rv-col'}>
      <div className="rv-col">{[150, 170, 170].map((h, i) => <Skeleton key={i} card h={h} shape="card" />)}</div>
      {layout === 'desk' && <Skeleton card h={200} shape="card" />}
    </div>
  )
  const props = { skeleton: skel, empty, errorText: 'تعذّر تحديث السجل الآن. هذه آخر نسخة محفوظة.', offlineText: 'السجل من آخر نسخة على هذا الجهاز. ما يُكتب بلا اتصال يُرسل عند عودته.' }
  if (layout === 'desk') {
    return (
      <StateFrame {...props}>
        <div className="rv-grid"><Timeline /><Months /></div>
      </StateFrame>
    )
  }
  return (
    <StateFrame {...props}>
      <div className="rv-col"><Timeline /><Months /></div>
    </StateFrame>
  )
}
