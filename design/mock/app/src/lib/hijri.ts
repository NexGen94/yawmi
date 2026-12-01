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
