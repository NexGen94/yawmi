/* The time blocks of the week planner (mock only): which task sits in which hour of which day.
   One copy for the whole session, so moving between weeks keeps what was booked. Pure functions at the
   bottom decide what fits; the component only asks and shows the answer. */
import { useSyncExternalStore } from 'react'
import { DEFAULT_EST, FIRST_HOUR, LAST_HOUR, MAX_SPAN } from './mock-extra'

export interface Slot { iso: string; hour: number }
export type Placements = Record<string, Slot>

let state: Placements = {}
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
const set = (p: Placements) => { state = p; listeners.forEach((l) => l()) }

export const getPlacements = () => state
export const usePlacements = () => useSyncExternalStore(subscribe, getPlacements, getPlacements)
export const plannerActions = {
  place: (id: string, slot: Slot) => set({ ...state, [id]: slot }),
  remove: (id: string) => { const { [id]: _drop, ...rest } = state; void _drop; set(rest) },
  /** put back exactly what was there before a change (the undo of a toast) */
  restore: (id: string, prev: Slot | undefined) => {
    if (prev) set({ ...state, [id]: prev })
    else { const { [id]: _drop, ...rest } = state; void _drop; set(rest) }
  },
}

/** How many hour slots a task takes. */
export const spanOf = (estimateMin?: number) => Math.min(MAX_SPAN, Math.max(1, Math.ceil((estimateMin ?? DEFAULT_EST) / 60)))

export const slotKey = (iso: string, hour: number) => `${iso}|${hour}`
export const parseSlot = (k: string): Slot | null => {
  const [iso, h] = k.split('|')
  return iso && h && !Number.isNaN(+h) ? { iso, hour: +h } : null
}

export interface Occupant { id: string; first: boolean }
/** Every taken slot, keyed by `iso|hour`, optionally leaving one task out (the one being moved). */
export function occupancy(p: Placements, spanById: (id: string) => number, skip?: string): Map<string, Occupant> {
  const m = new Map<string, Occupant>()
  for (const [id, s] of Object.entries(p)) {
    if (id === skip) continue
    for (let i = 0; i < spanById(id); i++) m.set(slotKey(s.iso, s.hour + i), { id, first: i === 0 })
  }
  return m
}

export interface Rules {
  todayIso: string
  /** the first hour of today that is still ahead (the clock of the mock) */
  nowHour: number
  isRest: (iso: string) => boolean
  /** an hour already holding a timed item of the week (day blocks, sessions) */
  busy?: (s: Slot) => boolean
}
/** Why a task cannot go there, in a calm sentence, or null when it fits. No blame: it is about the slot. */
export function whyNot(id: string, span: number, s: Slot, p: Placements, spanById: (id: string) => number, r: Rules): string | null {
  if (s.iso < r.todayIso) return 'هذا اليوم مضى. المناسب اختيار يوم قادم.'
  if (r.isRest(s.iso)) return 'هذا يوم راحة. المناسب اختيار يوم آخر.'
  if (s.iso === r.todayIso && s.hour < r.nowHour) return 'هذه الساعة مضت. المناسب اختيار ساعة قادمة.'
  if (s.hour < FIRST_HOUR || s.hour + span - 1 > LAST_HOUR) return 'لا يتّسع هنا قبل نهاية اليوم. المناسب اختيار ساعة أبكر.'
  const taken = occupancy(p, spanById, id)
  for (let i = 0; i < span; i++) if (taken.has(slotKey(s.iso, s.hour + i)) || r.busy?.({ iso: s.iso, hour: s.hour + i })) return 'في هذه الساعة موعد آخر. المناسب اختيار ساعة فارغة.'
  return null
}
