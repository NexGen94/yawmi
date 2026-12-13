/* المهام: the priority of a task (glass sample). The shared task (data/mock.ts) has no priority field and
   this group may not change it, so the priority lives HERE, by task id, on the same pattern as the habits'
   own extra fields (pages/habits/hb-store.ts). Not persisted, like every store of the mock. A priority is
   always a word beside a flag («عالية»، «متوسطة»، «منخفضة»), never a colour alone.
   A task without a priority is the ordinary one: nothing is shown for it. */
import { useSyncExternalStore } from 'react'

export type Priority = 'high' | 'mid' | 'low'

/** The three levels in order: the short word (a row), the full word (spoken, the form). */
export const PRIORITIES: { id: Priority; short: string; word: string }[] = [
  { id: 'high', short: 'عالية', word: 'أولوية عالية' },
  { id: 'mid', short: 'متوسطة', word: 'أولوية متوسطة' },
  { id: 'low', short: 'منخفضة', word: 'أولوية منخفضة' },
]
export const PRIORITY_SHORT = Object.fromEntries(PRIORITIES.map((p) => [p.id, p.short])) as Record<Priority, string>
export const PRIORITY_WORD = Object.fromEntries(PRIORITIES.map((p) => [p.id, p.word])) as Record<Priority, string>
/** For sorting: a high priority first, then medium, then a task with none, then low. */
export const PRIORITY_RANK = (p: Priority | undefined): number => (p === 'high' ? 0 : p === 'mid' ? 1 : p === 'low' ? 3 : 2)

/** The seed of the mock: a few of the seeded tasks already carry one, so the page shows the flags. */
const SEED: Record<string, Priority> = { 't-late-1': 'high', 't-2': 'high', 't-today-2': 'mid', 't-o6-2': 'low' }

let map: Record<string, Priority> = { ...SEED }
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l) }

/** Sets (or clears, with undefined) the priority of one task. */
export function setPriority(id: string, p: Priority | undefined) {
  if (!id || map[id] === p) return
  const next = { ...map }
  if (p) next[id] = p
  else delete next[id]
  map = next
  listeners.forEach((l) => l())
}
export const priorityOf = (id: string): Priority | undefined => map[id]

/** One task's priority (re-renders when it changes). */
export function usePriority(id: string): Priority | undefined {
  return useSyncExternalStore(subscribe, () => map[id], () => map[id])
}
/** Every priority, by task id (the object is replaced on a change, so it is stable between changes). */
export function usePriorities(): Record<string, Priority> {
  return useSyncExternalStore(subscribe, () => map, () => map)
}
