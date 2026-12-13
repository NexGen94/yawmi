/* The live state of this group: the AI consent, the reply style, the memory and lenses, the settings
   the person edits, the weekly review and the ask thread. Shared by the review, «اسأل» (page, sheet
   and drawer) and the settings. Not persisted. Starts from mock.ts (SETTINGS, ASK_MEMORY) and
   mock-extra.ts. The AI consent is NOT here: it is the app's one, in data/store.ts (aiConsent,
   aiPersonal), so a consent given on the day page, the review, «اسأل» or the settings is given in all. */
import { useSyncExternalStore } from 'react'
import { ASK_MEMORY, ASK_SCOPES, SETTINGS } from '@/data/mock'
import { actions } from '@/data/store'
import {
  LATE_NOTICE, LENSES, REMINDERS, TARGETS, WEEK_OBJ_LAST, WEEK_OBJ_MAX, WEEK_OBJ_NEXT, type AskAnswer, type LastWeekObjective, type WeekObjective, type WeekObjState,
} from './mock-extra'

export type AskPhase = 'idle' | 'consent' | 'loading' | 'ok' | 'error' | 'offline'
export interface MemItem { id: string; text: string; active: boolean; since?: string }
export interface Reminder { key: string; label: string; time: string; days: number[]; on: boolean }

export interface RasState {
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
  /** the weekly objectives: last week's with their state, and the 1–3 set for next week */
  weekObj: { last: LastWeekObjective[]; next: WeekObjective[] }
  /* the ask thread */
  ask: { phase: AskPhase; question: string; range: string; asked: string; answer: AskAnswer | null; saved: boolean; hint?: boolean }
}

function fresh(): RasState {
  return {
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
    weekObj: { last: WEEK_OBJ_LAST.map((o) => ({ ...o })), next: WEEK_OBJ_NEXT.map((o) => ({ ...o })) },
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
  /** The consent is the app's one (data/store.ts aiConsent), shared with the day page and the home page. */
  grant(personal: boolean) {
    actions.grantConsent(personal)
  },
  withdraw() {
    actions.withdrawConsent()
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
  /* the weekly objectives: 1–3 for next week, each tied to a big goal (the card in the weekly review) */
  addObjective(text: string, outcome: string): boolean {
    const t = text.trim()
    if (!t || state.weekObj.next.length >= WEEK_OBJ_MAX) return false
    setRas((s) => ({ weekObj: { ...s.weekObj, next: [...s.weekObj.next, { id: `wo-${Date.now()}`, text: t, outcome }] } }))
    return true
  },
  removeObjective(id: string) {
    const before = state.weekObj
    const item = before.next.find((o) => o.id === id)
    if (!item) return
    // a carried one goes back to «ما زال مفتوحاً» in last week's list
    const from = id.endsWith('-c') ? id.slice(0, -2) : null
    setRas((s) => ({ weekObj: { last: s.weekObj.last.map((o) => (o.id === from ? { ...o, state: 'open' as WeekObjState } : o)), next: s.weekObj.next.filter((o) => o.id !== id) } }))
    actions.toast(`حُذف هدف الأسبوع: «${item.text}»`, { undo: () => setRas({ weekObj: before }) })
  },
  /** Mark one of last week's objectives: achieved, carried to next week (a copy there), or open again. */
  setLastObjective(id: string, to: WeekObjState) {
    const before = state.weekObj
    const o = before.last.find((x) => x.id === id)
    if (!o) return
    let next = before.next.filter((n) => n.id !== `${id}-c`)
    if (to === 'carried') {
      if (next.length >= WEEK_OBJ_MAX) {
        actions.toast('أهداف الأسبوع القادم ثلاثة بالفعل. يُحذف هدف منها ثم يُنقل هذا.', { tone: 'warn' })
        return
      }
      next = [...next, { id: `${id}-c`, text: o.text, outcome: o.outcome }]
    }
    setRas({ weekObj: { last: before.last.map((x) => (x.id === id ? { ...x, state: to } : x)), next } })
    if (to === 'carried') actions.toast('نُقل إلى أهداف الأسبوع القادم', { undo: () => setRas({ weekObj: before }) })
  },
  resetMemory() {
    setRas({ notes: [], lenses: [] })
    actions.toast('أُعيد ضبط الذاكرة: حُذفت كل البنود')
  },
}
