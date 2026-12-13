/* The habits board (glass sample; the «everyday»-style grid): habits down, days across, one mark per cell,
   and a run of done days joins into ONE bar so the streak is visible as a shape, not only as a number.
   It is a real table: a caption, column headers (the days), row headers (the habits), and every cell says
   its state in words for a screen reader. Marks differ by SHAPE (a bar, a half bar, a ring, a dash), never
   by colour alone. Joins use logical sides only, so they mirror in RTL: the next day is at the inline end.
   The month is wider than a phone: it scrolls sideways inside its own region, with the habit's name held at
   the inline start, and starts centred on today. */
import { useEffect, useRef } from 'react'
import type { Hue, IconName } from '@/data/mock'
import { Icon, cx, hueClass } from '@/ui'
import { BOARD_WORD, JOINS, type BoardKind } from './board-model'

export interface BoardCol {
  key: string
  /** the visible head: ONE letter for a weekday (ح ن ث ر خ ج س: the full word does not fit 27px), or a day number. The full name is `spoken`. */
  label: string
  /** the second visible line (the day number under a weekday word) */
  sub?: string
  /** the spoken name of the day */
  spoken: string
  today?: boolean
}
export interface BoardRow {
  code: string
  name: string
  icon: IconName
  hue: Hue
  cells: BoardKind[]
}

export function HabitBoard({ caption, cols, rows, wide }: { caption: string; cols: BoardCol[]; rows: BoardRow[]; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  // a wide board opens centred on today (horizontal only: the page never moves)
  useEffect(() => {
    const el = box.current
    const now = el?.querySelector<HTMLElement>('th[aria-current="date"]')
    if (!el || !now || el.scrollWidth <= el.clientWidth) return
    const b = el.getBoundingClientRect()
    const c = now.getBoundingClientRect()
    el.scrollLeft += c.left + c.width / 2 - (b.left + b.width / 2)
  }, [cols.length, wide])

  return (
    <div ref={box} className={cx('hb-bd-box', wide && 'wide')} role="region" aria-label={caption} tabIndex={0}>
      <table className="hb-bd" style={{ ['--days' as string]: cols.length }}>
        <caption className="sr">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className="hb-bd-corner"><span className="sr">العادة</span></th>
            {cols.map((c) => (
              <th key={c.key} scope="col" abbr={c.spoken} className={cx('hb-bd-hd', c.today && 'today')} aria-current={c.today ? 'date' : undefined}>
                <span aria-hidden="true" className="hb-bd-d">{c.label}</span>
                {c.sub && <span aria-hidden="true" className="hb-bd-n n">{c.sub}</span>}
                <span className="sr">{c.spoken}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.code} className={hueClass(r.hue)}>
              <th scope="row" className="hb-bd-nm"><Icon name={r.icon} size="s" /><span>{r.name}</span></th>
              {r.cells.map((k, i) => {
                const joinPrev = JOINS(k) && JOINS(r.cells[i - 1])
                const joinNext = JOINS(k) && JOINS(r.cells[i + 1])
                return (
                  <td key={cols[i].key} className="hb-bd-c">
                    <span className="hb-bd-m" data-k={k} data-jp={joinPrev ? '' : undefined} data-jn={joinNext ? '' : undefined}>
                      <span className="sr">{BOARD_WORD[k]}</span>
                    </span>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** The legend: each mark drawn as it is in the board, with its word. */
export function BoardLegend() {
  const items: { k: BoardKind; word: string; joined?: boolean }[] = [
    { k: 'done', word: 'منجزة، وتتصل الأيام المتتالية' },
    { k: 'part', word: 'جزء من الهدف' },
    { k: 'due', word: 'مستحقة اليوم' },
    { k: 'miss', word: 'لم تُسجَّل' },
    { k: 'rest', word: 'يوم راحة أو تخطٍّ' },
    { k: 'off', word: 'غير مجدولة' },
  ]
  return (
    <ul className="hb-bd-legend t-hab" aria-label="دليل اللوحة">
      {items.map((i) => <li key={i.k}><i className="hb-bd-m" data-k={i.k} aria-hidden="true" />{i.word}</li>)}
    </ul>
  )
}
