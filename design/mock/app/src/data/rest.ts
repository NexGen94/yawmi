/* «يوم راحة» (م5، W8): إجازة أو مرض أو سفر، مدخل واضح ولطيف لا يكسر شيئاً.
   - اليوم المُعلَن لا يُحتسب فائتاً ولا ضدّك: السلسلة محفوظة، والعادات المجدولة فيه تصير «يوم راحة»
     (وهي الحالة `vacation` القائمة في النطاق، بلا قاعدة جديدة).
   - لا شرط ولا سبب مطلوب ولا حدّ مدفوع: الاختيار هو الإعلان.
   - يُلغى بلمسة (تراجع في الإشعار، أو من التقويم).
   لا يُحفظ بين الجلسات، كبقية المحاكاة. */
import { useSyncExternalStore } from 'react'
import { TODAY } from './mock'
import { countWord } from '@/ui/words'
import { actions, getStore } from './store'
import { isoOfOrd, liveHabits, ordOf, isScheduled } from './habits'

export type RestKind = 'vacation' | 'sick' | 'travel'
export const REST_KINDS: { id: RestKind; label: string; hint: string }[] = [
  { id: 'vacation', label: 'إجازة', hint: 'راحة مقصودة' },
  { id: 'sick', label: 'مرض', hint: 'الصحة أولاً' },
  { id: 'travel', label: 'سفر', hint: 'خارج الروتين' },
]
export const REST_WORD: Record<RestKind, string> = { vacation: 'إجازة', sick: 'مرض', travel: 'سفر' }
export const REST_MAX_DAYS = 14

let days: Record<string, RestKind> = {}
const listeners = new Set<() => void>()
const set = (next: Record<string, RestKind>) => { days = next; listeners.forEach((l) => l()) }
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l) }
export const getRest = () => days
export function useRest(): Record<string, RestKind> {
  return useSyncExternalStore(subscribe, () => days, () => days)
}

/** The habits due today that a rest day turns into «يوم راحة» (still due; an abstain habit keeps its own rule). */
function dueToday() {
  const t = getStore().habitToday
  return liveHabits().filter((h) => !h.archived && h.kind !== 'abstain' && isScheduled(h, TODAY.iso) && (t[h.code]?.state ?? 'due') === 'due')
}

export const restActions = {
  /** Declares `n` days from `from` as rest. */
  declare(kind: RestKind, from: string, n: number) {
    const range = Array.from({ length: Math.min(REST_MAX_DAYS, Math.max(1, n)) }, (_, i) => isoOfOrd(ordOf(from) + i))
    const turned: string[] = []
    if (range.includes(TODAY.iso)) for (const h of dueToday()) { actions.vacationHabit(h.code, h, true); turned.push(h.code) }
    set({ ...days, ...Object.fromEntries(range.map((d) => [d, kind])) })
    actions.toast(
      range.length === 1 ? 'سُجّل يوم راحة. لا يُحتسب شيء ضدّك، وسلاسلك محفوظة.' : `سُجّلت ${countWord(range.length, 'يوم')} راحة. لا يُحتسب شيء ضدّك، وسلاسلك محفوظة.`,
      { undo: () => { restActions.clear(range); turned.forEach((c) => actions.unskipHabit(c)) } },
    )
  },
  clear(range: string[]) {
    const next = { ...days }
    range.forEach((d) => delete next[d])
    set(next)
  },
}
