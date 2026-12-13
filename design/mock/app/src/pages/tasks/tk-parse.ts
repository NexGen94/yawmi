/* المهام: the quick add with a sentence in it (glass sample). A line such as «مراجعة الملخص الخميس 30 دقيقة عاجل»
   becomes a title («مراجعة الملخص») plus what the sentence said: a day, a time of day, a duration, a priority. Pure
   functions, no state: the page shows what was understood as chips the person can remove, and a removed
   one goes back into the title as the words typed.
   Understood (Arabic, the way people type):
   - the day: اليوم · غداً/بكرة · بعد غد · يوم الخميس (the next one) · بعد 3 أيام/أسبوع/أسبوعين · 17 نوفمبر ·
     هذا الأسبوع/نهاية الأسبوع (the week's Saturday, as the form's chip) · بلا موعد;
   - the time of day: 4م · 9 ص · الساعة 9 ص · 10:30 · 7:15 مساءً (a bare number is not a time; see ui/clock.ts);
   - the duration (5 to 480 minutes, as a task's estimate): 30 دقيقة · 45 د · ساعة ونصف · نصف ساعة · ربع ساعة ·
     ساعتين · 2 ساعة · 1.5 س · «لمدة ساعة»;
   - the priority: عاجل/عاجلة/ضروري · أولوية عالية/متوسطة/منخفضة · عالية/متوسطة/منخفضة وحدها · غير عاجل · «!!» (high) · «!» (medium).
   The first of each kind counts; the others stay in the title. A sentence whose title would be empty is left
   as typed (it is the title). */
import { TODAY } from '@/data/mock'
import { DUE_CHIPS, dayFromToday } from '@/data/tasks'
import { timeAt } from '@/ui/clock'
import { MONTHS } from '@/ui/words'
import type { Priority } from './tk-extra'

export type ParsedKind = 'due' | 'time' | 'est' | 'pri'
export interface Found { kind: ParsedKind; /** the words as typed */ words: string }
export interface Parsed {
  /** the title that is left */
  title: string
  /** a day was said (a date, or «بلا موعد» = true with `due` undefined) */
  dateKnown: boolean
  due?: string
  /** a time of day said, «HH:MM» (24 hours) */
  time?: string
  estimateMin?: number
  priority?: Priority
  found: Found[]
}

const DIGITS = '٠١٢٣٤٥٦٧٨٩'
/** One word, for matching: Latin digits, no marks, one alef, one ya, one ha, no trailing punctuation. */
export function norm(w: string): string {
  return w
    .replace(/[٠-٩]/g, (d) => String(DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[،,.؛:؟?]+$/g, '')
    .toLowerCase()
}

const WEEKDAY: Record<string, number> = { الاحد: 0, الاثنين: 1, الثلاثاء: 2, الاربعاء: 3, الخميس: 4, الجمعه: 5, السبت: 6 }
const MONTH_NO: Record<string, number> = Object.fromEntries(MONTHS.map((m, i) => [norm(m), i + 1]))
const MINUTE_UNITS = new Set(['دقيقه', 'دقائق', 'دقيقة', 'د', 'دق'])
const HOUR_UNITS = new Set(['ساعه', 'ساعات', 'س'])
const DAY_UNITS = new Set(['يوم', 'ايام', 'يوما'])
const WEEK_UNITS = new Set(['اسبوع', 'اسابيع'])
const HIGH = new Set(['عاجل', 'عاجله', 'ضروري', 'ضروريه'])
const NEGATORS = new Set(['غير', 'ليس', 'ليست', 'بدون', 'بلا'])
/** words that lead into a phrase and go with it (they are dropped from the title) */
const LEAD: Record<ParsedKind, Set<string>> = { due: new Set(['في']), time: new Set(['في']), est: new Set(['لمده', 'مده']), pri: new Set() }
const MIN_EST = 5
const MAX_EST = 480

const has = (o: object, k: string | undefined): k is string => !!k && Object.prototype.hasOwnProperty.call(o, k)
const todayDow = () => new Date(Date.UTC(+TODAY.iso.slice(0, 4), +TODAY.iso.slice(5, 7) - 1, +TODAY.iso.slice(8, 10))).getUTCDay()
const num = (s: string | undefined): number | undefined => (s && /^\d+([.,]\d+)?$/.test(s) ? parseFloat(s.replace(',', '.')) : undefined)
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const validDay = (y: number, m: number, d: number) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d }

interface Hit { len: number; due?: string; none?: boolean; est?: number; pri?: Priority; time?: string }

/** The day phrase starting at token i, if any. */
function dayAt(n: string[], i: number): Hit | undefined {
  const w = n[i], w1 = n[i + 1], w2 = n[i + 2]
  if (w === 'بعد') {
    if (w1 === 'غد' || w1 === 'غدا' || w1 === 'بكره' || w1 === 'بكرا') return { len: 2, due: dayFromToday(2) }
    if (w1 === 'يومين') return { len: 2, due: dayFromToday(2) }
    if (w1 === 'اسبوع') return { len: 2, due: dayFromToday(7) }
    if (w1 === 'اسبوعين') return { len: 2, due: dayFromToday(14) }
    const k = num(w1)
    if (k !== undefined && Number.isInteger(k) && k >= 1 && k <= 90) {
      if (DAY_UNITS.has(w2 ?? '')) return { len: 3, due: dayFromToday(k) }
      if (WEEK_UNITS.has(w2 ?? '')) return { len: 3, due: dayFromToday(k * 7) }
    }
    return undefined
  }
  if (w === 'اليوم' || w === 'الليله') return { len: 1, due: dayFromToday(0) }
  if (w === 'غدا' || w === 'غد' || w === 'بكره' || w === 'بكرا') return { len: 1, due: dayFromToday(1) }
  if ((w === 'هذا' && w1 === 'الاسبوع') || (w === 'نهايه' && w1 === 'الاسبوع')) return { len: 2, due: DUE_CHIPS.find((c) => c.id === 'week')!.due }
  if ((w === 'بلا' || w === 'بدون') && w1 === 'موعد') return { len: 2, none: true }
  // a weekday, with or without «يوم»: the next one (said on a Sunday, «الأحد» is the next Sunday)
  const wd = w === 'يوم' ? w1 : w
  if (has(WEEKDAY, wd)) {
    const dist = (WEEKDAY[wd] - todayDow() + 7) % 7 || 7
    return { len: w === 'يوم' ? 2 : 1, due: dayFromToday(dist) }
  }
  // «17 نوفمبر»: a day and a month of the running year (not before today)
  const d = num(w)
  if (d !== undefined && Number.isInteger(d) && has(MONTH_NO, w1)) {
    const y = +TODAY.iso.slice(0, 4)
    const m = MONTH_NO[w1]
    if (validDay(y, m, d) && iso(y, m, d) >= TODAY.iso) return { len: 2, due: iso(y, m, d) }
  }
  return undefined
}

/** The duration phrase starting at token i, if any (minutes). */
function estAt(n: string[], i: number, prev: string | undefined): Hit | undefined {
  const w = n[i], w1 = n[i + 1]
  const ok = (m: number, len: number): Hit | undefined => (m >= MIN_EST && m <= MAX_EST ? { len, est: Math.round(m) } : undefined)
  if (w === 'نصف' && w1 === 'ساعه') return ok(30, 2)
  if (w === 'ربع' && w1 === 'ساعه') return ok(15, 2)
  if (w === 'ساعتين' || w === 'ساعتان') return ok(120, 1)
  if (w === 'ساعه' && w1 === 'ونصف') return ok(90, 2)
  // a bare «ساعة» is an hour only after «لمدة»: «ساعة الحائط» is not a duration
  if (w === 'ساعه' && (prev === 'لمده' || prev === 'مده')) return ok(60, 1)
  // «30 دقيقة» · «1.5 ساعة» · «30د»
  const glued = /^(\d+(?:[.,]\d+)?)(د|دق|دقيقه|دقائق|س|ساعه|ساعات)$/.exec(w ?? '')
  if (glued) return ok(parseFloat(glued[1].replace(',', '.')) * (HOUR_UNITS.has(glued[2]) ? 60 : 1), 1)
  const k = num(w)
  if (k !== undefined && w1) {
    if (MINUTE_UNITS.has(w1)) return ok(k, 2)
    if (HOUR_UNITS.has(w1)) return ok(k * 60, 2)
  }
  return undefined
}

/** The priority phrase starting at token i, if any. */
function priAt(n: string[], i: number, prev: string | undefined): Hit | undefined {
  const w = n[i], w1 = n[i + 1]
  if (w === 'اولويه') {
    if (w1 === 'عاليه' || w1 === 'عالي' || w1 === 'قصوي' || w1 === 'مرتفعه') return { len: 2, pri: 'high' }
    if (w1 === 'متوسطه' || w1 === 'عاديه') return { len: 2, pri: 'mid' }
    if (w1 === 'منخفضه' || w1 === 'دنيا' || w1 === 'قليله') return { len: 2, pri: 'low' }
    return undefined
  }
  if (w === 'غير' && w1 && HIGH.has(w1)) return { len: 2, pri: 'low' }
  // the level alone: «عالية» · «متوسطة» · «منخفضة» (after «غير»/«بلا» it is not a priority)
  if (!(prev && NEGATORS.has(prev))) {
    if (w === 'عاليه' || w === 'عالي') return { len: 1, pri: 'high' }
    if (w === 'متوسطه' || w === 'متوسط') return { len: 1, pri: 'mid' }
    if (w === 'منخفضه' || w === 'منخفض') return { len: 1, pri: 'low' }
  }
  if (HIGH.has(w ?? '')) return prev && NEGATORS.has(prev) ? undefined : { len: 1, pri: 'high' }
  if (/^!{2,}$/.test(w ?? '')) return { len: 1, pri: 'high' }
  if (w === '!') return { len: 1, pri: 'mid' }
  return undefined
}

/** Reads one typed line. `ignored` are the kinds the person removed: their words stay in the title. */
export function parseQuick(text: string, ignored: readonly ParsedKind[] = []): Parsed {
  const raw = text.trim().split(/\s+/).filter(Boolean)
  const out: { raw: string; n: string }[] = []
  const found: Found[] = []
  const got: Partial<Record<ParsedKind, Hit>> = {}
  const nrm = raw.map(norm)
  for (let i = 0; i < raw.length; ) {
    let kind: ParsedKind | undefined
    let hit: Hit | undefined
    const prev = out.length ? out[out.length - 1].n : undefined
    const tries: [ParsedKind, () => Hit | undefined][] = [
      ['pri', () => priAt(nrm, i, prev)],
      ['time', () => { const t = timeAt(nrm, i); return t ? { len: t.len, time: t.hhmm } : undefined }],
      ['est', () => estAt(nrm, i, prev)],
      ['due', () => dayAt(nrm, i)],
    ]
    for (const [k, f] of tries) {
      if (got[k] || ignored.includes(k)) continue
      const h = f()
      if (h) { kind = k; hit = h; break }
    }
    if (!kind || !hit) { out.push({ raw: raw[i], n: nrm[i] }); i++; continue }
    got[kind] = hit
    const lead = out.length && LEAD[kind].has(out[out.length - 1].n) ? out.pop()! : undefined
    found.push({ kind, words: [lead?.raw, ...raw.slice(i, i + hit.len)].filter(Boolean).join(' ') })
    i += hit.len
  }
  // a dangling «و» or dash at either end goes with the phrase it joined
  while (out.length && /^(و|-|–|—|،)$/.test(out[out.length - 1].n)) out.pop()
  while (out.length && /^(و|-|–|—|،)$/.test(out[0].n)) out.shift()
  if (!out.length) return { title: raw.join(' '), dateKnown: false, found: [] }
  const d = got.due
  return {
    title: out.map((o) => o.raw).join(' '),
    dateKnown: !!d,
    due: d?.due,
    time: got.time?.time,
    estimateMin: got.est?.est,
    priority: got.pri?.pri,
    found,
  }
}
