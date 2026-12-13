/* تخطيط الأسبوع بالساعات: تُسحب مهمة بلا موعد من القائمة إلى ساعة في الأسبوع فتصير كتلة زمنية.
   ثلاث طرق متكافئة: السحب بالمؤشر (ويبدأ من المقبض على اللمس)، أو اختيار المهمة ثم Enter على الساعة،
   أو لمس المهمة ثم لمس الساعة. الحالة محاكاة (planner.ts)، وكل تغيير بإشعار وتراجع (Alt+Z).
   الشبكة بنمط grid: خلية واحدة في تسلسل Tab، والأسهم تتبع الاتجاه البصري (اليمين اليوم السابق)،
   والأعلى والأسفل ساعة، وHome/End أول الأسبوع وآخره، وPageUp/PageDown أول اليوم وآخره، وDelete يزيل كتلة.
   الأيام والساعات بالميلادي وحده. لا لوم: ما لا يتّسع يُقال عن الساعة، لا عن الشخص. */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { actions } from '@/data/store'
import type { Task } from '@/data/tasks'
import { useDay } from '@/mock/day'
import { useLayout } from '@/mock/layout'
import { Button, Card, CardHeader, Icon, Kbd, cx } from '@/ui'
import { MONTHS } from '@/ui/words'
import { WEEKDAY_FULL } from '../habits/hb-format'
import { clockOf, lenOf } from '../day/fmt'
import { KIND_HUE, type DayBlock } from '../day/mock-extra'
import { DEFAULT_EST, FIRST_HOUR, HOURS, LAST_HOUR, LIST_LIMIT, fixedItems, hourLabel } from './mock-extra'
import type { SessionItem } from './model'
import { occupancy, parseSlot, plannerActions, slotKey, spanOf, usePlacements, whyNot, type Slot } from './planner'

const dayNum = (iso: string) => +iso.slice(8, 10)
const dayWord = (iso: string) => WEEKDAY_FULL[new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, dayNum(iso))).getUTCDay()]
const dayMonth = (iso: string) => `${dayNum(iso)} ${MONTHS[+iso.slice(5, 7) - 1]}`
const estOf = (t: Task) => t.estimateMin ?? DEFAULT_EST

interface Drag { id: string; x: number; y: number; slot: Slot | null }

export function WeekPlanner({ days, tasks, todayIso, isRest, focusIso, sessionsOf }: {
  /** the seven days of the visible week, Sunday first */
  days: string[]
  /** the day selected in the week strip: the one column the phone shows */
  focusIso: string
  /** the sessions of a day: they sit in the grid beside the day's blocks */
  sessionsOf: (iso: string) => SessionItem[]
  /** every task: the planner takes the open ones */
  tasks: Task[]
  todayIso: string
  isRest: (iso: string) => boolean
}) {
  const placements = usePlacements()
  const { minutes } = useDay()
  const phone = useLayout() === 'phone'
  // on a phone ONE day column (the selected one) instead of a sideways-scrolling grid of seven
  const cols = phone && days.includes(focusIso) ? [focusIso] : days
  const nowHour = Math.floor(minutes / 60) + 1
  const [sel, setSel] = useState<string | null>(null)
  const [cur, setCur] = useState<Slot>({ iso: days.includes(todayIso) ? todayIso : days[0], hour: 9 })
  const [drag, setDrag] = useState<Drag | null>(null)
  const [more, setMore] = useState(false)
  const [note, setNote] = useState('')
  const gridRef = useRef<HTMLDivElement>(null)
  const wantFocus = useRef(false)
  const justDragged = useRef(false)
  const stop = useRef<(() => void) | null>(null)

  const open = useMemo(() => tasks.filter((t) => !t.done), [tasks])
  const byId = useMemo(() => new Map(open.map((t) => [t.id, t])), [open])
  const spanById = (id: string) => spanOf(byId.get(id)?.estimateMin)
  // the timed items already in the week: the hour each starts in, and the hours it runs on into
  const fx = new Map<string, { start: DayBlock[]; cont: DayBlock[] }>()
  for (const iso of days) {
    for (const b of fixedItems(iso, todayIso, sessionsOf(iso))) {
      const first = Math.floor(b.start / 60)
      const last = Math.floor((b.start + b.dur - 1) / 60)
      for (let h = first; h <= last; h++) {
        const k = slotKey(iso, h)
        const e = fx.get(k) ?? { start: [], cont: [] }
        ;(h === first ? e.start : e.cont).push(b)
        fx.set(k, e)
      }
    }
  }
  const rules = { todayIso, nowHour, isRest, busy: (s: Slot) => fx.has(slotKey(s.iso, s.hour)) }
  const taken = occupancy(placements, spanById)

  // a placed task that was completed elsewhere leaves the planner on its own
  const unplaced = open.filter((t) => !placements[t.id])
  const placedTasks = open.filter((t) => placements[t.id]).sort((a, b) => placements[a.id].iso.localeCompare(placements[b.id].iso) || placements[a.id].hour - placements[b.id].hour)
  const shown = more ? unplaced : unplaced.slice(0, LIST_LIMIT)
  const selTask = sel ? byId.get(sel) : undefined

  // keep the roving cell inside the visible week
  useEffect(() => { if (!cols.includes(cur.iso)) setCur({ iso: cols[0], hour: cur.hour }) }, [cols, cur])
  useEffect(() => () => stop.current?.(), [])
  useEffect(() => {
    if (!wantFocus.current) return
    wantFocus.current = false
    gridRef.current?.querySelector<HTMLElement>(`[data-slot="${slotKey(cur.iso, cur.hour)}"]`)?.focus()
  }, [cur])

  const label = (id: string) => byId.get(id)?.title ?? ''
  const when = (s: Slot) => `${dayWord(s.iso)} ${dayMonth(s.iso)}، ${hourLabel(s.hour)}`

  /** Book `id` into `slot`, or say calmly why not. Returns whether it was booked. */
  const tryPlace = (id: string, slot: Slot): boolean => {
    const t = byId.get(id)
    if (!t) return false
    const why = whyNot(id, spanOf(t.estimateMin), slot, placements, spanById, rules)
    if (why) { actions.toast(why); setNote(why); return false }
    const prev = placements[id]
    plannerActions.place(id, slot)
    actions.toast(`«${t.title}» في ${when(slot)}`, { undo: () => plannerActions.restore(id, prev) })
    setNote(`وُضعت «${t.title}» في ${when(slot)}`)
    setSel(null)
    return true
  }
  const unplace = (id: string) => {
    const prev = placements[id]
    if (!prev) return
    plannerActions.remove(id)
    actions.toast(`«${label(id)}» عادت إلى القائمة`, { undo: () => plannerActions.restore(id, prev) })
    setNote(`عادت «${label(id)}» إلى القائمة`)
    if (sel === id) setSel(null)
  }

  /* ---------- the pointer drag ---------- */
  const slotAt = (x: number, y: number): Slot | null => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-slot]')
    return el?.dataset.slot ? parseSlot(el.dataset.slot) : null
  }
  const startDrag = (e: React.PointerEvent, t: Task) => {
    if (e.button !== 0) return
    // on touch only the handle drags, so the list can still scroll with a finger
    if (e.pointerType === 'touch' && !(e.target as HTMLElement).closest('[data-handle]')) return
    const sx = e.clientX
    const sy = e.clientY
    let active = false
    const end = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      stop.current = null
    }
    const move = (ev: PointerEvent) => {
      if (!active && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return
      active = true
      ev.preventDefault()
      setDrag({ id: t.id, x: ev.clientX, y: ev.clientY, slot: slotAt(ev.clientX, ev.clientY) })
    }
    const up = (ev: PointerEvent) => {
      end()
      if (!active) return
      justDragged.current = true
      setTimeout(() => { justDragged.current = false }, 0)
      const s = slotAt(ev.clientX, ev.clientY)
      setDrag(null)
      if (s) { tryPlace(t.id, s); setCur(s) }
    }
    const cancel = () => { end(); setDrag(null) }
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    stop.current = end
  }

  const pick = (id: string) => {
    if (justDragged.current) return
    setSel((s) => (s === id ? null : id))
    setNote(sel === id ? '' : `«${label(id)}» مختارة. المطلوب اختيار ساعة في الجدول ثم Enter.`)
  }

  /* ---------- the keyboard ---------- */
  const onKey = (e: React.KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const rtl = (e.currentTarget.closest('[dir]') as HTMLElement | null)?.dir !== 'ltr'
    const i = cols.indexOf(cur.iso)
    const last = cols.length - 1
    let next: Slot | null = null
    switch (e.key) {
      // RTL: the right edge is the earlier day, so ArrowRight steps back and ArrowLeft steps forward
      case 'ArrowRight': next = { ...cur, iso: cols[Math.max(0, Math.min(last, i + (rtl ? -1 : 1)))] }; break
      case 'ArrowLeft': next = { ...cur, iso: cols[Math.max(0, Math.min(last, i + (rtl ? 1 : -1)))] }; break
      case 'ArrowUp': next = { ...cur, hour: Math.max(FIRST_HOUR, cur.hour - 1) }; break
      case 'ArrowDown': next = { ...cur, hour: Math.min(LAST_HOUR, cur.hour + 1) }; break
      case 'Home': next = { ...cur, iso: cols[0] }; break
      case 'End': next = { ...cur, iso: cols[last] }; break
      case 'PageUp': next = { ...cur, hour: FIRST_HOUR }; break
      case 'PageDown': next = { ...cur, hour: LAST_HOUR }; break
      case 'Enter':
      case ' ': {
        e.preventDefault()
        const occ = taken.get(slotKey(cur.iso, cur.hour))
        if (selTask) tryPlace(selTask.id, cur)
        else if (occ) { setSel(occ.id); setNote(`«${label(occ.id)}» مختارة للتحريك. المطلوب اختيار ساعة جديدة ثم Enter، أو Delete للإزالة.`) }
        else setNote('المطلوب اختيار مهمة من القائمة أولاً، ثم الرجوع إلى الساعة والضغط على Enter.')
        return
      }
      case 'Delete':
      case 'Backspace': {
        const occ = taken.get(slotKey(cur.iso, cur.hour))
        if (occ) { e.preventDefault(); unplace(occ.id) }
        return
      }
      case 'Escape':
        if (sel) { e.preventDefault(); setSel(null); setNote('أُلغي الاختيار') }
        return
      default: return
    }
    e.preventDefault()
    wantFocus.current = true
    setCur(next)
  }

  const slotName = (iso: string, hour: number) => {
    const occ = taken.get(slotKey(iso, hour))
    const f = fx.get(slotKey(iso, hour))
    const fxNames = f ? [...f.start, ...f.cont].map((b) => `${b.title} ${clockOf(b.start)}`).join('، ') : ''
    const state = occ ? `${label(occ.id)}، محجوزة` : fxNames ? `فيها: ${fxNames}` : isRest(iso) ? 'يوم راحة' : iso < todayIso || (iso === todayIso && hour < nowHour) ? 'مضت' : 'متاحة'
    return `${dayWord(iso)} ${dayMonth(iso)}، ${hourLabel(hour)}: ${state}`
  }

  const dragTask = drag ? byId.get(drag.id) : undefined
  const ghostOk = drag?.slot && dragTask ? !whyNot(drag.id, spanOf(dragTask.estimateMin), drag.slot, placements, spanById, rules) : false
  const rtlNow = gridRef.current ? getComputedStyle(gridRef.current).direction !== 'ltr' : true

  const listItem = (t: Task, placed?: Slot) => {
    const on = sel === t.id
    return (
      <li key={t.id} className={cx('wp-item', on && 'on', drag?.id === t.id && 'lift')} onPointerDown={placed ? undefined : (e) => startDrag(e, t)}>
        {!placed && <span className="wp-handle" data-handle aria-hidden="true"><Icon name="grid" size="s" /></span>}
        <button type="button" className="wp-pick" aria-pressed={on} onClick={() => pick(t.id)}>
          <span className="wp-t">{t.title}</span>
          <span className="wp-s">
            {placed ? <>{dayWord(placed.iso)} {dayMonth(placed.iso)} · {hourLabel(placed.hour)} · </> : null}
            <span className="n">{lenOf(estOf(t))}</span>
            {t.due && !placed && <> · {t.due === todayIso ? 'مستحقة اليوم' : t.due < todayIso ? 'سابقة' : `تُستحق ${dayMonth(t.due)}`}</>}
          </span>
        </button>
        {placed && <Button variant="quiet" size="m" icon="x" aria-label={`إزالة «${t.title}» من الجدول`} onClick={() => unplace(t.id)}>إزالة</Button>}
      </li>
    )
  }

  return (
    <Card as="section" aria-labelledby="wp-h" className="wp">
      <CardHeader icon="clock" hue="foc" id="wp-h" title="حجز ساعات للمهام" sub="سحب مهمة إلى ساعة، أو اختيارها ثم Enter على الساعة" level={2} />
      <div className="wp-body">
        <aside className="wp-side" aria-label="مهام بلا موعد">
          <h3 className="wp-sh">بلا موعد <span className="n">{unplaced.length}</span></h3>
          {unplaced.length === 0 ? (
            <p className="t-label wp-none">كل المهام المفتوحة لها ساعة. أسبوع منظّم.</p>
          ) : (
            <ul className="wp-list">{shown.map((t) => listItem(t))}</ul>
          )}
          {unplaced.length > LIST_LIMIT && (
            <Button variant="quiet" size="m" onClick={() => setMore((m) => !m)}>{more ? 'عرض أقل' : `عرض المزيد (${unplaced.length - LIST_LIMIT})`}</Button>
          )}
          {placedTasks.length > 0 && (
            <>
              <h3 className="wp-sh">محجوزة <span className="n">{placedTasks.length}</span></h3>
              <ul className="wp-list">{placedTasks.map((t) => listItem(t, placements[t.id]))}</ul>
            </>
          )}
        </aside>

        <div className="wp-gridwrap">
          {selTask && (
            <p className="wp-sel" role="status">
              <Icon name="check" size="s" />المختارة: <b>{selTask.title}</b> ({lenOf(estOf(selTask))}). المطلوب اختيار ساعة ثم Enter.
              <Button variant="quiet" size="m" onClick={() => { setSel(null); setNote('أُلغي الاختيار') }}>إلغاء الاختيار</Button>
            </p>
          )}
          {phone && cols.length === 1 && <p className="t-small wp-dayhint">يعرض الجدول اليوم المحدّد في شريط الأسبوع.</p>}
          <div className="wp-scroll">
            <div ref={gridRef} role="grid" className="wp-grid" aria-label={phone && cols.length === 1 ? `ساعات ${dayWord(cols[0])} ${dayMonth(cols[0])}` : 'ساعات الأسبوع'} aria-describedby="wp-keys" onKeyDown={onKey} style={{ '--wp-cols': cols.length } as CSSProperties}>
              <div role="row" className="wp-row wp-head">
                <div role="columnheader" className="wp-corner"><span className="sr">الساعة</span></div>
                {cols.map((iso) => (
                  <div key={iso} role="columnheader" className={cx('wp-dh', iso === todayIso && 'today', isRest(iso) && 'rest')} aria-label={`${dayWord(iso)} ${dayMonth(iso)}`}>
                    <span>{dayWord(iso).replace('ال', '')}</span><b className="n">{dayNum(iso)}</b>
                  </div>
                ))}
              </div>
              {HOURS.map((h) => (
                <div role="row" className="wp-row" key={h}>
                  <div role="rowheader" className="wp-hl n">{hourLabel(h)}</div>
                  {cols.map((iso) => {
                    const k = slotKey(iso, h)
                    const occ = taken.get(k)
                    const f = fx.get(k)
                    const past = iso < todayIso || (iso === todayIso && h < nowHour)
                    const blocked = past || isRest(iso)
                    const over = drag?.slot && slotKey(drag.slot.iso, drag.slot.hour) === k
                    return (
                      <div
                        key={k} role="gridcell" data-slot={k} tabIndex={cur.iso === iso && cur.hour === h ? 0 : -1}
                        aria-label={slotName(iso, h)} aria-selected={!!occ && occ.id === sel}
                        className={cx('wp-cell', blocked && 'off', isRest(iso) && 'rest', occ && 'busy', f && 'fixed', occ?.first && 'first', over && (ghostOk ? 'over ok' : 'over bad'), selTask && !blocked && !occ && 'ready')}
                        onClick={() => {
                          setCur({ iso, hour: h })
                          if (selTask) tryPlace(selTask.id, { iso, hour: h })
                          else if (occ) { setSel(occ.id); setNote(`«${label(occ.id)}» مختارة للتحريك.`) }
                        }}
                      >
                        {occ?.first && <span className="wp-blk" aria-hidden="true"><Icon name="tasks" size="xs" />{label(occ.id)}</span>}
                        {f && (
                          <span className="wp-fxs" aria-hidden="true">
                            {f.start.map((b) => (
                              <span key={b.id} className={`wp-fx t-${KIND_HUE[b.kind]}`} title={`${clockOf(b.start)} ${b.title}`}><Icon name={b.icon} size="xs" /><span>{b.title}</span></span>
                            ))}
                            {f.cont.map((b) => <span key={b.id} className={`wp-fx cont t-${KIND_HUE[b.kind]}`} title={`${b.title} حتى ${clockOf(b.start + b.dur)}`} />)}
                          </span>
                        )}
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>
          </div>
          <p id="wp-keys" className="t-small wp-keys">
            الأسهم بين الساعات والأيام، و<bdi><Kbd>Enter</Kbd></bdi> يضع المختارة، و<bdi><Kbd>Delete</Kbd></bdi> يزيل الكتلة، و<bdi><Kbd>Esc</Kbd></bdi> يلغي الاختيار.
          </p>
          <p className="sr" role="status" aria-live="polite">{note}</p>
        </div>
      </div>
      {drag && dragTask && createPortal(
        <div
          className={cx('wp-ghost', ghostOk && 'ok')} aria-hidden="true"
          style={{ insetBlockStart: drag.y + 14, insetInlineStart: rtlNow ? document.documentElement.clientWidth - drag.x + 14 : drag.x + 14 }}
        >
          <Icon name="tasks" size="s" />{dragTask.title}
          <small>{drag.slot ? (ghostOk ? hourLabel(drag.slot.hour) : 'لا يتّسع هنا') : lenOf(estOf(dragTask))}</small>
        </div>,
        document.body,
      )}
    </Card>
  )
}
