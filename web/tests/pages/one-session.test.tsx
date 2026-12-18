// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { components } from '../../src/api/schema';
import { beginFocus, clearFollowUp } from '../../src/focus/start';
import { loadSession } from '../../src/focus/timer';
import { handOver, peekPlan, resetMeditateStore } from '../../src/meditate/local';
import BreathPage from '../../src/pages/breath';
import FocusPage from '../../src/pages/focus/index';
import MeditatePage from '../../src/pages/meditate';
import { liveRun, resetSession } from '../../src/shell/session';
import { OTHER_RUNNING } from '../../src/shell/other-running';
import { SessionBar } from '../../src/shell/SessionBar';
import { closeDb, listPending } from '../../src/sync/outbox';
import { routeFocus } from '../helpers/focus-fixtures';
import { json, settings, stubServer } from '../helpers/ai-fixtures';
import { NOON_RIYADH } from '../helpers/today-fixtures';

// One session at a time (D-171 #13), driven through the real pages: a breath, a meditation or a focus session that
// runs is on the bar once the person is elsewhere, and the start page of any of the three offers no second start.
// Each test begins a session with the real controls, leaves its page by rerender, and opens another start page.

vi.mock('../../src/sync/outbox', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/sync/outbox')>();
  return { ...original, scheduleFlush: vi.fn() };
});

const NOW = Date.parse(NOON_RIYADH);
type PageName = 'breath' | 'focus' | 'meditate';
const PATHS: Record<PageName, string> = { breath: '/breath', focus: '/focus', meditate: '/meditate' };

let focusMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  resetSession();
  resetMeditateStore();
  clearFollowUp();
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  // The breath and the meditation read their settings and their week; the focus has its own router of replies.
  const breathServer = stubServer({
    'GET /v1/settings': () => json(settings()),
    'GET /v1/breath/sessions': () => json({ items: [] }),
    'PATCH /v1/settings': (call) => json(settings(call.body as object)),
  });
  focusMock = vi.fn();
  routeFocus(focusMock);
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const path = new URL(request.url).pathname;
    const answer = path === '/v1/settings' || path.startsWith('/v1/breath') ? breathServer.fetchMock : focusMock;
    return (answer as unknown as (i: RequestInfo | URL, o?: RequestInit) => Promise<Response>)(input, init);
  });
  history.replaceState(null, '', '/breath');
});

afterEach(async () => {
  await act(async () => {
    cleanup();
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
  resetSession();
  resetMeditateStore();
  clearFollowUp();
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

/** The shell: the bar over the page that is open (or over a page that is none of the three). */
function Shell({ page }: { page: PageName | null }) {
  return (
    <LocationProvider>
      <SessionBar path={page === null ? '/tasks' : PATHS[page]} />
      {page === 'breath' && <BreathPage />}
      {page === 'focus' && <FocusPage />}
      {page === 'meditate' && <MeditatePage />}
    </LocationProvider>
  );
}

/** A real breath: the page, one minute chosen, «بدء». */
async function beginBreath(): Promise<ReturnType<typeof render>> {
  const view = render(<Shell page="breath" />);
  await screen.findByRole('heading', { level: 1, name: 'التنفّس' });
  fireEvent.input(screen.getByRole('slider', { name: 'المدة' }), { target: { value: '5' } });
  press('بدء');
  await screen.findByRole('img', { name: /فقاعة التنفّس/ });
  return view;
}

/** A real focus session: the page, «بدء». */
async function beginFocusSession(): Promise<ReturnType<typeof render>> {
  const view = render(<Shell page="focus" />);
  await screen.findByRole('button', { name: 'بدء' });
  press('بدء');
  await screen.findByRole('timer');
  return view;
}

/** A real meditation, its minutes running (the settle is over). */
async function beginMeditation(minutes: number): Promise<ReturnType<typeof render>> {
  history.replaceState(null, '', '/meditate');
  const view = render(<Shell page="meditate" />);
  await screen.findByRole('heading', { level: 1, name: 'التأمل' });
  if (minutes === 5) fireEvent.click(within(screen.getByRole('radiogroup', { name: 'المدة بالدقائق' })).getByRole('radio', { name: '5' }));
  else fireEvent.input(screen.getByLabelText('مدة أخرى بالدقائق'), { target: { value: String(minutes) } });
  press('بدء التأمل');
  await screen.findByText(/تبدأ الجلسة بعد/);
  await at(10_000);
  await screen.findByRole('timer');
  return view;
}

describe('the start page of the meditation while a session runs', () => {
  it('a meditation put aside on the bar: the start page offers no second start, only the way back, and the run is untouched', async () => {
    const first = await beginMeditation(5);
    await at(70_000);
    first.rerender(<Shell page={null} />);
    await pause();
    const run = liveRun();
    const plan = peekPlan();
    expect(run?.kind).toBe('meditate');
    expect(plan).not.toBeNull();

    // the section switch of «الجلسات» lands on the start page, not on the session page
    first.unmount();
    history.replaceState(null, '', '/meditate');
    render(<Shell page="meditate" />);
    await screen.findByRole('heading', { level: 1, name: 'التأمل' });
    const start = screen.getByRole('button', { name: 'بدء التأمل' }) as HTMLButtonElement;
    expect(start.disabled).toBe(true);
    const note = screen.getByText(/جلسة تأمل جارية الآن/);
    expect(note.querySelector('a')?.getAttribute('href')).toBe('/meditate/session');
    fireEvent.click(start);
    await pause();
    // the plan and the run are the ones of the session that began, not a new plan
    expect(peekPlan()).toBe(plan);
    expect(liveRun()?.startedAt).toBe(run?.startedAt);
    expect(screen.queryByText(/تبدأ الجلسة بعد/)).toBeNull();
  });

  it('a focus session put aside: no meditation starts over it, and the page says where the session is', async () => {
    const first = await beginFocusSession();
    await waitFor(async () => expect(await loadSession()).not.toBeNull());
    first.rerender(<Shell page={null} />);
    await waitFor(() => expect(barOf()?.getAttribute('data-kind')).toBe('focus'));
    first.rerender(<Shell page="meditate" />);
    await screen.findByRole('heading', { level: 1, name: 'التأمل' });
    await waitFor(() => expect((screen.getByRole('button', { name: 'بدء التأمل' }) as HTMLButtonElement).disabled).toBe(true));
    expect(screen.getByText(OTHER_RUNNING)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'بدء التأمل' }));
    await pause();
    expect(peekPlan()).toBeNull();
    expect((await loadSession())?.plannedMinutes).toBeGreaterThan(0);
  });
});

describe('the start page of the focus while a session runs', () => {
  it('a breath put aside: «بدء» is off, no focus session is stored, and the breath goes on', async () => {
    const first = await beginBreath();
    first.rerender(<Shell page={null} />);
    await waitFor(() => expect(barOf()?.getAttribute('data-kind')).toBe('breath'));
    first.rerender(<Shell page="focus" />);
    await screen.findByRole('heading', { level: 1, name: 'التركيز' });
    const start = (await screen.findByRole('button', { name: 'بدء' })) as HTMLButtonElement;
    await waitFor(() => expect(start.disabled).toBe(true));
    expect(screen.getByText(OTHER_RUNNING)).toBeTruthy();
    fireEvent.click(start);
    await pause();
    expect(await loadSession()).toBeNull();
    expect(liveRun()?.kind).toBe('breath');
  });

  it('a meditation put aside: «بدء» is off too', async () => {
    const first = await beginMeditation(5);
    await at(40_000);
    first.rerender(<Shell page={null} />);
    await waitFor(() => expect(barOf()?.getAttribute('data-kind')).toBe('meditate'));
    first.rerender(<Shell page="focus" />);
    await screen.findByRole('heading', { level: 1, name: 'التركيز' });
    const start = (await screen.findByRole('button', { name: 'بدء' })) as HTMLButtonElement;
    await waitFor(() => expect(start.disabled).toBe(true));
    expect(await loadSession()).toBeNull();
  });

  it('beginFocus itself refuses while a run is held, wherever it is asked from', async () => {
    const first = await beginBreath();
    first.rerender(<Shell page={null} />);
    await waitFor(() => expect(liveRun()?.kind).toBe('breath'));
    expect(await beginFocus({ minutes: 25 })).toBeNull();
    expect(await loadSession()).toBeNull();
  });
});

describe('the end of a meditation put aside belongs to that meditation', () => {
  it('is recorded from its own plan even when the start page has handed over another one meanwhile; the other plan stays', async () => {
    const first = await beginMeditation(1);
    await at(10_000 + 59_900);
    first.rerender(<Shell page={null} />);
    await pause();
    const original = peekPlan();
    expect(original).not.toBeNull();
    // a plan of another session reaches the store (what the start page does for a start)
    const other = { ...(original as NonNullable<typeof original>), minutes: 20, beganMs: undefined };
    handOver(other);
    await at(10_000 + 60_100);
    const events = async (): Promise<components['schemas']['MeditationEndedPayload'][]> =>
      (await listPending()).filter((e) => e.type === 'meditation_ended').map((e) => e.payload as unknown as components['schemas']['MeditationEndedPayload']);
    await waitFor(async () => expect(await events()).toHaveLength(1));
    await pause(300);
    expect(await events()).toHaveLength(1);
    expect((await events())[0]).toMatchObject({ duration_seconds: 60, completed: true });
    expect(peekPlan()).toBe(other);
    expect(liveRun()).toBeNull();
  });
});

describe('a session another tab of the same person runs', () => {
  const mark = (kind: 'breath' | 'meditate' | 'focus'): void => {
    localStorage.setItem('yawmi.run', JSON.stringify({ tab: 'another-tab', user: localStorage.getItem('yawmi.user'), kind, at: Date.now() }));
  };

  it('is heard from the storage event: the three start pages turn their start off while it runs, and on again when it ends', async () => {
    const view = render(<Shell page="breath" />);
    await screen.findByRole('heading', { level: 1, name: 'التنفّس' });
    const startOf = (): HTMLButtonElement => screen.getByRole('button', { name: 'بدء' }) as HTMLButtonElement;
    expect(startOf().disabled).toBe(false);
    mark('meditate');
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'yawmi.run' }));
    });
    expect(startOf().disabled).toBe(true);
    expect(screen.getByText(OTHER_RUNNING)).toBeTruthy();

    view.rerender(<Shell page="focus" />);
    await screen.findByRole('heading', { level: 1, name: 'التركيز' });
    await waitFor(() => expect((screen.getByRole('button', { name: 'بدء' }) as HTMLButtonElement).disabled).toBe(true));

    history.replaceState(null, '', '/meditate');
    view.unmount();
    render(<Shell page="meditate" />);
    await screen.findByRole('heading', { level: 1, name: 'التأمل' });
    expect((screen.getByRole('button', { name: 'بدء التأمل' }) as HTMLButtonElement).disabled).toBe(true);

    localStorage.removeItem('yawmi.run');
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'yawmi.run' }));
    });
    expect((screen.getByRole('button', { name: 'بدء التأمل' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('a focus session another tab started is on this tab\'s bar at once, from the same event', async () => {
    const view = render(<Shell page={null} />);
    await pause();
    expect(barOf()).toBeNull();
    // the other tab wrote the stored session and then its marker
    const { saveSession } = await import('../../src/focus/timer');
    const { scopeTicket } = await import('../../src/data/cache');
    await saveSession({ startedAt: new Date().toISOString(), plannedMinutes: 25 }, scopeTicket());
    localStorage.setItem('yawmi.run', JSON.stringify({ tab: 'another-tab', user: localStorage.getItem('yawmi.user'), kind: 'focus', at: Date.now() }));
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'yawmi.run' }));
    });
    await waitFor(() => expect(barOf()?.getAttribute('data-kind')).toBe('focus'));
    view.unmount();
  });
});
