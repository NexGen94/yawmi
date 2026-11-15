/* The live state of this group: the AI consent, the reply style, the memory and lenses, the settings
   the person edits, the weekly review and the ask thread. Shared by the review, «اسأل» (page, sheet
   and drawer) and the settings, so a consent given in one is given in all. Not persisted.
   Starts from mock.ts (SETTINGS, ASK_MEMORY) and mock-extra.ts, with ONE deliberate difference: the
   consent starts NOT given, so the first AI request shows the consent step (the mock's point). */
import { useSyncExternalStore } from 'react'
import { ASK_MEMORY, ASK_SCOPES, SETTINGS } from '@/data/mock'
import { actions } from '@/data/store'
import { LATE_NOTICE, LENSES, REMINDERS, TARGETS, type AskAnswer } from './mock-extra'

export type AskPhase = 'idle' | 'consent' | 'loading' | 'ok' | 'error' | 'offline'
export interface MemItem { id: string; text: string; active: boolean; since?: string }
export interface Reminder { key: string; label: string; time: string; days: number[]; on: boolean }

export interface RasState {
  consent: boolean
  personal: boolean
  lines: 1 | 2
  tone: 'direct' | 'explained'
  checkin: 'morning' | 'evening'
  digits: 'latn' | 'arab'
  notes: MemItem[]
  lenses: MemItem[]
  mission: string
  vision: string
  targets: { focusDaily: string; breathWeekly: string }
  reminders: Reminder[]
  late: { on: boolean; time: string }
  push: 'off' | 'on'
  signedOut: boolean
  /** The settings section with unsaved text: its «حفظ» is the one prominent button. */
  dirty: string | null
  /* the weekly review */
  review: 'idle' | 'consent' | 'loading' | 'ok'
  /* the ask thread */
  ask: { phase: AskPhase; question: string; range: string; asked: string; answer: AskAnswer | null; saved: boolean; hint?: boolean }
}

function fresh(): RasState {
  return {
    consent: false,
    personal: false,
    lines: SETTINGS.ai.lines,
    tone: 'direct',
    checkin: SETTINGS.ai.checkin,
    digits: 'latn',
    notes: ASK_MEMORY.map((m) => ({ id: m.id, text: m.text, since: m.since, active: true })),
    lenses: LENSES.map((l) => ({ ...l })),
    mission: SETTINGS.mission,
    vision: SETTINGS.vision,
    targets: { ...TARGETS },
    reminders: REMINDERS.map((r) => ({ ...r, days: [...r.days] })),
    late: { ...LATE_NOTICE },
    push: 'off',
    signedOut: false,
    dirty: null,
    review: 'idle',
    ask: { phase: 'idle', question: '', range: ASK_SCOPES[0], asked: '', answer: null, saved: false },
  }
}

let state: RasState = fresh()
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
export function setRas(patch: Partial<RasState> | ((s: RasState) => Partial<RasState>)) {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) }
  listeners.forEach((l) => l())
}
export function getRas() {
  return state
}
/** Read a slice (a field, not a new object). */
export function useRas<T>(select: (s: RasState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state), () => select(state))
}
export function resetRas() {
  state = fresh()
  listeners.forEach((l) => l())
}

/** The mock's model: answers after a short wait (the real app calls the provider). */
export const THINK_MS = 1100

export function setAsk(patch: Partial<RasState['ask']>) {
  setRas((s) => ({ ask: { ...s.ask, ...patch } }))
}

let lastNote = ''
export const ras = {
  grant(personal: boolean) {
    setRas({ consent: true, personal })
  },
  withdraw() {
    setRas({ consent: false, personal: false })
    actions.toast('سُحبت الموافقة. الذكاء الاصطناعي متوقف حتى الموافقة.')
  },
  saveNote(text: string) {
    const id = `mem-${Date.now()}`
    setRas((s) => ({ notes: [...s.notes, { id, text, since: '15 نوفمبر', active: true }] }))
    lastNote = id
    setAsk({ saved: true })
  },
  /** «تراجع» beside «حُفظ في الذاكرة» (inline: the shell's toast would sit on the pinned composer). */
  unsaveNote() {
    setRas((s) => ({ notes: s.notes.filter((n) => n.id !== lastNote), ask: { ...s.ask, saved: false } }))
  },
  toggle(kind: 'notes' | 'lenses', id: string) {
    setRas((s) => ({ [kind]: s[kind].map((m) => (m.id === id ? { ...m, active: !m.active } : m)) }))
  },
  remove(kind: 'notes' | 'lenses', id: string) {
    const before = state[kind]
    const item = before.find((m) => m.id === id)
    setRas((s) => ({ [kind]: s[kind].filter((m) => m.id !== id) }))
    actions.toast(`حُذف: «${item?.text ?? ''}»`, { undo: () => setRas({ [kind]: before }) })
  },
  addLens(text: string) {
    setRas((s) => ({ lenses: [...s.lenses, { id: `lens-${Date.now()}`, text, active: true }] }))
    actions.toast('أُضيفت العدسة')
  },
  resetMemory() {
    setRas({ notes: [], lenses: [] })
    actions.toast('أُعيد ضبط الذاكرة: حُذفت كل البنود')
  },
}
