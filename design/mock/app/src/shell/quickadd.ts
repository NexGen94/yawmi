/* الإضافة السريعة بلغة طبيعية (للوحة الأوامر): نصّ واحد يُقرأ إلى نوع ويوم ومدة وأولوية قبل الإدخال.
   «مهمة كتابة التقرير غداً 4م 30 دقيقة !1» ← مهمة · «كتابة التقرير» · غداً · 4:00 م · 30 دقيقة · أولوية 1.
   الوقت من اليوم: 4م · 9 ص · الساعة 9 ص · 10:30 (ui/clock.ts). المستوى وحده (عالية · متوسطة · منخفضة) أولوية 2 · 3 · 4
   إن بقي عنوان معه.
   دالة نقية بلا واجهة. الأشهر ميلادية وحدها (D-154). */
import { TODAY } from '@/data/mock'
import { dayFromToday } from '@/data/tasks'
import { timeAt, timeLabelOf } from '@/ui/clock'
import { MONTHS, WEEKDAYS } from '@/ui/words'

export type QuickKind = 'task' | 'habit' | 'focus'
export type Priority = 1 | 2 | 3 | 4

export interface QuickAdd {
  /** the kind said by the leading word, or `task` when only a priority mark gave it away */
  kind: QuickKind
  /** the text left after the marks are taken out */
  title: string
  /** days from today, or null when no day was said */
  offset: number | null
  /** «غداً» or «الاثنين 16 نوفمبر» */
  dayLabel: string | null
  /** the date in words, always: «الاثنين 16 نوفمبر» */
  dayDate: string | null
  /** ISO date of that day, for the task */
  due: string | undefined
  minutes: number | null
  /** a time of day, «HH:MM» (24 hours), and the same in words: «4:00 م» */
  time: string | null
  timeLabel: string | null
  priority: Priority | null
}

const DIGITS: Record<string, string> = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' }

/** a word compared without marks: the same word typed in different Arabic spellings is one word */
export function plain(s: string): string {
  return s
    .replace(/[٠-٩۰-۹]/g, (d) => DIGITS[d] ?? d)
    .replace(/[ً-ْٰـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .toLowerCase()
}

const KIND_WORDS: Record<string, QuickKind> = { مهمه: 'task', task: 'task', عاده: 'habit', habit: 'habit', تركيز: 'focus', ركز: 'focus', focus: 'focus' }
const TODAY_WORDS = new Set(['اليوم'])
const TOMORROW_WORDS = new Set(['غدا', 'بكره', 'بكرا'])
const WEEKDAY_KEYS = WEEKDAYS.map((w) => plain(w).replace(/^ال/, ''))
const WEEKDAY_ALT: Record<string, number> = { اثنين: 1, ثلاثاء: 2, اربعاء: 3, خميس: 4, جمعه: 5, سبت: 6, احد: 0 }
const MIN_UNITS = new Set(['دقيقه', 'دقايق', 'دقائق', 'دقيقة', 'د', 'دق'])
const HOUR_UNITS = new Set(['ساعه', 'ساعات', 'س'])
const FILLERS = new Set(['لمده', 'مده'])
const NEGATORS = new Set(['غير', 'ليس', 'ليست', 'بدون', 'بلا'])
const LEVEL_WORDS: Record<string, Priority> = { عاليه: 2, عالي: 2, متوسطه: 3, متوسط: 3, منخفضه: 4, منخفض: 4 }

/** a weekday word counts only with «ال» («الخميس») or after «يوم», so «أحد الأصدقاء» stays a title */
function weekdayIndex(word: string, afterYom: boolean): number | null {
  const full = plain(word)
  if (!afterYom && !full.startsWith('ال')) return null
  const w = full.replace(/^ال/, '')
  const i = WEEKDAY_KEYS.indexOf(w)
  if (i >= 0) return i
  return w in WEEKDAY_ALT ? WEEKDAY_ALT[w] : null
}

/** the date of a day in words: «الاثنين 16 نوفمبر» (Gregorian only) */
export function dayDateOf(offset: number): string {
  const iso = dayFromToday(offset)
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)))
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
}
/** the label of a day: «اليوم» · «غداً» · «بعد غد» · «الاثنين 16 نوفمبر» */
export function dayLabelOf(offset: number): string {
  if (offset === 0) return 'اليوم'
  if (offset === 1) return 'غداً'
  if (offset === 2) return 'بعد غد'
  return dayDateOf(offset)
}

const todayDow = () => {
  const iso = TODAY.iso
  return new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10))).getUTCDay()
}

/** Reads the text. Returns null when it is an ordinary search: no leading kind word and no priority mark
 *  (with `anyText`, plain text is read as a task instead: the palette's «إضافة كمهمة» row). */
export function parseQuickAdd(input: string, anyText = false): QuickAdd | null {
  const raw = input.replace(/[،,؛;]/g, ' ').trim().split(/\s+/).filter(Boolean)
  if (!raw.length) return null
  const P = raw.map(plain)
  let kind: QuickKind | null = null
  let i = 0
  const lead = KIND_WORDS[plain(raw[0])]
  if (lead) { kind = lead; i = 1 }
  let offset: number | null = null
  let minutes: number | null = null
  let priority: Priority | null = null
  let bareLevel = false
  let time: string | null = null
  const rest: string[] = []
  const dropFiller = () => { while (rest.length && FILLERS.has(plain(rest[rest.length - 1]))) rest.pop() }
  for (; i < raw.length; i++) {
    const tok = raw[i]
    const p = plain(tok)
    const next = raw[i + 1] ? plain(raw[i + 1]) : ''
    // !1 … !4
    const pm = /^!([1-4])$/.exec(p)
    if (pm && priority === null) { priority = Number(pm[1]) as Priority; continue }
    if (p === 'اولويه' && /^[1-4]$/.test(next) && priority === null) { priority = Number(next) as Priority; i++; continue }
    // the level alone: «عالية» 2 · «متوسطة» 3 · «منخفضة» 4 (kept only when a title is left with it)
    if (priority === null && Object.prototype.hasOwnProperty.call(LEVEL_WORDS, p) && !(rest.length && NEGATORS.has(plain(rest[rest.length - 1])))) { priority = LEVEL_WORDS[p]; bareLevel = true; continue }
    // a time of day: «4م» · «9 ص» · «الساعة 9 ص» · «10:30»
    if (time === null) {
      const th = timeAt(P, i)
      if (th) { time = th.hhmm; i += th.len - 1; continue }
    }
    // days
    if (offset === null) {
      if (TODAY_WORDS.has(p)) { offset = 0; continue }
      if (TOMORROW_WORDS.has(p)) { offset = 1; continue }
      if (p === 'بعد' && next === 'غد') { offset = 2; i++; continue }
      const afterYom = rest.length > 0 && plain(rest[rest.length - 1]) === 'يوم'
      const wd = weekdayIndex(tok, afterYom)
      if (wd !== null) {
        offset = (wd - todayDow() + 7) % 7 || 7
        if (afterYom) rest.pop()
        continue
      }
    }
    // durations: «30 دقيقة» · «30د» · «ساعة» · «ساعتين» · «نصف ساعة» · «ربع ساعة»
    if (minutes === null) {
      const glued = /^(\d+)(د|دقيقه|س|ساعه)$/.exec(p)
      if (glued) { minutes = Number(glued[1]) * (glued[2].startsWith('س') ? 60 : 1); dropFiller(); continue }
      if (/^\d+$/.test(p) && (MIN_UNITS.has(next) || HOUR_UNITS.has(next))) { minutes = Number(p) * (HOUR_UNITS.has(next) ? 60 : 1); i++; dropFiller(); continue }
      if (p === 'نصف' && HOUR_UNITS.has(next)) { minutes = 30; i++; dropFiller(); continue }
      if (p === 'ربع' && HOUR_UNITS.has(next)) { minutes = 15; i++; dropFiller(); continue }
      if (p === 'ساعتين') { minutes = 120; dropFiller(); continue }
    }
    rest.push(tok)
  }
  if (priority !== null && bareLevel && !rest.length) priority = null
  if (!kind && priority === null && !anyText) return null
  const title = rest.join(' ').trim()
  return {
    kind: kind ?? 'task',
    title,
    offset,
    dayLabel: offset === null ? null : dayLabelOf(offset),
    dayDate: offset === null ? null : dayDateOf(offset),
    due: offset === null ? undefined : dayFromToday(offset),
    minutes,
    time,
    timeLabel: time ? timeLabelOf(time) : null,
    priority,
  }
}

export const KIND_LABEL: Record<QuickKind, string> = { task: 'مهمة', habit: 'عادة', focus: 'جلسة تركيز' }
export const PRIORITY_WORD: Record<Priority, string> = { 1: 'أولوية 1 · عاجلة', 2: 'أولوية 2 · عالية', 3: 'أولوية 3 · متوسطة', 4: 'أولوية 4 · عادية' }
export const minutesLabel = (m: number) => (m % 60 === 0 && m >= 60 ? (m === 60 ? 'ساعة' : m === 120 ? 'ساعتان' : `${m / 60} ساعات`) : `${m} دقيقة`)
