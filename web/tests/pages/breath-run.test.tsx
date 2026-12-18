// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { components } from '../../src/api/schema';
import { clearFollowUp, peekFollowUp, setFollowUp } from '../../src/focus/start';
import { loadSession } from '../../src/focus/timer';
import BreathPage from '../../src/pages/breath';
import { liveRun, resetSession, type RunHooks, startRun } from '../../src/shell/session';
import { SessionBar } from '../../src/shell/SessionBar';
import { closeDb, listPending } from '../../src/sync/outbox';
import { json, settings, stubServer } from '../helpers/ai-fixtures';

// The paced breath is held by the shell (D-171 #13): leaving the page puts it aside on the session bar instead of
// ending it. Every test drives the real page and the real bar, and clicks their real controls.

vi.mock('../../src/sync/outbox', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/sync/outbox')>();
  return { ...original, scheduleFlush: vi.fn() };
});

const NOW = Date.parse('2026-11-10T09:00:00Z');

beforeEach(() => {
  resetSession();
  clearFollowUp();
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  history.replaceState(null, '', '/breath');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  stubServer({
    'GET /v1/settings': () => json(settings()),
    'GET /v1/breath/sessions': () => json({ items: [] }),
    'PATCH /v1/settings': (call) => json(settings(call.body as object)),
  });
});

afterEach(async () => {
  await act(async () => {
    cleanup();
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
  resetSession();
  clearFollowUp();
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

const at = (ms: number): void => {
  vi.setSystemTime(NOW + ms);
};
const pause = (ms = 40): Promise<void> => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
const press = (name: string): boolean => fireEvent.click(screen.getByRole('button', { name }));
const bubble = (): Promise<HTMLElement> => screen.findByRole('img', { name: /فقاعة التنفّس/ });
const chooseMinutes = (minutes: number): boolean => fireEvent.input(screen.getByRole('slider', { name: 'المدة' }), { target: { value: String(minutes) } });
const barOf = (): HTMLElement | null => screen.queryByRole('region', { name: 'جلسة جارية' });

type Payload = components['schemas']['BreathEndedPayload'];
async function breathEvents(): Promise<Payload[]> {
  return (await listPending()).filter((e) => e.type === 'breath_ended').map((e) => e.payload as Payload);
}

/** The page of the breath, or the page of somewhere else, with the bar of the shell over both. */
function Shell({ open }: { open: boolean }) {
  return (
    <LocationProvider>
      <SessionBar path={open ? '/breath' : '/tasks'} />
      {open && <BreathPage />}
    </LocationProvider>
  );
}

async function openAndStart(minutes: number): Promise<ReturnType<typeof render>> {
  const view = render(<Shell open />);
  await screen.findByRole('heading', { level: 1, name: 'التنفّس' });
  chooseMinutes(minutes);
  press('بدء');
  await bubble();
  return view;
}

describe('leaving the page of a running breath', () => {
  it('puts it aside on the bar and records nothing; coming back finds it running, and «إنهاء» records it once with the answer', async () => {
    const view = await openAndStart(5);
    at(95_000);
    expect(barOf()).toBeNull();
    view.rerender(<Shell open={false} />);
    await pause();
    expect(await breathEvents()).toHaveLength(0);
    const bar = barOf();
    expect(bar?.getAttribute('data-kind')).toBe('breath');
    expect(bar?.querySelector('a.sess-back')?.getAttribute('href')).toBe('/breath/session');

    // back: the same run, not a fresh start, and the bar steps aside
    view.rerender(<Shell open />);
    await bubble();
    expect(screen.queryByRole('button', { name: 'بدء' })).toBeNull();
    expect(barOf()).toBeNull();

    press('إنهاء');
    await screen.findByRole('group', { name: 'الشعور بعد الجلسة' });
    press('أهدأ');
    await waitFor(async () => expect(await breathEvents()).toHaveLength(1));
    await pause();
    const [event] = await breathEvents();
    expect(event).toMatchObject({ duration_seconds: 95, completed: false, feeling: 'calmer' });
    expect(liveRun()).toBeNull();
  });

  it('records a breath whose time ran out while the page was away: once, complete, with no feeling, and the bar goes', async () => {
    const view = await openAndStart(1);
    at(59_900);
    view.rerender(<Shell open={false} />);
    // the shell holds the end: it fires 100 ms later on the real clock, when the date is past the plan
    at(60_100);
    await waitFor(async () => expect(await breathEvents()).toHaveLength(1));
    await pause(300);
    expect(await breathEvents()).toHaveLength(1);
    const [event] = await breathEvents();
    expect(event).toMatchObject({ duration_seconds: 60, completed: true, feeling: null });
    expect(liveRun()).toBeNull();
    expect(barOf()).toBeNull();
    // the page found afterwards is at its start, not running
    view.rerender(<Shell open />);
    await screen.findByRole('button', { name: 'بدء' });
  });

  it('ends a run of under a second with «إنهاء» and records nothing', async () => {
    await openAndStart(5);
    at(400);
    press('إنهاء');
    await pause();
    expect(await breathEvents()).toHaveLength(0);
    expect(liveRun()).toBeNull();
    expect(screen.queryByRole('group', { name: 'الشعور بعد الجلسة' })).toBeNull();
  });
});

describe('a second session while one runs', () => {
  it('is not offered: «بدء» is off and the page says where the running one is', async () => {
    const other: RunHooks = { finish: () => undefined, drop: () => undefined };
    startRun({ kind: 'meditate', startedAt: new Date(NOW).toISOString(), plannedMinutes: 10 }, other);
    render(<Shell open />);
    await screen.findByRole('heading', { level: 1, name: 'التنفّس' });
    expect((screen.getByRole('button', { name: 'بدء' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/جلسة أخرى جارية الآن/)).toBeTruthy();
  });
});

describe('pause from the bar', () => {
  it('freezes the page: it says paused, and «استئناف» on the page moves the start forward by the time it stood', async () => {
    const view = await openAndStart(5);
    at(30_000);
    view.rerender(<Shell open={false} />);
    await pause();
    press('إيقاف الجلسة مؤقتاً');
    expect(liveRun()?.pausedAt).toBe(new Date(NOW + 30_000).toISOString());
    // two minutes stand still, away from the page
    at(150_000);
    view.rerender(<Shell open />);
    await bubble();
    expect(screen.getByText('الجلسة متوقفة مؤقتاً')).toBeTruthy();
    // the clock stood at 30 s: 4:30 left of 5:00 (the breath page writes it as m:ss)
    expect(document.querySelector('.breath-left')?.textContent).toContain('4:30');
    press('استئناف');
    await pause();
    expect(liveRun()?.pausedAt).toBeNull();
    expect(liveRun()?.startedAt).toBe(new Date(NOW + 120_000).toISOString());
    expect(screen.queryByText('الجلسة متوقفة مؤقتاً')).toBeNull();
  });
});

describe('«تنفّس أولاً»: the focus after the breath', () => {
  it('shows what comes after, can be cancelled, and is dropped when the page is left without a session', async () => {
    setFollowUp({ minutes: 25 });
    const view = render(<Shell open />);
    await screen.findByText(/بعد هذه الجلسة يبدأ التركيز/);
    press('بلا تركيز بعدها');
    expect(peekFollowUp()).toBeNull();
    setFollowUp({ minutes: 25 });
    view.rerender(<Shell open={false} />);
    expect(peekFollowUp()).toBeNull();
  });

  it('answering starts the focus session and takes the person to /focus/session', async () => {
    setFollowUp({ minutes: 25, goalRef: null, habitCode: null, planId: null });
    render(<Shell open />);
    await screen.findByRole('heading', { level: 1, name: 'التنفّس' });
    chooseMinutes(1);
    press('بدء');
    await bubble();
    at(60_000);
    await screen.findByRole('group', { name: 'الشعور بعد الجلسة' });
    press('تجاوز');
    await waitFor(async () => expect((await loadSession())?.plannedMinutes).toBe(25));
    await waitFor(() => expect(location.pathname).toBe('/focus/session'));
    expect(await breathEvents()).toHaveLength(1);
    expect(peekFollowUp()).toBeNull();
  });

  it('a breath that ended on its page starts the focus whether the question is answered or the page is left: one session each way', async () => {
    setFollowUp({ minutes: 25 });
    const view = render(<Shell open />);
    await screen.findByRole('heading', { level: 1, name: 'التنفّس' });
    chooseMinutes(1);
    press('بدء');
    await bubble();
    at(60_000);
    await screen.findByRole('group', { name: 'الشعور بعد الجلسة' });
    // the person follows a link from the question without answering it
    view.rerender(<Shell open={false} />);
    await waitFor(async () => expect((await loadSession())?.plannedMinutes).toBe(25));
    await waitFor(() => expect(barOf()?.getAttribute('data-kind')).toBe('focus'));
    await waitFor(async () => expect(await breathEvents()).toHaveLength(1));
    await pause(200);
    expect(await breathEvents()).toHaveLength(1);
    expect((await breathEvents())[0]).toMatchObject({ feeling: null });
    expect(peekFollowUp()).toBeNull();
    expect((await listPending()).filter((e) => e.type === 'focus_started')).toHaveLength(1);
  });

  it('a breath that ends while the page is away still starts the focus, and the bar follows the new kind, still aside', async () => {
    setFollowUp({ minutes: 25 });
    const view = render(<Shell open />);
    await screen.findByRole('heading', { level: 1, name: 'التنفّس' });
    chooseMinutes(1);
    press('بدء');
    await bubble();
    at(59_900);
    view.rerender(<Shell open={false} />);
    at(60_100);
    await waitFor(async () => expect((await loadSession())?.plannedMinutes).toBe(25));
    await waitFor(() => expect(barOf()?.getAttribute('data-kind')).toBe('focus'));
    expect(await breathEvents()).toHaveLength(1);
    // the person never returned: the bar is still there on the focus page
    view.rerender(
      <LocationProvider>
        <SessionBar path="/focus" />
      </LocationProvider>,
    );
    await waitFor(() => expect(barOf()?.getAttribute('data-kind')).toBe('focus'));
  });
});

// D-175: a pause across midnight. The bar's resume moves the run's clock on by the time it stood, but the start the
// server is told is the real one, so the session stays on the day it began and counts its active seconds only.
describe('a pause across midnight', () => {
  it('keeps the real start (the day it began on) and records the active seconds only', async () => {
    // Riyadh: it begins 23:58 on the 10th, runs a minute, stands still three minutes across midnight, ends at 00:03
    const begun = Date.parse('2026-11-10T23:58:00+03:00');
    const clock = (ms: number): void => {
      vi.setSystemTime(begun + ms);
    };
    clock(0);
    const view = await openAndStart(5);
    clock(60_000);
    view.rerender(<Shell open={false} />);
    await pause();
    press('إيقاف الجلسة مؤقتاً');
    clock(240_000);
    press('استئناف الجلسة');
    await pause();
    clock(300_000);
    view.rerender(<Shell open />);
    await bubble();
    press('إنهاء');
    await screen.findByRole('group', { name: 'الشعور بعد الجلسة' });
    press('أهدأ');
    await waitFor(async () => expect(await breathEvents()).toHaveLength(1));
    const [event] = await breathEvents();
    expect(event).toMatchObject({
      started_at: new Date(begun).toISOString(),
      ended_at: new Date(begun + 300_000).toISOString(),
      duration_seconds: 120,
      completed: false,
    });
  });

  it('a breath paused across midnight that runs out away from its page keeps its real start too', async () => {
    const begun = Date.parse('2026-11-10T23:58:00+03:00');
    vi.setSystemTime(begun);
    const view = await openAndStart(1);
    vi.setSystemTime(begun + 59_800);
    view.rerender(<Shell open={false} />);
    await pause();
    press('إيقاف الجلسة مؤقتاً');
    // three minutes stand still, across midnight; then it runs its last 200 ms with nobody on its page (the shell
    // holds the end on the real clock, so it is armed at the resume with what is left)
    vi.setSystemTime(begun + 239_800);
    press('استئناف الجلسة');
    await pause();
    vi.setSystemTime(begun + 240_100);
    await waitFor(async () => expect(await breathEvents()).toHaveLength(1));
    const [event] = await breathEvents();
    expect(event).toMatchObject({
      started_at: new Date(begun).toISOString(),
      ended_at: new Date(begun + 240_000).toISOString(),
      duration_seconds: 60,
      completed: true,
    });
  });
});

// D-171 #15: the running breath and its question have their own route, /breath/session.
describe('the route of the breath', () => {
  it('«بدء» moves to /breath/session in place, and the answered question comes back to /breath', async () => {
    const before = history.length;
    await openAndStart(5);
    await waitFor(() => expect(location.pathname).toBe('/breath/session'));
    expect(history.length).toBe(before);
    at(30_000);
    press('إنهاء');
    await screen.findByRole('group', { name: 'الشعور بعد الجلسة' });
    expect(location.pathname).toBe('/breath/session');
    press('أهدأ');
    await waitFor(() => expect(location.pathname).toBe('/breath'));
    await screen.findByRole('button', { name: 'بدء' });
  });

  it('a link away from a running breath is followed: the page, still drawn while the next one loads, does not pull back', async () => {
    await openAndStart(5);
    await waitFor(() => expect(location.pathname).toBe('/breath/session'));
    // the router keeps the breath page on the screen until the next page is loaded, with the new path already
    act(() => {
      history.pushState(null, '', '/tasks');
      dispatchEvent(new PopStateEvent('popstate'));
    });
    await pause();
    expect(location.pathname).toBe('/tasks');
  });

  it('/breath/session with nothing running (a cold visit, a reload) goes to /breath in place', async () => {
    history.replaceState(null, '', '/breath/session');
    render(<Shell open />);
    await screen.findByRole('button', { name: 'بدء' });
    await waitFor(() => expect(location.pathname).toBe('/breath'));
  });

  it('the breath to focus hand-over, left unanswered: the bar is the focus, and it leads back to /focus/session', async () => {
    setFollowUp({ minutes: 25 });
    const view = render(<Shell open />);
    await screen.findByRole('heading', { level: 1, name: 'التنفّس' });
    chooseMinutes(1);
    press('بدء');
    await bubble();
    at(60_000);
    await screen.findByRole('group', { name: 'الشعور بعد الجلسة' });
    view.rerender(<Shell open={false} />);
    await waitFor(() => expect(barOf()?.getAttribute('data-kind')).toBe('focus'));
    expect(barOf()?.querySelector('a.sess-back')?.getAttribute('href')).toBe('/focus/session');
  });
});
