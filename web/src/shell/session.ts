// The session the shell keeps in view (D-171 #13): one bar for focus, breath and meditation.
//
// A focus session lives on the device (focus/timer.ts: a start and a planned length in `kv`), so it survives
// every navigation by itself and the shell only reads it. A breath or a meditation session has no such record:
// its page starts it here with `startRun` and gives the shell what it needs to carry it when the page is left
// (`RunHooks`): to record it at its planned time with nobody looking, and to let go of its sound. The page's
// own view comes and goes; the run does not. Both are one fact for the bar: which session runs, when it began,
// how long it is planned for, and whether it is paused.
//
// «Minimised» is the page left behind: it is set when a page that holds a run unmounts and cleared when a page
// holds it again (or the person returns to it from the bar). It stays set across the hand-over from a breath
// to a focus, until the person returns or the session ends.

import { useEffect, useState } from 'preact/hooks';

import { activeStartMs, loadEnding, loadSession, notifyStoredSessionChange, onStoredSessionChange, pauseStored, resumeStored } from '../focus/timer';
import { onPersonChange } from '../sync/scope';
import { claimRun, HEARTBEAT_MS, onFocusSignal, releaseRun, remoteRun, RUN_KEY, signalFocus, useRemoteRun } from './tabs';

export type SessionKind = 'focus' | 'breath' | 'meditate';

export interface ShellSession {
  kind: SessionKind;
  /** The ISO instant its clock starts from: the real start moved forward by the pauses that were resumed, so the clock
   *  needs no other fact. Not the start a record is made with: the run keeps its real start itself (a pause across
   *  midnight leaves the session on the day it began, D-175). */
  startedAt: string;
  /** The planned length in minutes, or null for a session with no end set. */
  plannedMinutes: number | null;
  /** The ISO instant it was paused at, or null while it runs. */
  pausedAt: string | null;
}

/** What the page of a run hands the shell, which holds it after the page is gone. */
export interface RunHooks {
  /** The planned time came while no page held the run: record it, once, say it ended (`endRun`). */
  finish(): void;
  /** The person changed: let go of the sound and record nothing. */
  drop(): void;
  /** Paused from the bar: silence what plays. */
  pause?(): void;
  /** What the bar says besides the time (a breath: the phase and how far into it): null for nothing. */
  detail?(now: number): { text: string; progress: number } | null;
  /** Resumed from the bar: the start moved forward to `startedMs`; place again what was placed ahead. */
  resume?(startedMs: number): void;
}

/** The page of each kind: where «العودة إلى الجلسة» leads. */
// Each session has its own page (D-171 #15), as the meditation has had since W14.
export const SESSION_HREF: Record<SessionKind, string> = { focus: '/focus/session', breath: '/breath/session', meditate: '/meditate/session' };
export const SESSION_TITLE: Record<SessionKind, string> = { focus: 'التركيز', breath: 'التنفّس', meditate: 'التأمل' };

let live: ShellSession | null = null;
let hooks: RunHooks | null = null;
let minimised = false;
/** How many pages hold a run of each kind in view now (the page of that kind, mounted). */
const holders: Record<SessionKind, number> = { focus: 0, breath: 0, meditate: 0 };
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

const publish = (): void => {
  for (const listener of [...listeners]) listener();
};

/** The time at which the run ends by its plan, or null for one with no end or one that is paused. */
function endMs(session: ShellSession): number | null {
  if (session.plannedMinutes === null || session.pausedAt !== null) return null;
  return Date.parse(session.startedAt) + session.plannedMinutes * 60_000;
}

/** With no page holding the run, a timer ends it at its planned time (a page that does hold it ends it itself). */
function arm(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  if (live === null || hooks === null || holders[live.kind] > 0) return;
  const at = endMs(live);
  if (at === null) return;
  const owner = hooks;
  timer = setTimeout(
    () => {
      timer = null;
      if (hooks !== owner || live === null || holders[live.kind] > 0) return;
      const left = endMs(live);
      if (left !== null && left > Date.now()) {
        arm();
        return;
      }
      owner.finish();
    },
    Math.min(2_000_000_000, Math.max(0, at - Date.now())),
  );
}

// This tab's run, told to the other tabs and kept alive while it runs (see tabs.ts).
let heartbeat: ReturnType<typeof setInterval> | null = null;
function claim(kind: SessionKind): void {
  claimRun(kind, true);
  if (heartbeat !== null) clearInterval(heartbeat);
  heartbeat = setInterval(() => claimRun(kind, true), HEARTBEAT_MS);
}
function unclaim(kind: SessionKind | undefined): void {
  if (heartbeat !== null) clearInterval(heartbeat);
  heartbeat = null;
  if (kind !== undefined) releaseRun(kind);
}
// A tab that closes takes its marker with it.
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => unclaim(live?.kind));

/** A page begins a breath or a meditation. False when another one runs: two never run at once (the page does
 *  not offer to start while one does, and this is the same rule where it cannot see). Begins unminimised: the
 *  person is looking at it. */
export function startRun(session: Omit<ShellSession, 'pausedAt' | 'kind'> & { kind: 'breath' | 'meditate' }, run: RunHooks): boolean {
  if (live !== null || remoteRun() !== null) return false;
  live = { ...session, pausedAt: null };
  hooks = run;
  minimised = false;
  claim(session.kind);
  arm();
  publish();
  return true;
}

/** The run is over (recorded, or abandoned): the bar goes. `keepAside` keeps «minimised» for a session that follows
 *  at once (the hand-over), so the bar does not step aside for a person who is elsewhere. */
export function endRun(options: { keepAside?: boolean; kind?: SessionKind } = {}): void {
  if (live === null && hooks === null) return;
  // a page ends its own kind of run, never another's
  if (options.kind !== undefined && live?.kind !== options.kind) return;
  unclaim(live?.kind);
  live = null;
  hooks = null;
  if (timer !== null) clearTimeout(timer);
  timer = null;
  if (options.keepAside !== true) minimised = false;
  publish();
}

/** Whether a breath or a meditation runs. */
export const hasRun = (): boolean => live !== null;
export const liveRun = (): ShellSession | null => live;
/** What the run says besides the time, at `now`; null while paused or when the kind has nothing to say. */
export const liveDetail = (now: number): { text: string; progress: number } | null =>
  live !== null && live.pausedAt === null ? (hooks?.detail?.(now) ?? null) : null;

/** A page of the run's kind is on screen holding it: the run is its to end, and the bar steps aside while the person is
 *  on that page. Returns the release, which the page calls when it unmounts: the run is then minimised. */
export function holdRun(kind: SessionKind): () => void {
  holders[kind] += 1;
  // the page of the session is open: the bar steps aside (a stored focus session has no live run to match)
  if (live === null || live.kind === kind) minimised = false;
  arm();
  publish();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders[kind] = Math.max(0, holders[kind] - 1);
    if (live?.kind === kind) minimised = true;
    arm();
    publish();
  };
}

/** The person puts the running session aside: the bar stays on every page, including its own. */
export function minimiseSession(): void {
  if (minimised) return;
  minimised = true;
  publish();
}

/** The person returns to the session: the bar steps aside while its page is open. */
export function resumeSession(): void {
  if (!minimised) return;
  minimised = false;
  publish();
}

/** Back to nothing (tests). */
export function resetSession(): void {
  const gone = hooks;
  unclaim(live?.kind);
  live = null;
  hooks = null;
  minimised = false;
  holders.focus = 0;
  holders.breath = 0;
  holders.meditate = 0;
  if (timer !== null) clearTimeout(timer);
  timer = null;
  gone?.drop();
  publish();
}

// Nothing of one person's runs on for the next: the sound is let go of, nothing is recorded.
onPersonChange(resetSession);

// Another tab paused, resumed or otherwise changed the stored focus session: whoever shows it here (the bar, the focus
// page) reads it again now, not at the next poll (D-175).
onFocusSignal(notifyStoredSessionChange);

/** A running session paused: the clock stands, the sound is silenced. Pausing is the bar's. */
export async function pauseSession(): Promise<void> {
  if (live !== null) {
    if (live.pausedAt !== null) return;
    live = { ...live, pausedAt: new Date().toISOString() };
    hooks?.pause?.();
    arm();
    publish();
    return;
  }
  if (await pauseStored()) signalFocus();
}

/** Resumed: the start moves forward by the time it stood, so every reading is as if it had not stopped. */
export async function resumeRun(): Promise<void> {
  if (live !== null) {
    if (live.pausedAt === null) return;
    const stood = Math.max(0, Date.now() - Date.parse(live.pausedAt));
    const startedMs = Date.parse(live.startedAt) + stood;
    live = { ...live, startedAt: new Date(startedMs).toISOString(), pausedAt: null };
    hooks?.resume?.(startedMs);
    arm();
    publish();
    return;
  }
  if (await resumeStored()) signalFocus();
}

/** The focus session on this device, running (not frozen at its end), or null. Read on mount, on every page the
 *  person opens (a session started on /focus is in view the moment they leave it), on every change made from
 *  outside the focus page, and every 30 s. */
function useStoredFocus(path: string): ShellSession | null {
  const [session, setSession] = useState<ShellSession | null>(null);
  useEffect(() => {
    let alive = true;
    const read = (): void => {
      void Promise.all([loadSession(), loadEnding()])
        .then(([stored, ending]) => {
          if (!alive) return;
          // the tabs are told what this one found: a stored session is a running one, a cleared one is not
          if (stored !== null && ending === null) claimRun('focus');
          else if (stored === null) releaseRun('focus');
          setSession(
            stored === null || ending !== null
              ? null
              : { kind: 'focus', startedAt: new Date(activeStartMs(stored)).toISOString(), plannedMinutes: stored.plannedMinutes, pausedAt: stored.pausedAt ?? null },
          );
        })
        .catch(() => undefined);
    };
    read();
    const timer = setInterval(read, 30_000);
    const off = onStoredSessionChange(read);
    // another tab started, paused or ended it: read it now, not at the next poll
    const onStorage = (event: StorageEvent): void => {
      if (event.key === null || event.key === RUN_KEY) read();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      alive = false;
      clearInterval(timer);
      off();
      window.removeEventListener('storage', onStorage);
    };
  }, [path]);
  return session;
}

/** Tells the shell the stored focus session changed (a start from the breath page): the bar reads it at once. */
export const refreshFocus = notifyStoredSessionChange;

export interface ActiveSession {
  session: ShellSession | null;
  minimised: boolean;
}

/** The session in view, and whether it is minimised; draws again on a change. A run held by the shell wins over the
 *  one stored on the device (two never run at once). */
export function useActiveSession(path: string): ActiveSession {
  const stored = useStoredFocus(path);
  const [, tick] = useState(0);
  useEffect(() => {
    const update = (): void => tick((n) => n + 1);
    listeners.add(update);
    return () => {
      listeners.delete(update);
    };
  }, []);
  return { session: live ?? stored, minimised };
}

/** The words under a start button while another session (a breath, a meditation, a focus) runs: two never run at
 *  once, and the one that runs is on the bar under the page. */
export const OTHER_RUNNING = 'جلسة أخرى جارية الآن، وتُستكمل من الشريط أسفل الصفحة';

/** Whether a session of another kind than `kind` runs (the shell's run or the focus on this device): a start page
 *  of `kind` offers no start then. */
export function useOtherRunning(kind: SessionKind, path: string): boolean {
  const { session } = useActiveSession(path);
  const remote = useRemoteRun();
  // a focus session of another tab is the stored one, which the focus page shows itself
  return (session !== null && session.kind !== kind) || (remote !== null && !(kind === 'focus' && remote.kind === 'focus'));
}

/** The run a page of `kind` shows (its start moves on a resume, its pause is the person's): null when another kind
 *  runs or none does. Draws again on a change. */
export function useRun(kind: SessionKind): ShellSession | null {
  const [, tick] = useState(0);
  useEffect(() => {
    const update = (): void => tick((n) => n + 1);
    listeners.add(update);
    return () => {
      listeners.delete(update);
    };
  }, []);
  return live !== null && live.kind === kind ? live : null;
}

/** The seconds left of the planned time, never negative; null for a session with no end set. A paused one reads
 *  as at the moment it was paused. */
export function secondsLeft(session: ShellSession, now: number): number | null {
  if (session.plannedMinutes === null) return null;
  const at = session.pausedAt === null ? now : Math.min(now, Date.parse(session.pausedAt));
  const left = Math.ceil((Date.parse(session.startedAt) + session.plannedMinutes * 60_000 - at) / 1000);
  return Math.max(0, left);
}

/** Whether the path is the page of the session itself. For a meditation only the session's own page: its start page
 *  says where the running one is. The start page of a focus or a breath goes on to the session's page by itself
 *  while one runs (pages/focus, pages/breath), so it counts as the session's page too. */
export function onOwnPage(kind: SessionKind, path: string): boolean {
  if (kind === 'focus') return path === '/focus' || path === '/focus/session';
  if (kind === 'breath') return path === '/breath' || path === '/breath/session';
  return path === '/meditate/session';
}
