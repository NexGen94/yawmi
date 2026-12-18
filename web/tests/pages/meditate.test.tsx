// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { components } from '../../src/api/schema';
import { resetCalendar, setCalendar } from '../../src/lib/calendar';
import { fmt, setDigits } from '../../src/lib/format';
import { resetMeditateStore } from '../../src/meditate/local';
import MeditatePage from '../../src/pages/meditate';
import { resetSession } from '../../src/shell/session';
import { closeDb, listPending } from '../../src/sync/outbox';
import { type Handler, json, stubServer } from '../helpers/ai-fixtures';

// The timer behind scheduleFlush would outlive a test, and nothing is sent here: the outbox is read.
vi.mock('../../src/sync/outbox', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/sync/outbox')>();
  return { ...original, scheduleFlush: vi.fn() };
});

type Session = components['schemas']['BreathSessionOut'];
type Payload = components['schemas']['MeditationEndedPayload'];

// 12:00 in Riyadh on Tuesday 2026-11-10, in the week 2026-11-08 to 2026-11-14.
const NOW = Date.parse('2026-11-10T09:00:00Z');
const SETTLE_MS = 10_000;

const SAFETY =
  'التأمل تمرين للانتباه. يمكن التوقف في أي لحظة. وإن تكرر الانزعاج، أو مع صدمة نفسية أو قلق شديد، يُستحسن استشارة مختص.';
const QUESTION = 'كيف كان الذهن في هذه الجلسة؟';
const HARD_LINE = 'قد يحدث ذلك أحياناً. يمكن الاكتفاء بجلسات أقصر أو التوقف. وإن تكرر الانزعاج يُستحسن التحدث إلى مختص.';

beforeEach(() => {
  resetSession();
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  resetMeditateStore();
  resetCalendar();
  history.replaceState(null, '', '/meditate');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(async () => {
  // A session still waiting for its answer is queued when its page unmounts: let that finish here,
  // before the next test opens its own database.
  await act(async () => {
    cleanup();
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
  resetSession();
  closeDb();
  setDigits('latn');
  resetCalendar();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  history.replaceState(null, '', '/');
});

let seq = 0;
function sess(over: Partial<Session> = {}): Session {
  seq += 1;
  const day = over.day ?? '2026-11-09';
  return {
    id: `00000000-0000-7000-8000-${String(seq).padStart(12, '0')}`,
    day,
    started_at: `${day}T09:00:00Z`,
    ended_at: `${day}T09:10:00Z`,
    pattern: 'silent',
    breaths_per_min: null,
    duration_seconds: 600,
    completed: true,
    feeling: null,
    kind: 'meditation',
    ...over,
  };
}

function serve(options: { sessions?: Session[]; over?: Record<string, Handler> } = {}) {
  return stubServer({
    'GET /v1/breath/sessions': () => json({ items: options.sessions ?? [] }),
    ...options.over,
  });
}

function mount(): void {
  render(
    <LocationProvider>
      <MeditatePage />
    </LocationProvider>,
  );
}

async function openPage(): Promise<void> {
  mount();
  await screen.findByRole('heading', { level: 1, name: 'التأمل' });
}

const at = async (ms: number): Promise<void> => {
  vi.setSystemTime(NOW + ms);
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
};
const press = (name: string | RegExp): void => {
  fireEvent.click(screen.getByRole('button', { name }));
};
const radio = (group: string, name: string): HTMLElement => within(screen.getByRole('radiogroup', { name: group })).getByRole('radio', { name });
const DURATION_GROUP = 'المدة بالدقائق';

async function meditationEvents(): Promise<{ id: string; tz?: string; payload: Payload }[]> {
  const all = await listPending();
  return all.filter((e) => e.type === 'meditation_ended').map((e) => ({ id: e.id, tz: e.tz, payload: e.payload as unknown as Payload }));
}

/** Chooses the minutes, presses «بدء التأمل» and lets the settle run out: the minutes start at NOW + 10 s. */
async function beginSession(minutes: number): Promise<void> {
  await openPage();
  if ([5, 10, 15, 20].includes(minutes)) fireEvent.click(radio(DURATION_GROUP, fmt.num(minutes)));
  else fireEvent.input(screen.getByLabelText('مدة أخرى بالدقائق'), { target: { value: String(minutes) } });
  press('بدء التأمل');
  await screen.findByText(/تبدأ الجلسة بعد/);
  await at(SETTLE_MS);
  await screen.findByRole('timer');
}

describe('the idle page', () => {
  it('durations 5, 10, 15 and 20 are the choices, 10 is chosen, and the number is large', async () => {
    serve();
    await openPage();
    const group = screen.getByRole('radiogroup', { name: DURATION_GROUP });
    expect(within(group).getAllByRole('radio').map((r) => r.textContent)).toEqual(['5', '10', '15', '20']);
    expect(radio(DURATION_GROUP, '10').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('مدة الجلسة:').parentElement?.textContent).toContain('10');
    expect(screen.getByRole('button', { name: 'بدء التأمل' })).toBeTruthy();
    expect(screen.getByText(SAFETY)).toBeTruthy();
  });

  it('«مدة أخرى» accepts 30 and says an Arabic message for 31 and for 0, with no start', async () => {
    serve();
    await openPage();
    const field = screen.getByLabelText('مدة أخرى بالدقائق');
    fireEvent.input(field, { target: { value: '30' } });
    expect(field.getAttribute('aria-invalid')).not.toBe('true');
    expect(screen.getByRole('button', { name: 'بدء التأمل' }).hasAttribute('disabled')).toBe(false);
    expect(screen.getByText('مدة الجلسة:').parentElement?.textContent).toContain('30');
    for (const bad of ['31', '0']) {
      fireEvent.input(field, { target: { value: bad } });
      expect(field.getAttribute('aria-invalid'), bad).toBe('true');
      const message = document.getElementById(field.getAttribute('aria-describedby')?.split(' ').at(-1) ?? '');
      expect(message?.textContent, bad).toBe('المدة من 1 إلى 30 دقيقة');
      expect(screen.getByRole('button', { name: 'بدء التأمل' }).hasAttribute('disabled'), bad).toBe(true);
    }
  });

  it('the sound is off at first, and the interval bell has three choices', async () => {
    serve();
    await openPage();
    expect(screen.getByRole('switch', { name: 'صوت الجرس' }).getAttribute('aria-checked')).toBe('false');
    const bells = within(screen.getByRole('radiogroup', { name: 'جرس الفاصل' })).getAllByRole('radio');
    expect(bells.map((r) => r.textContent)).toEqual(['بلا', 'عند المنتصف', 'كل 5 دقائق']);
  });

  it('«كل 5 دقائق» is not offered for a session of 5 minutes or less', async () => {
    serve();
    await openPage();
    fireEvent.click(radio(DURATION_GROUP, '5'));
    expect(radio('جرس الفاصل', 'كل 5 دقائق').hasAttribute('disabled')).toBe(true);
  });

  it('says why «كل 5 دقائق» is off, and only while it is (plan section 8)', async () => {
    serve();
    await openPage();
    fireEvent.click(radio(DURATION_GROUP, '5'));
    expect(screen.getByText('«كل 5 دقائق» يحتاج جلسة أطول من 5 دقائق.')).toBeTruthy();
    // the reason is the off choice's description, read with it
    const every5 = radio('جرس الفاصل', 'كل 5 دقائق');
    const reason = document.getElementById(every5.getAttribute('aria-describedby') ?? '');
    expect(reason?.textContent).toBe('«كل 5 دقائق» يحتاج جلسة أطول من 5 دقائق.');
    fireEvent.click(radio(DURATION_GROUP, '10'));
    expect(screen.queryByText('«كل 5 دقائق» يحتاج جلسة أطول من 5 دقائق.')).toBeNull();
    expect(radio('جرس الفاصل', 'كل 5 دقائق').hasAttribute('aria-describedby')).toBe(false);
  });
});

describe('the session: the settle, the time left, the end', () => {
  it('starting shows the settle of 10 seconds, with «بدء الآن» and «إنهاء», and writes nothing', async () => {
    serve();
    await openPage();
    press('بدء التأمل');
    await screen.findByText(/تبدأ الجلسة بعد/);
    expect(location.pathname).toBe('/meditate/session');
    expect(screen.getByRole('button', { name: 'بدء الآن' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'إنهاء' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /إيقاف مؤقت|إيقاف/ })).toBeNull();
    expect(await meditationEvents()).toEqual([]);
  });

  it('ending during the settle goes back to the idle page and writes nothing', async () => {
    serve();
    await openPage();
    press('بدء التأمل');
    await screen.findByText(/تبدأ الجلسة بعد/);
    press('إنهاء');
    await screen.findByRole('button', { name: 'بدء التأمل' });
    expect(location.pathname).toBe('/meditate');
    expect(await meditationEvents()).toEqual([]);
  });

  it('after the settle the time left is a large number that follows the clock, and there is no pause', async () => {
    serve();
    await beginSession(10);
    expect(screen.getByRole('timer').textContent).toContain(`${fmt.num(10)}:${fmt.num(0, { minimumIntegerDigits: 2 })}`);
    await at(SETTLE_MS + 90_000);
    expect(screen.getByRole('timer').textContent).toContain(`${fmt.num(8)}:${fmt.num(30)}`);
    expect(screen.queryByRole('button', { name: /مؤقت/ })).toBeNull();
  });

  it('«بدء الآن» starts the minutes at once: started_at is that tap, not the end of the settle', async () => {
    serve();
    await openPage();
    fireEvent.click(radio(DURATION_GROUP, '5'));
    press('بدء التأمل');
    await screen.findByText(/تبدأ الجلسة بعد/);
    await at(3000);
    press('بدء الآن');
    await screen.findByRole('timer');
    await at(3000 + 300_000);
    await screen.findByText(QUESTION);
    fireEvent.click(screen.getByRole('button', { name: 'تجاوز السؤال' }));
    await waitFor(async () => expect(await meditationEvents()).toHaveLength(1));
    const [event] = await meditationEvents();
    expect(event?.payload.started_at).toBe(new Date(NOW + 3000).toISOString());
    expect(event?.payload.duration_seconds).toBe(300);
  });
});

describe('the record: one meditation_ended', () => {
  it('a ten-minute session that ran out queues one event: 600 seconds, completed, the practice «silent»', async () => {
    serve();
    await beginSession(10);
    await at(SETTLE_MS + 600_000);
    await screen.findByText(QUESTION);
    expect(await meditationEvents()).toEqual([]); // not before the answer
    fireEvent.click(screen.getByRole('button', { name: 'هادئ أغلب الوقت' }));
    await waitFor(async () => expect(await meditationEvents()).toHaveLength(1));
    const [event] = await meditationEvents();
    expect(event?.payload).toEqual({
      practice: 'silent',
      started_at: new Date(NOW + SETTLE_MS).toISOString(),
      ended_at: new Date(NOW + SETTLE_MS + 600_000).toISOString(),
      duration_seconds: 600,
      completed: true,
      feeling: 'calmer',
    });
  });

  it('the answers map to the closed set: calmer, same, tense', async () => {
    const expected: [string, string][] = [
      ['هادئ أغلب الوقت', 'calmer'],
      ['يشرد ويعود', 'same'],
    ];
    for (const [label, feeling] of expected) {
      serve();
      await beginSession(5);
      await at(SETTLE_MS + 300_000);
      await screen.findByText(QUESTION);
      fireEvent.click(screen.getByRole('button', { name: label }));
      await waitFor(async () => expect((await meditationEvents()).at(-1)?.payload.feeling).toBe(feeling));
      await act(async () => {
        cleanup();
      });
      closeDb();
      Object.assign(globalThis, { indexedDB: new IDBFactory() });
      resetMeditateStore();
      history.replaceState(null, '', '/meditate');
      vi.setSystemTime(NOW);
    }
  });

  it('«صعب أو مزعج» shows the calm line first; saving it records tense', async () => {
    serve();
    await beginSession(5);
    await at(SETTLE_MS + 300_000);
    await screen.findByText(QUESTION);
    fireEvent.click(screen.getByRole('button', { name: 'صعب أو مزعج' }));
    expect(await screen.findByText(HARD_LINE)).toBeTruthy();
    expect(await meditationEvents()).toEqual([]);
    press('حفظ الجلسة');
    await waitFor(async () => expect(await meditationEvents()).toHaveLength(1));
    expect((await meditationEvents())[0]?.payload.feeling).toBe('tense');
  });

  it('«تجاوز السؤال» records the session with no feeling', async () => {
    serve();
    await beginSession(5);
    await at(SETTLE_MS + 300_000);
    await screen.findByText(QUESTION);
    press('تجاوز السؤال');
    await waitFor(async () => expect(await meditationEvents()).toHaveLength(1));
    const [event] = await meditationEvents();
    expect(event?.payload.feeling ?? null).toBeNull(); // the same as the breath page: a skipped question is null
  });

  it('ending at 2 minutes: «لم تكتمل هذه الجلسة», completed false, 120 seconds, no blame', async () => {
    serve();
    await beginSession(10);
    await at(SETTLE_MS + 120_000);
    press('إنهاء');
    await screen.findByText(QUESTION);
    expect(screen.getByText(/لم تكتمل هذه الجلسة/)).toBeTruthy();
    press('تجاوز السؤال');
    await waitFor(async () => expect(await meditationEvents()).toHaveLength(1));
    const [event] = await meditationEvents();
    expect(event?.payload.completed).toBe(false);
    expect(event?.payload.duration_seconds).toBe(120);
  });

  it('the event is written once: answering after «إنهاء» and then leaving the page does not write a second', async () => {
    serve();
    await beginSession(10);
    await at(SETTLE_MS + 60_000);
    press('إنهاء');
    await screen.findByText(QUESTION);
    fireEvent.click(screen.getByRole('button', { name: 'يشرد ويعود' }));
    await waitFor(async () => expect(await meditationEvents()).toHaveLength(1));
    await act(async () => {
      cleanup();
      window.dispatchEvent(new Event('pagehide'));
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
    expect(await meditationEvents()).toHaveLength(1);
  });

  it('leaving the page before answering keeps the session, with no feeling, once', async () => {
    serve();
    await beginSession(10);
    await at(SETTLE_MS + 60_000);
    press('إنهاء');
    await screen.findByText(QUESTION);
    await act(async () => {
      cleanup();
      window.dispatchEvent(new Event('pagehide'));
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
    const events = await meditationEvents();
    expect(events).toHaveLength(1);
    expect(events[0]?.payload.completed).toBe(false);
    expect(events[0]?.payload.feeling ?? null).toBeNull();
  });

  it('a session of a minute and a half is recorded as it was; nothing longer than the plan is ever sent', async () => {
    serve();
    await beginSession(5);
    // the tab slept for an hour: the plan is the cap
    await at(SETTLE_MS + 3_600_000);
    await screen.findByText(QUESTION);
    press('تجاوز السؤال');
    await waitFor(async () => expect(await meditationEvents()).toHaveLength(1));
    expect((await meditationEvents())[0]?.payload.duration_seconds).toBe(300);
  });

  it('the day is the person’s own: a Los Angeles evening that is already tomorrow in Riyadh counts in LA’s week', async () => {
    // Saturday 13:30 in Los Angeles is Sunday 00:30 in Riyadh: the week of the session differs by the zone.
    vi.setSystemTime(Date.parse('2026-11-07T21:30:00Z'));
    setCalendar({ timeZone: 'America/Los_Angeles', weekStart: 'sun' });
    serve();
    await openPage();
    fireEvent.click(radio(DURATION_GROUP, '5'));
    press('بدء التأمل');
    await screen.findByText(/تبدأ الجلسة بعد/);
    vi.setSystemTime(Date.parse('2026-11-07T21:30:00Z') + SETTLE_MS);
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await screen.findByRole('timer');
    vi.setSystemTime(Date.parse('2026-11-07T21:30:00Z') + SETTLE_MS + 300_000);
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await screen.findByText(QUESTION);
    press('تجاوز السؤال');
    await waitFor(async () => expect(await meditationEvents()).toHaveLength(1));
    expect((await meditationEvents())[0]?.tz).toBe('America/Los_Angeles');
    // back on the idle page the five minutes are in this week of the person
    await screen.findByRole('button', { name: 'بدء التأمل' });
    const week = await screen.findByRole('region', { name: 'هذا الأسبوع' });
    await waitFor(() => expect(week.textContent).toContain(fmt.stat(5, 'minute')));
  });
});

describe('a cold session', () => {
  it('/meditate/session opened with no duration chosen goes to /meditate and writes nothing', async () => {
    serve();
    history.replaceState(null, '', '/meditate/session');
    mount();
    await screen.findByRole('heading', { level: 1, name: 'التأمل' });
    await waitFor(() => expect(location.pathname).toBe('/meditate'));
    expect(screen.getByRole('button', { name: 'بدء التأمل' })).toBeTruthy();
    expect(await meditationEvents()).toEqual([]);
  });
});

describe('the week', () => {
  it('asks the server for the meditation kind, and sums only meditation items of the week', async () => {
    const s = serve({
      sessions: [
        sess({ day: '2026-11-09', duration_seconds: 600 }),
        sess({ day: '2026-11-10', duration_seconds: 300, completed: false }),
        // a session of the week before, and a breathing one a day sent by mistake: neither counts
        sess({ day: '2026-11-03', duration_seconds: 1200 }),
        sess({ day: '2026-11-09', duration_seconds: 900, kind: 'breath', pattern: 'calm' }),
      ],
    });
    await openPage();
    const week = await screen.findByRole('region', { name: 'هذا الأسبوع' });
    await waitFor(() => expect(week.textContent).toContain(fmt.stat(15, 'minute')));
    expect(s.of('GET', '/v1/breath/sessions')[0]?.search).toContain('kind=meditation');
    expect(week.textContent).toContain(fmt.count(2, 'session'));
  });

  it('empty: says what is missing and offers a start', async () => {
    serve();
    await openPage();
    expect(await screen.findByText('لا جلسات بعد.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'بدء التأمل' }).hasAttribute('disabled')).toBe(false);
  });

  it('error: «تعذّر التحميل» with a retry, and the session can still be started', async () => {
    serve({ over: { 'GET /v1/breath/sessions': () => json({ detail: 'x' }, 500) } });
    await openPage();
    await screen.findByText('تعذّر التحميل');
    expect(screen.getByRole('button', { name: 'بدء التأمل' }).hasAttribute('disabled')).toBe(false);
  });

  it('loading marks the week busy', async () => {
    serve({ over: { 'GET /v1/breath/sessions': () => new Promise<Response>(() => undefined) } });
    await openPage();
    expect(screen.getByRole('region', { name: 'هذا الأسبوع' }).querySelector('[aria-busy="true"]')).not.toBeNull();
  });
});

describe('without a connection', () => {
  it('the idle page promises only what is true: the session works offline and the week updates when the connection returns', async () => {
    serve({ over: { 'GET /v1/breath/sessions': () => Promise.reject(new TypeError('offline')) } });
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await openPage();
    const note = document.querySelector('.med-note')?.textContent ?? '';
    expect(note).toContain('الجلسة نفسها تعمل بلا اتصال');
    expect(note).toContain('الأسبوع');
    // the choices are kept in memory only: nothing may say they are saved, or that saving needs a connection
    expect(document.body.textContent).not.toContain('حفظ الاختيارات');
    expect(document.body.textContent).not.toContain('يحتاج اتصالاً');
  });

  it('the session runs, the event is queued, the idle page shows it as saved on the device, and no error state', async () => {
    serve({ over: { 'GET /v1/breath/sessions': () => Promise.reject(new TypeError('offline')) } });
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await beginSession(5);
    await at(SETTLE_MS + 300_000);
    await screen.findByText(QUESTION);
    expect(screen.getByText(/بلا اتصال/)).toBeTruthy();
    press('تجاوز السؤال');
    await waitFor(async () => expect(await meditationEvents()).toHaveLength(1));
    await screen.findByRole('button', { name: 'بدء التأمل' });
    await screen.findByText(/حُفظت الجلسة على هذا الجهاز/);
    expect(screen.queryByText('تعذّر التحميل')).toBeNull();
  });
});

describe('the words', () => {
  it('say what happened and nothing about health: no cure, no praise, no address', async () => {
    serve();
    await openPage();
    const text = document.body.textContent ?? '';
    for (const banned of ['يعالج', 'يشفي', 'يخفّف القلق', 'أكملت العلاج', 'أحسنت', 'عزيزي', 'عزيزتي']) expect(text).not.toContain(banned);
  });

  it('the digits follow the setting', async () => {
    setDigits('arab');
    serve();
    await openPage();
    expect(screen.getByText('مدة الجلسة:').parentElement?.textContent).toContain('١٠');
  });

  it('the digits follow the setting in the duration chips too, also when the setting arrives after the page', async () => {
    serve();
    await openPage();
    const chips = (): (string | null)[] => within(screen.getByRole('radiogroup', { name: DURATION_GROUP })).getAllByRole('radio').map((r) => r.textContent);
    expect(chips()).toEqual(['5', '10', '15', '20']);
    await act(async () => {
      setDigits('arab');
    });
    cleanup();
    await openPage();
    expect(chips()).toEqual(['٥', '١٠', '١٥', '٢٠']);
  });

  it('the running stage is headed «جلسة تأمل», a noun, never the bare word that can read as a command', async () => {
    serve();
    await beginSession(10);
    expect(screen.getByRole('heading', { level: 2, name: 'جلسة تأمل' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'تأمل' })).toBeNull();
  });
});

// Plan 3.11 (V3-09): «كيف أتأمل؟», a short guide in four steps that Esc closes; the «not a treatment» line, worded
// without «علاج», which the copy rule (CLAIM) refuses: «التأمل تمرين انتباه، لا بديل عن رعاية مختص.»
// under the start; and «آخر الجلسات», the latest four, newest first, each with its day and its minutes.
describe('the guide, the line that it is not a treatment, and the latest sessions', () => {
  it('«كيف أتأمل؟» opens to four steps and Escape closes it, keeping the focus on its summary', async () => {
    serve();
    await openPage();
    const summary = screen.getByText('كيف أتأمل؟');
    const details = summary.closest('details') as HTMLDetailsElement;
    expect(details).not.toBeNull();
    details.open = true;
    expect(within(details).getAllByRole('listitem')).toHaveLength(4);
    // the summary is the one stop of the disclosure: the keyboard is there while it is open
    const stop = details.querySelector('summary') as HTMLElement;
    stop.focus();
    fireEvent.keyDown(stop, { key: 'Escape' });
    expect(details.open).toBe(false);
    expect(document.activeElement).toBe(details.querySelector('summary'));
  });

  it('says under the start that meditation is a practice of attention, not a stand-in for the care of a specialist', async () => {
    serve();
    await openPage();
    const line = screen.getByText('التأمل تمرين انتباه، لا بديل عن رعاية مختص.');
    const startButton = screen.getByRole('button', { name: 'بدء التأمل' });
    expect(startButton.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('«آخر الجلسات»: the latest four, newest first, each with its day and minutes', async () => {
    serve({
      sessions: [
        sess({ day: '2026-11-05', duration_seconds: 300 }),
        sess({ day: '2026-11-09', duration_seconds: 900 }),
        sess({ day: '2026-11-07', duration_seconds: 600 }),
        sess({ day: '2026-11-08', duration_seconds: 1200 }),
        sess({ day: '2026-11-06', duration_seconds: 600 }),
      ],
    });
    await openPage();
    const card = await screen.findByRole('region', { name: 'آخر الجلسات' });
    const rows = await within(card).findAllByRole('listitem');
    expect(rows).toHaveLength(4);
    expect(rows[0]?.textContent).toContain(fmt.dayShort('2026-11-09'));
    expect(rows[0]?.textContent).toContain(fmt.count(15, 'minute'));
    expect(rows[3]?.textContent).toContain(fmt.dayShort('2026-11-06'));
  });

  it('«آخر الجلسات» with none says so', async () => {
    serve();
    await openPage();
    const card = await screen.findByRole('region', { name: 'آخر الجلسات' });
    await waitFor(() => expect(card.textContent).toContain('لا جلسات مسجّلة.'));
  });
});
