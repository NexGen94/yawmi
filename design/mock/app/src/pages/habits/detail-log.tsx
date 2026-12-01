/* «السجل» (Task 5, N2): every logged day of the habit, newest first, with its state in words, its value,
   time and note; «تعديل» on each row; and «تسجيل يوم فائت» for the last 7 days (R10). One entry layer
   (a sheet at 390, a dialog at 768+) serves the three ways in: a day picked from the last 7, a row's
   «تعديل», and today's note («إضافة ملاحظة» in «اليوم»). A day older than 7 days, and today, take a
   note only: today's state belongs to the «اليوم» card. All reads and writes go through the shared
   log (src/data/habits.ts), so the streak, the rates and the calendar change with it. */
import { withHijri } from '@/lib/hijri'
import { useState } from 'react'
import { TODAY, type Habit, type HabitToday } from '@/data/mock'
import {
  BACKFILL_DAYS, canBackfill, entryOn, habitActions, NOTE_MAX, todayEntry, ENTRY_WORD,
  type EntryState, type HabitEntry, type HabitsState,
} from '@/data/habits'
import { useLayout } from '@/mock/layout'
import { BottomSheet, Button, Card, CardHeader, Chip, Chips, Dialog, Segmented, TextArea, TextField, Why, countWord, unitAfter } from '@/ui'
import { clock } from './hb-format'
import { dayWithName, isoOfOrd, logRows, TODAY_ORD, weekdayOf } from './detail-model'
import { WEEKDAYS, MONTHS } from '@/ui/words'

const valued = (h: Habit) => h.kind === 'count' || h.kind === 'duration'
/** An abstain habit's day reads «نظيف», never «منجزة». */
export const stateWord = (h: Habit, s: EntryState) => (h.kind === 'abstain' && s === 'done' ? 'نظيف' : ENTRY_WORD[s])
const shortDay = (iso: string) => WEEKDAYS[weekdayOf(iso)].replace(/^ال/, '')
const dayMonth = (iso: string) => `${+iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]}`
/** «تسجيل يوم 12 نوفمبر» */
const entryTitle = (iso: string) => (iso === TODAY.iso ? 'ملاحظة اليوم' : `تسجيل يوم ${withHijri(dayMonth(iso))}`)

export const LOG_LOCKED_OFFLINE = 'تعديل السجل وتغيير الهدف يحتاجان اتصالاً.'

/* ---------- the card ---------- */
export function LogCard({ h, t, s, offline, empty, onAdd, onEdit }: {
  h: Habit
  t: HabitToday | undefined
  s: HabitsState
  offline: boolean
  empty: boolean
  onAdd: () => void
  onEdit: (iso: string) => void
}) {
  const [shown, setShown] = useState(8)
  const rows = empty ? [] : logRows(h, s, t)
  const archived = !!h.archived
  // the last 7 days that can still be logged (none for an archived habit)
  const open = !archived && Array.from({ length: BACKFILL_DAYS }, (_, i) => isoOfOrd(TODAY_ORD - 1 - i)).some((iso) => canBackfill(h.code, iso, s).ok)
  return (
    <Card hue={h.hue} className="hb-log" aria-labelledby="hb-log-h">
      <CardHeader
        icon="list" hue={h.hue} title="السجل" level={2} id="hb-log-h"
        sub={rows.length ? `${countWord(rows.length, 'تسجيل')} · الأحدث أولاً` : undefined}
      />
      {rows.length === 0 ? (
        <p className="t-label hb-log-none">لا تسجيلات بعد. تظهر هنا الأيام مع قيمها وملاحظاتها.</p>
      ) : (
        <ul className="hb-log-list">
          {rows.slice(0, shown).map((e) => (
            // a row opens a form only when something there can be saved: today (its note), a day of the
            // last 7 (R10), or a logged day (its note); a synthetic «فائتة» older than 7 days cannot
            <LogRow key={e.iso} h={h} e={e} onEdit={() => onEdit(e.iso)} readOnly={archived || !(e.iso === TODAY.iso || canBackfill(h.code, e.iso, s).ok || !!entryOn(h.code, e.iso, s))} />
          ))}
        </ul>
      )}
      {rows.length > shown && (
        <Button variant="quiet" icon="down" onClick={() => setShown((n) => n + 14)}>عرض أقدم</Button>
      )}
      <div className="hb-log-add">
        {/* a quiet button, never the page's primary (research §3.1) */}
        <Button variant="tonal" icon="plus" onClick={onAdd} disabled={!open || offline}>تسجيل يوم فائت</Button>
        {archived ? <Why>مؤرشفة · لا تُسجَّل.</Why> : offline ? <Why>{LOG_LOCKED_OFFLINE}</Why> : !open ? <Why>لا يوم مجدول في الأيام السبعة الأخيرة.</Why> : <p className="t-small">الأيام السبعة الأخيرة فقط، منذ بداية العادة.</p>}
      </div>
    </Card>
  )
}

function LogRow({ h, e, onEdit, readOnly }: { h: Habit; e: HabitEntry; onEdit: () => void; readOnly: boolean }) {
  const isToday = e.iso === TODAY.iso
  // today with a note but nothing logged yet is not «فائتة»: the day is still open
  const open = isToday && e.state === 'missed'
  const value = valued(h) && e.value != null && (e.state === 'done' || e.state === 'partial')
    ? `${e.value} ${unitAfter(e.value, h.unit)}`
    : null
  const meta = [value, e.at ? clock(e.at) : null, e.pending ? 'بانتظار الإرسال' : null].filter(Boolean).join(' · ')
  return (
    <li className="hb-log-row" data-s={open ? 'open' : e.state}>
      <span className="hb-log-d" aria-hidden="true">
        <b className="n">{+e.iso.slice(8, 10)}</b>
        <span>{isToday ? 'اليوم' : shortDay(e.iso)}</span>
      </span>
      <span className="hb-log-t">
        <span className="hb-log-s">
          <i className="hb-log-mk" aria-hidden="true" />
          <span className="sr">{isToday ? 'اليوم' : dayWithName(e.iso)}: </span>
          <b>{open ? 'لم تُسجَّل بعد' : stateWord(h, e.state)}</b>
          {meta && <span className="hb-log-m">{meta}</span>}
        </span>
        {e.note && <span className="hb-log-n">{e.note}</span>}
      </span>
      {!readOnly && (
        <Button variant="quiet" icon="edit" onClick={onEdit} aria-label={`تعديل ${isToday ? 'ملاحظة اليوم' : `يوم ${dayMonth(e.iso)}`}`}>تعديل</Button>
      )}
    </li>
  )
}

/* ---------- the entry layer ---------- */
/** `which`: 'pick' (a day of the last 7 is chosen in the layer), 'today' (today's note), or a day. */
export function EntryLayer({ h, t, s, which, offline, onClose }: {
  h: Habit
  t: HabitToday | undefined
  s: HabitsState
  which: string | null
  offline: boolean
  onClose: () => void
}) {
  const layout = useLayout()
  const open = !!which
  const body = which ? <EntryForm key={`${h.code}-${which}`} h={h} t={t} s={s} which={which} offline={offline} onDone={onClose} /> : null
  const title = which === 'pick' ? 'تسجيل يوم فائت' : which ? entryTitle(which === 'today' ? TODAY.iso : which) : ''
  const description = `${h.title}.`
  const onOpenChange = (o: boolean) => { if (!o) onClose() }
  if (layout === 'phone') return <BottomSheet open={open} onOpenChange={onOpenChange} title={title} description={description}>{body}</BottomSheet>
  return <Dialog open={open} onOpenChange={onOpenChange} title={title} description={description}>{body}</Dialog>
}

/** The states a past day can take for this habit. */
function stateOptions(h: Habit): EntryState[] {
  if (h.kind === 'abstain') return ['done', 'slip', 'vacation']
  if (valued(h) && h.period === 'day') return ['done', 'partial', 'skipped', 'vacation', 'missed']
  return ['done', 'skipped', 'vacation', 'missed']
}
/** The last 7 days, newest first, each with whether it can be logged. */
function lastDays(code: string, s: HabitsState) {
  return Array.from({ length: BACKFILL_DAYS }, (_, i) => isoOfOrd(TODAY_ORD - 1 - i)).map((iso) => ({ iso, ...canBackfill(code, iso, s) }))
}

function EntryForm({ h, t, s, which, offline, onDone }: { h: Habit; t: HabitToday | undefined; s: HabitsState; which: string; offline: boolean; onDone: () => void }) {
  const days = lastDays(h.code, s)
  // «تسجيل يوم فائت» opens on the newest day still missed (else the newest that can be logged)
  const firstPick = () => {
    const ok = days.filter((d) => d.ok)
    const missed = ok.find((d) => { const e = entryOn(h.code, d.iso, s); return !e || e.state === 'missed' || e.state === 'slip' })
    return (missed ?? ok[0])?.iso ?? days[0].iso
  }
  const [iso, setIso] = useState<string>(which === 'pick' ? firstPick() : which === 'today' ? TODAY.iso : which)
  const isToday = iso === TODAY.iso
  const existing = isToday ? todayEntry(h.code, t, s) : entryOn(h.code, iso, s)
  const back = isToday ? { ok: false, why: 'حالة اليوم تُسجَّل من بطاقة «اليوم»؛ هنا ملاحظته.' } : canBackfill(h.code, iso, s)
  const full = back.ok && !offline
  const opts = stateOptions(h)
  // a missed day opens on «منجزة» (the reason to back-fill it); a logged day on its own state
  const startState: EntryState = existing && existing.state !== 'missed' && opts.includes(existing.state) ? existing.state : 'done'
  const [state, setState] = useState<EntryState>(startState)
  const [value, setValue] = useState<string>(String(existing?.value ?? (valued(h) && h.period === 'day' ? h.target : '')))
  const [note, setNote] = useState(existing?.note ?? '')
  const [at, setAt] = useState(existing?.at ?? '')
  const [err, setErr] = useState<string | undefined>()

  const pick = (d: string) => {
    setIso(d)
    const e = entryOn(h.code, d, s)
    setState(e && e.state !== 'missed' && opts.includes(e.state) ? e.state : 'done')
    setValue(String(e?.value ?? (valued(h) && h.period === 'day' ? h.target : '')))
    setNote(e?.note ?? '')
    setAt(e?.at ?? '')
    setErr(undefined)
  }
  const needsValue = valued(h) && h.period === 'day' && (state === 'done' || state === 'partial')
  const save = () => {
    if (!full) {
      // a note alone: today, a day older than 7 days, or offline for today
      habitActions.setNote(h.code, iso, note)
      onDone()
      return
    }
    let v: number | undefined
    if (needsValue) {
      v = Number(value)
      if (!Number.isFinite(v) || v <= 0) { setErr(`القيمة عدد أكبر من صفر (${h.unit}).`); return }
      // one rule for the total, the chart and the rate: «منجزة» is the target or more, «جزء من الهدف» less
      if (state === 'partial' && v >= h.target) { setErr(`جزء من الهدف أقل من ${countWord(h.target, h.unit)}.`); return }
      if (state === 'done' && v < h.target) { setErr(`«منجزة» تعني ${countWord(h.target, h.unit)} أو أكثر؛ أقل من ذلك «جزء من الهدف».`); return }
    } else if (state === 'done') v = 1
    habitActions.setEntry(h.code, iso, { state, value: v, note, at: at || undefined })
    onDone()
  }
  const noteOnlyWhy = isToday ? back.why : offline && back.ok ? LOG_LOCKED_OFFLINE : back.why
  // offline, a past day's note is an edit of the log too; today's note is part of logging (it works)
  const canSave = full || isToday || (!offline && !!entryOn(h.code, iso, s))

  return (
    <div className="hb-entry">
      {which === 'pick' && (
        <div className="hb-entry-days">
          <Chips label="اليوم">
            {days.map((d) => (
              <Chip key={d.iso} on={d.iso === iso} disabled={!d.ok} onClick={() => pick(d.iso)} label={`${dayWithName(d.iso)}${d.ok ? '' : ` · ${d.why ?? ''}`}`}>
                {`${shortDay(d.iso)} ${+d.iso.slice(8, 10)}`}
              </Chip>
            ))}
          </Chips>
          <p className="t-small">الأيام السبعة الأخيرة فقط، منذ بداية العادة.{days.some((d) => !d.ok) ? ' الأيام غير المجدولة معطّلة.' : ''}</p>
        </div>
      )}
      {which === 'pick' && <h3 className="hb-entry-h">{entryTitle(iso)}</h3>}
      {full ? (
        <>
          <div>
            <span className="field-l" id="hb-entry-st">الحالة</span>
            <Segmented label="الحالة" layout="scroll" value={state} onChange={(v) => { setState(v as EntryState); setErr(undefined) }} options={opts.map((o) => ({ id: o, label: stateWord(h, o) }))} />
          </div>
          {needsValue && (
            <TextField
              label={`القيمة · ${h.unit}`} type="number" inputMode="numeric" min={0} step={h.step ?? 1}
              value={value} onChange={(e) => { setValue(e.target.value); setErr(undefined) }}
              hint={`الهدف ${countWord(h.target, h.unit)}.`} error={err}
            />
          )}
        </>
      ) : (
        noteOnlyWhy && <Why>{noteOnlyWhy}</Why>
      )}
      <TextArea
        label="ملاحظة اليوم" rows={3} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)}
        hint={`اختيارية، حتى ${countWord(NOTE_MAX, 'حرف')}. ${note.length}/${NOTE_MAX}`}
      />
      {full && h.kind !== 'abstain' && (state === 'done' || state === 'partial') && (
        <TextField label="الوقت (اختياري)" type="time" value={at} onChange={(e) => setAt(e.target.value)} />
      )}
      <div className="hb-entry-acts">
        <Button variant="primary" icon="check" onClick={save} disabled={!canSave}>{full ? 'حفظ السجل' : 'حفظ الملاحظة'}</Button>
        <Button variant="quiet" onClick={onDone}>إلغاء</Button>
      </div>
      {!canSave && noteOnlyWhy !== LOG_LOCKED_OFFLINE && <Why>{offline ? LOG_LOCKED_OFFLINE : 'لا تسجيل لهذا اليوم تُعلَّق عليه ملاحظة.'}</Why>}
    </div>
  )
}
