// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { components } from '../../../src/api/schema';
import { fmt } from '../../../src/lib/format';
import { peekPlan, resetMeditateStore } from '../../../src/meditate/local';
import MeditatePage from '../../../src/pages/meditate';
import { liveRun, resetSession, type RunHooks, startRun } from '../../../src/shell/session';
import { SessionBar } from '../../../src/shell/SessionBar';
import { closeDb, listPending } from '../../../src/sync/outbox';
import { json, stubServer } from '../../helpers/ai-fixtures';

// A meditation that runs is held by the shell (D-171 #13): leaving /meditate/session in the middle of the minutes
// puts it aside on the bar instead of ending it. Every test drives the real page and the real bar.

vi.mock('../../../src/sync/outbox', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../src/sync/outbox')>();
  return { ...original, scheduleFlush: vi.fn() };
});

const NOW = Date.parse('2026-11-10T09:00:00Z');
const SETTLE_MS = 10_000;
const QUESTION = 'كيف كان الذهن في هذه الجلسة؟';

beforeEach(() => {
  resetSession();
  resetMeditateStore();
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  history.replaceState(null, '', '/meditate');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  stubServer({ 'GET /v1/breath/sessions': () => json({ items: [] }) });
});

afterEach(async () => {
  await act(async () => {
    cleanup();
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
  resetSession();
  resetMeditateStore();
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

const at = async (ms: number): Promise<void> => {
  vi.setSystemTime(NOW + ms);
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
};
const pause = (ms = 40): Promise<void> => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
const press = (name: string): boolean => fireEvent.click(screen.getByRole('button', { name }));
const barOf = (): HTMLElement | null => screen.queryByRole('region', { name: 'جلسة جارية' });

type Payload = components['schemas']['MeditationEndedPayload'];
async function meditationEvents(): Promise<Payload[]> {
  return (await listPending()).filter((e) => e.type === 'meditation_ended').map((e) => e.payload as unknown as Payload);
}

function Shell({ open }: { open: boolean }) {
  return (
    <LocationProvider>
      <SessionBar path={open ? location.pathname : '/tasks'} />
      {open && <MeditatePage />}
    </LocationProvider>
  );
}

/** Opens the page, chooses the minutes, lets the settle run out: the minutes are running from NOW + 10 s. */
async function beginSession(minutes: number): Promise<ReturnType<typeof render>> {
  const view = render(<Shell open />);
  await screen.findByRole('heading', { level: 1, name: 'التأمل' });
  if ([5, 10, 15, 20].includes(minutes)) fireEvent.click(within(screen.getByRole('radiogroup', { name: 'المدة بالدقائق' })).getByRole('radio', { name: fmt.num(minutes) }));
  else fireEvent.input(screen.getByLabelText('مدة أخرى بالدقائق'), { target: { value: String(minutes) } });
  press('بدء التأمل');
  await screen.findByText(/تبدأ الجلسة بعد/);
  await at(SETTLE_MS);
  await screen.findByRole('timer');
  return view;
}

describe('leaving the session page in the middle of the minutes', () => {
  it('puts it aside on the bar (its link is the session page) and records nothing; coming back finds it running and «إنهاء» records it once', async () => {
    const view = await beginSession(10);
    await at(SETTLE_MS + 90_000);
    expect(location.pathname).toBe('/meditate/session');
    view.rerender(<Shell open={false} />);
    await pause();
    expect(await meditationEvents()).toHaveLength(0);
    const bar = barOf();
    expect(bar?.getAttribute('data-kind')).toBe('meditate');
    expect(bar?.querySelector('a.sess-back')?.getAttribute('href')).toBe('/meditate/session');
    expect(liveRun()?.kind).toBe('meditate');

    // back, on the session page: the minutes are still running, not a new settle
    view.rerender(<Shell open />);
    await screen.findByRole('timer');
    expect(screen.queryByText(/تبدأ الجلسة بعد/)).toBeNull();
    expect(barOf()).toBeNull();

    press('إنهاء');
    await screen.findByText(QUESTION);
    press('تجاوز السؤال');
    await waitFor(async () => expect(await meditationEvents()).toHaveLength(1));
    await pause();
    const [event] = await meditationEvents();
    expect(event).toMatchObject({ duration_seconds: 90, completed: false });
    expect(liveRun()).toBeNull();
  });

  it('records a session whose time ran out while the page was away: once, complete, with no feeling; the plan is gone', async () => {
    const view = await beginSession(1);
    await at(SETTLE_MS + 59_900);
    view.rerender(<Shell open={false} />);
    // the shell holds the end: it fires 100 ms later on the real clock, when the date is past the plan
    await at(SETTLE_MS + 60_100);
    await waitFor(async () => expect(await meditationEvents()).toHaveLength(1));
    await pause(300);
    expect(await meditationEvents()).toHaveLength(1);
    expect((await meditationEvents())[0]).toMatchObject({ duration_seconds: 60, completed: true });
    expect(liveRun()).toBeNull();
    expect(barOf()).toBeNull();
    expect(peekPlan()).toBeNull();
    // the session page opened afterwards has nothing to show: it goes to the start page
    view.rerender(<Shell open />);
    await waitFor(() => expect(location.pathname).toBe('/meditate'));
  });

  it('leaving during the settle (nothing was practised) ends it there: no run, nothing recorded, no plan', async () => {
    const view = render(<Shell open />);
    await screen.findByRole('heading', { level: 1, name: 'التأمل' });
    press('بدء التأمل');
    await screen.findByText(/تبدأ الجلسة بعد/);
    expect(liveRun()).toBeNull();
    view.rerender(<Shell open={false} />);
    await pause();
    expect(await meditationEvents()).toHaveLength(0);
    expect(liveRun()).toBeNull();
    expect(peekPlan()).toBeNull();
    expect(barOf()).toBeNull();
  });

  it('ended under a minimum of seconds records nothing (the plan carries no run)', async () => {
    await beginSession(10);
    await at(SETTLE_MS + 400);
    press('إنهاء');
    await pause();
    expect(await meditationEvents()).toHaveLength(0);
    expect(liveRun()).toBeNull();
  });
});

describe('a second session while one runs', () => {
  it('is refused at its start: the settle ends, no run is published over the first, nothing is recorded', async () => {
    const view = render(<Shell open />);
    await screen.findByRole('heading', { level: 1, name: 'التأمل' });
    press('بدء التأمل');
    await screen.findByText(/تبدأ الجلسة بعد/);
    // a breath begins elsewhere during the settle (another tab of the shell): the minutes cannot begin
    const other: RunHooks = { finish: () => undefined, drop: () => undefined };
    startRun({ kind: 'breath', startedAt: new Date(NOW).toISOString(), plannedMinutes: 5 }, other);
    await at(SETTLE_MS);
    await pause();
    expect(liveRun()?.kind).toBe('breath');
    expect(await meditationEvents()).toHaveLength(0);
    view.unmount();
  });
});

describe('pause from the bar', () => {
  it('moves the start forward by the time it stood, and the page opened again shows the same clock it stood at', async () => {
    const view = await beginSession(10);
    await at(SETTLE_MS + 60_000);
    view.rerender(<Shell open={false} />);
    await pause();
    press('إيقاف الجلسة مؤقتاً');
    expect(liveRun()?.pausedAt).toBe(new Date(NOW + SETTLE_MS + 60_000).toISOString());
    await at(SETTLE_MS + 360_000);
    press('استئناف الجلسة');
    await pause();
    // five minutes stood still: the minutes began at NOW + 10 s and now begin five minutes later
    expect(liveRun()?.pausedAt).toBeNull();
    expect(liveRun()?.startedAt).toBe(new Date(NOW + SETTLE_MS + 300_000).toISOString());
    expect(peekPlan()?.beganMs).toBe(NOW + SETTLE_MS + 300_000);
    view.rerender(<Shell open />);
    await screen.findByRole('timer');
    expect(screen.getByRole('timer').textContent).toContain('9:00');
  });
});

// D-175: a pause across midnight. The resume moves the clock of the minutes on, but the start the server is told is
// the real one: the session stays on the day it began and counts its active seconds only.
describe('a pause across midnight', () => {
  it('keeps the real start (the day it began on) and records the active seconds only', async () => {
    // Riyadh: the minutes begin 23:58 on the 10th, run a minute, stand still three across midnight, end at 00:03
    const begun = Date.parse('2026-11-10T23:58:00+03:00');
    const clock = async (ms: number): Promise<void> => {
      vi.setSystemTime(begun + ms);
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
    };
    vi.setSystemTime(begun - SETTLE_MS);
    const view = render(<Shell open />);
    await screen.findByRole('heading', { level: 1, name: 'التأمل' });
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'المدة بالدقائق' })).getByRole('radio', { name: fmt.num(10) }));
    press('بدء التأمل');
    await screen.findByText(/تبدأ الجلسة بعد/);
    await clock(0);
    await screen.findByRole('timer');
    await clock(60_000);
    view.rerender(<Shell open={false} />);
    await pause();
    press('إيقاف الجلسة مؤقتاً');
    await clock(240_000);
    press('استئناف الجلسة');
    await pause();
    await clock(300_000);
    view.rerender(<Shell open />);
    await screen.findByRole('timer');
    press('إنهاء');
    await screen.findByText(QUESTION);
    press('تجاوز السؤال');
    await waitFor(async () => expect(await meditationEvents()).toHaveLength(1));
    const [event] = await meditationEvents();
    expect(event).toMatchObject({
      started_at: new Date(begun).toISOString(),
      ended_at: new Date(begun + 300_000).toISOString(),
      duration_seconds: 120,
      completed: false,
    });
  });

  it('a session paused across midnight that runs out away from its page keeps its real start too', async () => {
    const begun = Date.parse('2026-11-10T23:58:00+03:00');
    const clock = async (ms: number): Promise<void> => {
      vi.setSystemTime(begun + ms);
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
    };
    vi.setSystemTime(begun - SETTLE_MS);
    const view = render(<Shell open />);
    await screen.findByRole('heading', { level: 1, name: 'التأمل' });
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'المدة بالدقائق' })).getByRole('radio', { name: fmt.num(5) }));
    press('بدء التأمل');
    await screen.findByText(/تبدأ الجلسة بعد/);
    await clock(0);
    await screen.findByRole('timer');
    await clock(299_800);
    view.rerender(<Shell open={false} />);
    await pause();
    press('إيقاف الجلسة مؤقتاً');
    await clock(479_800);
    press('استئناف الجلسة');
    await pause();
    // its last 200 ms run with nobody on its page: the shell records it at its planned end (armed at the resume on
    // the real clock with what is left)
    vi.setSystemTime(begun + 480_100);
    await waitFor(async () => expect(await meditationEvents()).toHaveLength(1));
    const [event] = await meditationEvents();
    expect(event).toMatchObject({
      started_at: new Date(begun).toISOString(),
      ended_at: new Date(begun + 480_000).toISOString(),
      duration_seconds: 300,
      completed: true,
    });
  });
});
