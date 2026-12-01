/* الهجري بتقويم أم القرى، من Intl وحده (م15، W8). دالة واحدة لكل شاشة: لا نص هجري مكتوب باليد.
   - المنطقة الزمنية ثابتة (Asia/Riyadh): اليوم الميلادي ISO يقابل يوماً هجرياً واحداً مهما كان جهاز القارئ.
   - الأرقام غربية (nu-latn) كبقية المحاكاة.
   - «إظهار الهجري بجانب الميلادي» مفتاح واحد (الإعدادات والتقويم يقرآنه)، يبدأ مفعّلاً. */
import { useSyncExternalStore } from 'react'

const LOCALE = 'ar-SA-u-ca-islamic-umalqura-nu-latn'
const FMT = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Riyadh' })

export interface HijriParts { day: number; month: string; year: number }
const cache = new Map<string, HijriParts>()

/** The Umm al-Qura date of a Gregorian ISO day («2026-11-15» → 5 جمادى الآخرة 1448). */
export function hijriParts(iso: string): HijriParts {
  const hit = cache.get(iso)
  if (hit) return hit
  // noon UTC is 15:00 in Riyadh: the same calendar day there
  const parts = FMT.formatToParts(new Date(`${iso}T12:00:00Z`))
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  const out = { day: +get('day'), month: get('month'), year: +get('year') }
  cache.set(iso, out)
  return out
}
/** «5 جمادى الآخرة» */
export const hijriShort = (iso: string) => { const p = hijriParts(iso); return `${p.day} ${p.month}` }
/** «5 جمادى الآخرة 1448» */
export const hijriLong = (iso: string) => { const p = hijriParts(iso); return `${p.day} ${p.month} ${p.year}` }
/** «جمادى الآخرة 1448» (the month of the day) */
export const hijriMonthYear = (iso: string) => { const p = hijriParts(iso); return `${p.month} ${p.year}` }
/** The Hijri months a Gregorian range touches, in order, as «رجب 1448» (for a month or week header). */
export function hijriSpan(fromIso: string, toIso: string): string {
  const a = hijriParts(fromIso), b = hijriParts(toIso)
  if (a.month === b.month && a.year === b.year) return `${a.month} ${a.year}`
  return a.year === b.year ? `${a.month} – ${b.month} ${b.year}` : `${a.month} ${a.year} – ${b.month} ${b.year}`
}

/* ---------- the one switch ---------- */
let shown = true
const listeners = new Set<() => void>()
export const showHijri = () => shown
export function setShowHijri(on: boolean) {
  if (shown === on) return
  shown = on
  listeners.forEach((l) => l())
}
export function useShowHijri(): boolean {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => shown, () => shown)
}

/** « (5 جمادى الآخرة)»: what a text formatter appends after a Gregorian day so the Hijri one is beside it
 *  (م15). Empty when the switch is off. Read at call time: a page shows the switch as of its last render. */
export const hijriSuffix = (iso: string): string => (shown ? ` (${hijriShort(iso)})` : '')

/* ---------- text helpers (W8 fix round): Hijri beside dates that already exist as words in a string ---------- */
const GM = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر']
const MONTH_RE = GM.join('|')
const TODAY_ISO_H = '2026-11-15'
/** The ISO day of «15 نوفمبر» (with an optional year): without a year, the occurrence nearest to the mock's today. */
function isoOfWords(d: number, month: number, year?: number): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  if (year) return `${year}-${pad(month + 1)}-${pad(d)}`
  const t = Date.parse(`${TODAY_ISO_H}T12:00:00Z`)
  let best = 2026, bd = Infinity
  for (const y of [2025, 2026, 2027]) {
    const diff = Math.abs(Date.parse(`${y}-${pad(month + 1)}-${pad(d)}T12:00:00Z`) - t)
    if (diff < bd) { bd = diff; best = y }
  }
  return `${best}-${pad(month + 1)}-${pad(d)}`
}
/** «5 جمادى الآخرة – 11 جمادى الآخرة» for a Gregorian range (the Hijri days of both ends). */
export function hijriRange(fromIso: string, toIso: string): string {
  const a = hijriParts(fromIso), b = hijriParts(toIso)
  if (a.month === b.month) return `${a.day} – ${b.day} ${a.month}`
  return `${a.day} ${a.month} – ${b.day} ${b.month}`
}
/** Appends the Hijri date after every Gregorian date written in words inside `text`: «15 نوفمبر», «15 نوفمبر 2026»,
 *  and ranges «9 – 15 نوفمبر». Idempotent (a date already followed by «(» is left), and a no-op when the switch is off.
 *  The year, when absent, is the occurrence nearest to the mock's today. */
export function withHijri(text: string): string {
  if (!shown) return text
  const range = new RegExp(String.raw`(\d{1,2}) – (\d{1,2}) (${MONTH_RE})(?: (\d{4}))?(?!\s*\()`, 'g')
  const one = new RegExp(String.raw`(\d{1,2}) (${MONTH_RE})(?: (\d{4}))?(?!\s*\()`, 'g')
  const marks: string[] = []
  // ranges first: they are swapped for a placeholder so the single-date pass cannot touch them twice
  let out = text.replace(range, (m, a, b, mo, y) => {
    const mi = GM.indexOf(mo)
    marks.push(`${m} (${hijriRange(isoOfWords(+a, mi, y ? +y : undefined), isoOfWords(+b, mi, y ? +y : undefined))})`)
    return `\uE000${marks.length - 1}\uE000`
  })
  out = out.replace(one, (m, d, mo, y) => `${m} (${hijriShort(isoOfWords(+d, GM.indexOf(mo), y ? +y : undefined))})`)
  return out.replace(/\uE000(\d+)\uE000/g, (_, i) => marks[+i])
}
