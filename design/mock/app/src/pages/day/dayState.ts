/* The live state of the «اليوم» pages: what was typed in the morning and the evening, what was saved,
   and the save line. Kept here (not in store.ts, which belongs to the controller), one copy per moment
   of the mock, so changing the time in the toolbar starts that moment again from mock.ts.
   The shared store still holds what other pages read: morningSaved, dayClosed, moodToday. */
import { useSyncExternalStore } from 'react'
import { EVENING_ENTRY, MOOD_TODAY, MORNING_ENTRY } from '@/data/mock'
import type { PageState, TimeOfDay } from '@/mock/state'
import { MORNING_SUGGESTIONS, type PrioritySource } from './mock-extra'

export type SlotMode = 'own' | 'suggested' | 'accepted'
export interface Slot { title: string; mode: SlotMode; source?: PrioritySource }
export interface MorningDraft { slots: Slot[]; planned: number | null; enthusiasm: string; gratitude: string[]; note: string }

export type PriorityState = 'done' | 'open' | 'moved'
export interface EveningDraft {
  oneMinute: boolean
  score: number | null
  feelings: string[]
  /** null until changed: then the activities are the habits done today */
  activities: string[] | null
  /** the state of each morning priority, by its title */
  prio: Record<string, PriorityState>
  calm: number | null
  distraction: number | null
  presence: number | null
  win: string
  winOutcome: string
  learned: string
  gratitude: string[]
  note: string
}

/** What became of the last save, for the line under the save button. */
export type SaveLine =
  | { kind: 'sent'; part: 'morning' | 'evening' }
  | { kind: 'device'; part: 'morning' | 'evening' }
  | { kind: 'refused'; part: 'morning' | 'evening' }
  | { kind: 'undone'; part: 'morning' | 'evening' }

export interface DayLocal {
  morning: MorningDraft
  /** the morning as last saved (JSON), null before any save */
  morningSaved: string | null
  evening: EveningDraft
  eveningSaved: string | null
  /** the mood signature last logged (score + feelings + activities) */
  moodLogged: string | null
  line: SaveLine | null
  /** yesterday's unsaved draft: shown (pending), opened (held), or gone */
  yesterday: 'pending' | 'held' | 'gone'
}

const emptySlot = (): Slot => ({ title: '', mode: 'own' })

function freshMorning(time: TimeOfDay): MorningDraft {
  if (time === 'morning') return { slots: [emptySlot(), emptySlot(), emptySlot()], planned: null, enthusiasm: '', gratitude: ['', '', ''], note: '' }
  return {
    slots: MORNING_ENTRY.priorities.map((t, i) => (i < 2 ? { title: t, mode: 'accepted' as const, source: MORNING_SUGGESTIONS[i].source } : { title: t, mode: 'own' as const })),
    planned: MORNING_ENTRY.plannedMinutes,
    enthusiasm: MORNING_ENTRY.intention,
    gratitude: [...MORNING_ENTRY.gratitude],
    note: '',
  }
}

/** What a mood log holds: the score, the feelings, and the activities once they were changed by hand
 *  (until then they follow the habits done today, so they do not make the mood «new»). */
export const moodSignature = (score: number | null, feelings: string[], activities: string[] | null) =>
  score === null ? null : JSON.stringify([score, [...feelings].sort((x, y) => x.localeCompare(y)), activities === null ? 'auto' : [...activities].sort((x, y) => x.localeCompare(y))])

function freshEvening(time: TimeOfDay): { draft: EveningDraft; logged: string | null } {
  const score = MOOD_TODAY[time]
  const feelings = time === 'evening' ? [...EVENING_ENTRY.feelings] : []
  const prio: Record<string, PriorityState> = {}
  if (time === 'evening') prio[MORNING_ENTRY.priorities[0]] = 'done'
  const draft: EveningDraft = {
    oneMinute: false, score, feelings, activities: null, prio,
    calm: null, distraction: null, presence: null,
    win: time === 'evening' ? EVENING_ENTRY.achievement : '', winOutcome: time === 'evening' ? 'O3' : '',
    learned: EVENING_ENTRY.learned, gratitude: ['', '', ''], note: '',
  }
  return { draft, logged: moodSignature(score, feelings, null) }
}

/** One copy per moment of the mock, and a blank one for the «فارغة» state (a first day). */
export type DayKey = TimeOfDay | `${TimeOfDay}:empty`
export const dayKey = (time: TimeOfDay, pageState: PageState): DayKey => (pageState === 'empty' ? `${time}:empty` : time)
const byTime = new Map<DayKey, DayLocal>()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** The state of one moment, made from mock.ts the first time it is read. */
export function getDay(key: DayKey): DayLocal {
  let d = byTime.get(key)
  if (!d) {
    const empty = key.endsWith(':empty')
    const time = key.split(':')[0] as TimeOfDay
    const m = freshMorning(empty ? 'morning' : time)
    const e = empty ? { draft: { ...freshEvening('morning').draft, score: null, win: '', winOutcome: '' }, logged: null } : freshEvening(time)
    d = { morning: m, morningSaved: time === 'morning' || empty ? null : JSON.stringify(morningAnswers(m)), evening: e.draft, eveningSaved: null, moodLogged: e.logged, line: null, yesterday: 'pending' }
    byTime.set(key, d)
  }
  return d
}

export function useDayLocal(key: DayKey): DayLocal {
  return useSyncExternalStore(subscribe, () => getDay(key), () => getDay(key))
}

export function patchDay(time: DayKey, patch: Partial<DayLocal> | ((d: DayLocal) => Partial<DayLocal>)) {
  const d = byTime.get(time)
  if (!d) return
  byTime.set(time, { ...d, ...(typeof patch === 'function' ? patch(d) : patch) })
  emit()
}

/** The words a morning saves: suggested slots are not decided, so they are left out. */
export function morningAnswers(m: MorningDraft) {
  return {
    priorities: m.slots.filter((s) => s.mode !== 'suggested' && s.title.trim() !== '').map((s) => s.title.trim()),
    planned: m.planned,
    enthusiasm: m.enthusiasm.trim(),
    gratitude: m.gratitude.map((g) => g.trim()).filter(Boolean),
    note: m.note.trim(),
  }
}
