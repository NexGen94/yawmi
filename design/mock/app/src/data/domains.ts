/* The outcomes' domains, live (the owner's decision of 2026-11-16: a domain is optional).
   - An outcome's domain is one of the user's own named areas (the seed shows «العمل، الجسم، البيت، التعلّم») or none («بلا مجال»). It starts from
     OUTCOMES[].domain and is changed from the outcome's page only, through the goals group's edit log
     (pages/goals/model.ts `goalActions.edit(…, 'domain', …)`), so the change is pending, logged and undoable
     like every plan field. This store holds the value; it writes no toast of its own.
   - «إظهار المجالات» (settings › الأهداف والمجالات, on by default): off, the outcomes are listed without a
     domain grouping in the goals tree, home and the review, and the home «المجالات» card goes.
   Every place that groups outcomes by domain reads `domainGroups()` (one rule): the four domains in their
   order, then «بلا مجال» last when an outcome has no domain, so no outcome ever drops out of a count. */
import { useSyncExternalStore } from 'react'
import { countWord } from '@/ui/words'
import { ASK_SUGGESTED, ASK_SUGGESTED_PLAIN, DOMAINS, OUTCOMES, type Domain, type Hue, type IconName, type Outcome } from './mock'

export const NO_DOMAIN = 'بلا مجال'
/** The choices of the domain field, in order (the edit chips). */
export const DOMAIN_CHOICES: string[] = [...DOMAINS.map((d) => d.title), NO_DOMAIN]

interface DomainsState {
  /** outcome code → its domain, or null for «بلا مجال» */
  of: Record<string, Domain | null>
  /** «إظهار المجالات» */
  show: boolean
}

let state: DomainsState = {
  of: Object.fromEntries(OUTCOMES.map((o) => [o.code, o.domain])),
  show: true,
}
const listeners = new Set<() => void>()
const set = (patch: Partial<DomainsState>) => {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}
/** `select` must return a stable value: a field of the state or the state itself. */
export function useDomains<T>(select: (s: DomainsState) => T): T {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l) },
    () => select(state),
    () => select(state),
  )
}
export const getDomains = () => state

/** The domain of an outcome now (null: «بلا مجال»). */
export const domainKeyOf = (code: string): Domain | null => (code in state.of ? state.of[code] : (OUTCOMES.find((o) => o.code === code)?.domain ?? null))
/** Its title, «بلا مجال» when none. */
export const domainTitleOf = (code: string): string => {
  const k = domainKeyOf(code)
  return k ? DOMAINS.find((d) => d.key === k)!.title : NO_DOMAIN
}
/** A title from the choices back to its key (null for «بلا مجال»). */
export const domainKeyOfTitle = (title: string): Domain | null => DOMAINS.find((d) => d.title === title)?.key ?? null

export interface DomainGroup {
  key: Domain | 'none'
  title: string
  icon: IconName
  hue: Hue
  outcomes: Outcome[]
}
/** The outcomes by domain: the four in their order (kept even when one is empty), then «بلا مجال»
 *  last, only when an outcome has no domain. A domain left with no outcome stays (its readers say «لا
 *  أهداف كبيرة», never a pace word). Pass `of` from `useDomains((s) => s.of)` in a component. */
export function domainGroups(list: Outcome[] = OUTCOMES, of: Record<string, Domain | null> = state.of): DomainGroup[] {
  const keyOf = (o: Outcome) => (o.code in of ? of[o.code] : o.domain)
  const groups: DomainGroup[] = DOMAINS.map((d) => ({ key: d.key, title: d.title, icon: d.icon, hue: d.hue, outcomes: list.filter((o) => keyOf(o) === d.key) }))
  const none = list.filter((o) => !keyOf(o))
  if (none.length) groups.push({ key: 'none', title: NO_DOMAIN, icon: 'list', hue: 'ink', outcomes: none })
  return groups
}
/** The line under a group's name: «3 أهداف كبيرة · 1 متأخر», «… · على الوتيرة», «… · لم يبدأ» when none of them
 *  started, and «لا أهداف كبيرة» for a domain left empty by an edit (review m-1: never a pace word for nothing). */
export function groupLine(os: Outcome[]): string {
  if (!os.length) return 'لا أهداف كبيرة'
  const behind = os.filter((o) => o.status === 'behind').length
  const started = os.some((o) => o.status !== 'not-started')
  return `${countWord(os.length, 'هدف كبير')} · ${behind ? `${behind} خلف الوتيرة` : started ? 'على الوتيرة' : 'لم يبدأ'}`
}
/** The same, subscribed: re-renders on a domain change. */
export function useDomainGroups(list: Outcome[] = OUTCOMES): DomainGroup[] {
  const of = useDomains((s) => s.of)
  return domainGroups(list, of)
}

/** The ready questions of «اسأل»: one of them names a domain, so with «إظهار المجالات» off it reads plain. */
export const askSuggested = (show: boolean): string[] => (show ? ASK_SUGGESTED : ASK_SUGGESTED.map((q) => ASK_SUGGESTED_PLAIN[q] ?? q))
export function useAskSuggested(): string[] {
  const show = useDomains((s) => s.show)
  return askSuggested(show)
}

export const domainActions = {
  /** The raw value (the goals edit log calls it, and its «تراجع» / «إلغاء التعديل» put the old one back). */
  setOf(code: string, d: Domain | null) {
    if (domainKeyOf(code) === d) return
    set({ of: { ...state.of, [code]: d } })
  },
  /** «إظهار المجالات». */
  setShow(on: boolean) {
    if (state.show !== on) set({ show: on })
  },
}
