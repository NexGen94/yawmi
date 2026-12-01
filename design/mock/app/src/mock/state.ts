/* The mock controls: theme, size, page state, time of day, round button, glass, and a few extras.
   This is NOT part of the app. Pages read it through useMock() / useLayout() / useDay().
   Everything persists in localStorage when it can (wrapped, optional) and is drivable from
   window.__mock for screenshot tools: __mock.set({ size: 390, theme: 'light' }). */
import { useSyncExternalStore } from 'react'

export type Theme = 'dark' | 'light' | 'auto'
/** 'auto' fills the window and takes the size class from its width; a number draws a device frame. */
export type SizeMode = 'auto' | 390 | 768 | 1440
export type PageState = 'normal' | 'empty' | 'loading' | 'error' | 'offline'
export type TimeOfDay = 'morning' | 'day' | 'evening'
export type RoundMode = 'ask' | 'plus'
export type GlassMode = 'live' | 'solid'
/** The layout class the app is drawn in: phone < 640 ≤ tablet < 1200 ≤ desk (02-ia §2.3). */
export type Layout = 'phone' | 'tablet' | 'desk'

export interface MockState {
  theme: Theme
  size: SizeMode
  pageState: PageState
  time: TimeOfDay
  round: RoundMode
  glass: GlassMode
  /** A focus session running in the shell bar (extra control, for reviewing the shell). */
  session: boolean
  /** The «نسخة جديدة متاحة» shell banner (extra control). */
  update: boolean
  /** The mock toolbar: 'open', 'min' (a small handle), 'off' (hidden, for screenshots). */
  toolbar: 'open' | 'min' | 'off'
  /** Tall mode: the app grows to its content and the document scrolls (for full-page shots). */
  tall: boolean
}

const DEFAULTS: MockState = {
  theme: 'auto',
  size: 'auto',
  pageState: 'normal',
  time: 'day',
  // (2026-11-16, the owner's decision) «+» by default: the round button opens the quick log, and «اسأل» is
  // the round glass button in the header capsule; the toolbar switch still shows «اسأل» on the round button
  round: 'plus',
  glass: 'solid',
  session: false,
  update: false,
  toolbar: 'open',
  tall: false,
}

const KEY = 'yawmi-mock-v2'
/** The key before the «+» default (2026-11-16): its choices are kept, except the round button, which
 *  every saved v1 state holds as «اسأل» (the old default), so the new default shows once. */
const KEY_V1 = 'yawmi-mock-v1'

function load(): MockState {
  try {
    const raw = window.localStorage.getItem(KEY)
    if (raw) return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<MockState>), tall: false }
    const old = window.localStorage.getItem(KEY_V1)
    if (old) {
      const { round: _round, ...keep } = JSON.parse(old) as Partial<MockState>
      void _round
      return { ...DEFAULTS, ...keep, tall: false }
    }
  } catch {
    /* storage blocked: defaults */
  }
  return { ...DEFAULTS }
}

let state: MockState = typeof window === 'undefined' ? { ...DEFAULTS } : load()
const listeners = new Set<() => void>()

function save() {
  try {
    const { tall: _tall, ...keep } = state
    void _tall
    window.localStorage.setItem(KEY, JSON.stringify(keep))
  } catch {
    /* optional */
  }
}

export function getMock(): MockState {
  return state
}

export function setMock(patch: Partial<MockState>) {
  state = { ...state, ...patch }
  save()
  applyRoot()
  listeners.forEach((l) => l())
}

export function resetMock() {
  setMock({ ...DEFAULTS })
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** All mock controls. Re-renders when any of them changes. */
export function useMock(): MockState {
  return useSyncExternalStore(subscribe, getMock, getMock)
}

/** Applies theme and glass to <html>, where tokens.css reads them. */
export function applyRoot() {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (state.theme === 'auto') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', state.theme)
  root.classList.toggle('solid-glass', state.glass === 'solid')
  root.toggleAttribute('data-tall', state.tall)
  syncThemeColor()
}

/** The browser bar takes the page's own --bg, also when the mock forces a theme (06-review ن2):
 *  one meta, its value read from the tokens, never a literal. */
function syncThemeColor() {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (meta) meta.content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
}
if (typeof window !== 'undefined') window.matchMedia?.('(prefers-color-scheme: light)').addEventListener?.('change', () => syncThemeColor())

/* ---------- the clock of the mock: three moments of Sunday 15 November 2026 ---------- */
export interface DayClock {
  time: TimeOfDay
  /** «7:40» */
  clock: string
  /** «7:40 صباحاً» */
  clockLong: string
  /** minutes since midnight, Mecca time */
  minutes: number
  /** before 15:00, the switch hour of the real app (part.ts) */
  beforeSwitch: boolean
}

export const CLOCKS: Record<TimeOfDay, DayClock> = {
  morning: { time: 'morning', clock: '7:40', clockLong: '7:40 صباحاً', minutes: 7 * 60 + 40, beforeSwitch: true },
  day: { time: 'day', clock: '1:20', clockLong: '1:20 مساءً', minutes: 13 * 60 + 20, beforeSwitch: true },
  evening: { time: 'evening', clock: '9:10', clockLong: '9:10 مساءً', minutes: 21 * 60 + 10, beforeSwitch: false },
}

declare global {
  interface Window {
    __mock?: {
      get: () => MockState
      set: (p: Partial<MockState>) => void
      reset: () => void
      go: (hash: string) => void
      ready: () => boolean
      /** every registered page: id, path, title, group, nav, chrome and its #index entries */
      routes: () => { id: string; path: string; title: string; group: string; nav: string | null; chrome: string; index: { label: string; to: string; note?: string }[] }[]
    }
  }
}
