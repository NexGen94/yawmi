/* The outcomes' domains, live (the owner's decision of 2026-11-16: a domain is optional).
   - An outcome's domain is one of «المهني، الصحي، النفسي، العلمي» or none («بلا مجال»). It starts from
     OUTCOMES[].domain and is changed from the outcome's page only, through the goals group's edit log
     (pages/goals/model.ts `goalActions.edit(…, 'domain', …)`), so the change is pending, logged and undoable
     like every plan field. This store holds the value; it writes no toast of its own.
   - «إظهار المجالات» (settings › الأهداف والمجالات, on by default): off, the outcomes are listed without a
     domain grouping in the goals tree, home and the review, and the home «المجالات» card goes.
   Every place that groups outcomes by domain reads `domainGroups()` (one rule): the four domains in their
   order, then «بلا مجال» last when an outcome has no domain, so no outcome ever drops out of a count. */
import { useSyncExternalStore } from 'react'
import { DOMAINS, OUTCOMES, type Domain, type Hue, type IconName, type Outcome } from './mock'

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
/** The outcomes by domain: the four in their order (kept even when empty, as before), then «بلا مجال»
 *  last, only when an outcome has no domain. Pass `of` from `useDomains((s) => s.of)` in a component. */
export function domainGroups(list: Outcome[] = OUTCOMES, of: Record<string, Domain | null> = state.of): DomainGroup[] {
  const keyOf = (o: Outcome) => (o.code in of ? of[o.code] : o.domain)
  const groups: DomainGroup[] = DOMAINS.map((d) => ({ key: d.key, title: d.title, icon: d.icon, hue: d.hue, outcomes: list.filter((o) => keyOf(o) === d.key) }))
  const none = list.filter((o) => !keyOf(o))
  if (none.length) groups.push({ key: 'none', title: NO_DOMAIN, icon: 'list', hue: 'ink', outcomes: none })
  return groups
}
/** The same, subscribed: re-renders on a domain change. */
export function useDomainGroups(list: Outcome[] = OUTCOMES): DomainGroup[] {
  const of = useDomains((s) => s.of)
  return domainGroups(list, of)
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
