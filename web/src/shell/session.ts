// The session the shell keeps in view (D-171 #13): one bar for focus, breath and meditation. A focus
// session is read from the device (focus/timer.ts: a start and a planned length in `kv`); a breath or a
// meditation session is published by its page with `publishSession`, since a page's own state is not
// something the shell can read. Both are one fact here: which session is running, when it began and how
// long it is planned for. `minimised` says the person put the session aside; it stays so across every
// navigation, and across a hand-over (a breath session that ends into a focus session replaces the
// published one and keeps the flag), until the person returns to it or it ends.

import { useEffect, useState } from 'preact/hooks';

import { loadEnding, loadSession } from '../focus/timer';
import { onPersonChange } from '../sync/scope';

export type SessionKind = 'focus' | 'breath' | 'meditate';

export interface ShellSession {
  kind: SessionKind;
  /** The ISO instant it began. */
  startedAt: string;
  /** The planned length in minutes, or null for a session with no end set. */
  plannedMinutes: number | null;
}

/** The page of each kind: where «العودة إلى الجلسة» leads. */
export const SESSION_HREF: Record<SessionKind, string> = { focus: '/focus', breath: '/breath', meditate: '/meditate' };
export const SESSION_TITLE: Record<SessionKind, string> = { focus: 'التركيز', breath: 'التنفّس', meditate: 'التأمل' };

let published: ShellSession | null = null;
let minimised = false;
const listeners = new Set<() => void>();
const publish = (): void => {
  for (const listener of [...listeners]) listener();
};

/** A page tells the shell its session is running (or, with null, that it ended). Calling it again with
 *  another kind is a hand-over: the bar follows and stays minimised if it was. */
export function publishSession(session: ShellSession | null): void {
  published = session;
  if (session === null) minimised = false;
  publish();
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

/** Back to nothing (tests, and a change of person). */
export function resetSession(): void {
  published = null;
  minimised = false;
  publish();
}

onPersonChange(resetSession);

/** The focus session on this device, running (not frozen at its end), or null. Read on mount, on every page the
 *  person opens (a session started on /focus is in view the moment they leave it) and every 30 s. */
function useStoredFocus(path: string): ShellSession | null {
  const [session, setSession] = useState<ShellSession | null>(null);
  useEffect(() => {
    let alive = true;
    const read = (): void => {
      void Promise.all([loadSession(), loadEnding()])
        .then(([stored, ending]) => {
          if (!alive) return;
          setSession(stored === null || ending !== null ? null : { kind: 'focus', startedAt: stored.startedAt, plannedMinutes: stored.plannedMinutes });
        })
        .catch(() => undefined);
    };
    read();
    const timer = setInterval(read, 30_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [path]);
  return session;
}

export interface ActiveSession {
  session: ShellSession | null;
  minimised: boolean;
}

/** The session in view, and whether it is minimised; draws again on a change. A published session wins over the
 *  one stored on the device (the page that publishes is the one running). */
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
  return { session: published ?? stored, minimised };
}

/** The seconds left of the planned time, never negative; null for a session with no end set. */
export function secondsLeft(session: ShellSession, now: number): number | null {
  if (session.plannedMinutes === null) return null;
  const left = Math.ceil((Date.parse(session.startedAt) + session.plannedMinutes * 60_000 - now) / 1000);
  return Math.max(0, left);
}

/** Whether the path is the page of the session itself. */
export function onOwnPage(kind: SessionKind, path: string): boolean {
  if (kind === 'focus') return path === '/focus';
  if (kind === 'breath') return path === '/breath';
  return path === '/meditate' || path.startsWith('/meditate/');
}
