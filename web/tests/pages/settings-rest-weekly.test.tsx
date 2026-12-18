// @vitest-environment happy-dom
// V2-P9 settings: «يوم الراحة» (Friday unless changed, in force from today, saved to the server),
// «المراجعة الأسبوعية» (on or off, with its day and time), and the celebrations switch in «العرض» (this
// device only). The server is stubbed; the device store is real IndexedDB.
import 'fake-indexeddb/auto';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import type { components } from '../../src/api/schema';
import { kvSet } from '../../src/data/cache';
import SettingsPage from '../../src/pages/settings/index';
import { saveRest } from '../../src/pages/settings/RestDaySection';
import { WEEKDAYS } from '../../src/habits/days';
import { celebrationsEnabled } from '../../src/settings/celebrations';
import { closeDb } from '../../src/sync/outbox';
import { loadScope, scopeTicket, setCurrentUser } from '../../src/sync/scope';
import { type IndicatorServer, SETTINGS, withIndicators } from '../helpers/indicator-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

type RestOut = components['schemas']['RestOut'];

let fetchMock: ReturnType<typeof vi.fn>;
let server: IndicatorServer;
let rest: RestOut;
let restPuts: { id: string; weekday: number | null }[];
/** What a PUT answers when a test sets it (the server's own rule for the date), else a change of today. */
let putAnswer: RestOut | undefined;

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(async () => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  rest = { weekday: 5, changes: [] };
  restPuts = [];
  putAnswer = undefined;
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const request = input as Request;
    const path = new URL(request.url).pathname;
    if (path !== '/v1/rest-days') return json({ detail: 'not found' }, 404);
    if (request.method === 'PUT') {
      const body = JSON.parse(await request.clone().text()) as { id: string; weekday: number | null };
      restPuts.push(body);
      rest = putAnswer ?? { weekday: body.weekday, changes: [...rest.changes, { weekday: body.weekday, effective_from: '2026-11-10' }] };
    }
    return json(rest);
  });
  vi.stubGlobal('fetch', fetchMock);
  await kvSet('device_id', 'dev-1');
  await kvSet('device_name', 'متصفح الحاسوب');
});

afterEach(() => {
  cleanup();
  clearAccessToken();
  closeDb();
  localStorage.clear();
  loadScope();
  vi.unstubAllGlobals();
});

async function open(settings: Partial<typeof SETTINGS> = {}): Promise<void> {
  server = withIndicators(fetchMock, { settings });
  render(<SettingsPage />);
  await screen.findByRole('region', { name: 'رسالتي ورؤيتي' });
}

const patches = (): unknown[] => server.called('PATCH', '/v1/settings').map((c) => c.body);

// V3-09: the rest day is a strip of the seven days and «بلا يوم راحة» (a radio group), shown at once, not a list.
const restStrip = (card: HTMLElement): HTMLElement => within(card).getByRole('radiogroup', { name: 'يوم الراحة الأسبوعي' });
const REST_NAMES = [...WEEKDAYS, 'بلا يوم راحة'];
/** The value the strip holds: the weekday as text ('0'..'6'), or 'none'. */
function restValue(card: HTMLElement): string {
  const on = within(restStrip(card)).getAllByRole('radio').find((r) => r.getAttribute('aria-checked') === 'true');
  const i = REST_NAMES.indexOf(on?.textContent?.trim() ?? '');
  return i === 7 ? 'none' : String(i);
}
function restPick(card: HTMLElement, value: string): void {
  fireEvent.click(within(restStrip(card)).getByRole('radio', { name: value === 'none' ? 'بلا يوم راحة' : WEEKDAYS[Number(value)] }));
}

describe('settings: يوم الراحة', () => {
  it('is Friday unless changed, and says a change is in force from today', async () => {
    await open();
    const card = await screen.findByRole('region', { name: 'يوم الراحة' });
    await within(card).findByRole('radiogroup', { name: 'يوم الراحة الأسبوعي' });
    expect(restValue(card)).toBe('5');
    expect(within(restStrip(card)).getByRole('radio', { name: 'الجمعة' }).getAttribute('aria-checked')).toBe('true');
    expect(within(restStrip(card)).getAllByRole('radio')).toHaveLength(8);
    expect(card.textContent).toContain('التغيير يسري من اليوم، ولا يتبدّل حكم يوم مضى');
    expect((within(card).getByRole('button', { name: 'حفظ يوم الراحة' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('a change is saved to the server with its own id and no date (the server sets it), then shown', async () => {
    await open();
    const card = await screen.findByRole('region', { name: 'يوم الراحة' });
    await within(card).findByRole('radiogroup', { name: 'يوم الراحة الأسبوعي' });
    restPick(card, '6');
    const btn = within(card).getByRole('button', { name: 'حفظ يوم الراحة' }) as HTMLButtonElement;
    fireEvent.click(btn);
    await within(card).findByText('تم الحفظ');
    expect(restPuts).toHaveLength(1);
    expect(restPuts[0]?.weekday).toBe(6);
    expect(restPuts[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(Object.keys(restPuts[0] ?? {}).sort()).toEqual(['id', 'weekday']);
    expect(card.textContent).toContain('آخر تغيير يسري من الثلاثاء، 10 نوفمبر 2026');
  });

  it('«بلا يوم راحة» sends no weekday', async () => {
    await open();
    const card = await screen.findByRole('region', { name: 'يوم الراحة' });
    await within(card).findByRole('radiogroup', { name: 'يوم الراحة الأسبوعي' });
    restPick(card, 'none');
    fireEvent.click(within(card).getByRole('button', { name: 'حفظ يوم الراحة' }));
    await waitFor(() => expect(restPuts).toEqual([expect.objectContaining({ weekday: null })]));
  });

  it("forgets one person's saved and unsaved choice when the person in this tab changes", async () => {
    await open();
    const card = await screen.findByRole('region', { name: 'يوم الراحة' });
    await within(card).findByRole('radiogroup', { name: 'يوم الراحة الأسبوعي' });
    restPick(card, '6');
    fireEvent.click(within(card).getByRole('button', { name: 'حفظ يوم الراحة' }));
    await within(card).findByText('تم الحفظ');
    restPick(card, '0');
    // another person signs in here: their rest day is the server's (Wednesday), untouched by the last one's
    rest = { weekday: 3, changes: [{ weekday: 3, effective_from: '2026-10-01' }] };
    setAccessToken(tokenFor(USER_B));
    setCurrentUser(USER_B);
    // the section may draw new nodes for the new person: read the card and its list afresh each time
    const fresh = (): HTMLElement => screen.getByRole('region', { name: 'يوم الراحة' });
    await waitFor(
      () => expect(restValue(fresh())).toBe('3'),
      { timeout: 4000 },
    );
    expect(fresh().textContent).toContain('آخر تغيير يسري من الخميس، 1 أكتوبر 2026');
  });

  it("the last person's «تم الحفظ» goes when the person in this tab changes", async () => {
    await open();
    const card = await screen.findByRole('region', { name: 'يوم الراحة' });
    await within(card).findByRole('radiogroup', { name: 'يوم الراحة الأسبوعي' });
    restPick(card, '6');
    fireEvent.click(within(card).getByRole('button', { name: 'حفظ يوم الراحة' }));
    await within(card).findByText('تم الحفظ');
    rest = { weekday: 3, changes: [] };
    setAccessToken(tokenFor(USER_B));
    setCurrentUser(USER_B);
    const fresh = (): HTMLElement => screen.getByRole('region', { name: 'يوم الراحة' });
    await waitFor(
      () => expect(restValue(fresh())).toBe('3'),
      { timeout: 4000 },
    );
    expect(fresh().textContent).not.toContain('تم الحفظ');
  });

  it('a change that waits shows the day chosen and when it takes effect, and the day in force can cancel it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-10T09:00:00Z'));
    try {
      rest = {
        weekday: 5,
        changes: [
          { weekday: 5, effective_from: '2026-11-08' },
          { weekday: 6, effective_from: '2026-11-15' },
        ],
      };
      await open();
      const card = await screen.findByRole('region', { name: 'يوم الراحة' });
      await within(card).findByRole('radiogroup', { name: 'يوم الراحة الأسبوعي' });
      expect(restValue(card)).toBe('6');
      expect(card.textContent).toContain('يوم الراحة الآن الجمعة، ويسري يوم السبت من الأحد، 15 نوفمبر 2026');
      expect(card.textContent).toContain('لا يكسر سلسلة عادة كل يوم');
      expect(card.textContent).toContain('وتغيير قبل مرور أسبوع على سابقه يسري بعد أسبوع منه');
      const btn = within(card).getByRole('button', { name: 'حفظ يوم الراحة' }) as HTMLButtonElement;
      expect(btn.disabled).toBe(true);
      // the day in force cancels the change that waits
      restPick(card, '5');
      expect(btn.disabled).toBe(false);
      // the server replaces the waiting change with Friday on its own day: it changes nothing, so no note
      putAnswer = {
        weekday: 5,
        changes: [
          { weekday: 5, effective_from: '2026-11-08' },
          { weekday: 5, effective_from: '2026-11-15' },
        ],
      };
      fireEvent.click(btn);
      await waitFor(() => expect(restPuts).toEqual([expect.objectContaining({ weekday: 5 })]));
      await within(card).findByText('تم الحفظ');
      expect(restValue(card)).toBe('5');
      expect(card.textContent).not.toContain('يسري يوم');
      expect(card.textContent).not.toContain('آخر تغيير يسري من');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a failed read says so and offers «إعادة المحاولة»', async () => {
    fetchMock.mockImplementation(async () => json({ detail: 'خطأ' }, 500));
    await open();
    const card = await screen.findByRole('region', { name: 'يوم الراحة' });
    expect((await within(card).findByRole('alert')).textContent).toContain('تعذّرت قراءة يوم الراحة');
    expect(within(card).getByRole('button', { name: 'إعادة المحاولة' })).toBeTruthy();
  });
});

describe('settings: المراجعة الأسبوعية', () => {
  it('is on by default, with the day and time of its reminder in this section only', async () => {
    await open();
    const card = screen.getByRole('region', { name: 'المراجعة الأسبوعية' });
    expect(within(card).getByRole('switch', { name: 'المراجعة الأسبوعية' }).getAttribute('aria-checked')).toBe('true');
    expect(within(card).getByLabelText('وقت تذكير المراجعة')).toBeTruthy();
    const day = screen.getByRole('region', { name: 'تذكيرات اليوم والمتأخرات' });
    expect(within(day).queryByLabelText('وقت تذكير المراجعة')).toBeNull();
    expect(within(day).getByLabelText('وقت تذكير المساء')).toBeTruthy();
  });

  it('its days are a strip in view, not folded under a summary (V3-09)', async () => {
    await open();
    const card = screen.getByRole('region', { name: 'المراجعة الأسبوعية' });
    const days = within(card).getByRole('group', { name: 'أيام تذكير المراجعة' });
    expect(days.closest('details')).toBeNull();
    expect(within(days).getAllByRole('button').filter((b) => b.hasAttribute('aria-pressed'))).toHaveLength(7);
  });

  it('switching it off patches weekly_review_enabled and hides its reminder row', async () => {
    await open();
    const card = screen.getByRole('region', { name: 'المراجعة الأسبوعية' });
    fireEvent.click(within(card).getByRole('switch', { name: 'المراجعة الأسبوعية' }));
    await waitFor(() => expect(patches()).toEqual([{ weekly_review_enabled: false }]));
    await waitFor(() => expect(within(card).queryByLabelText('وقت تذكير المراجعة')).toBeNull());
  });

  it('its time is saved in day_reminders.weekly, with the two others as they are', async () => {
    await open();
    const card = screen.getByRole('region', { name: 'المراجعة الأسبوعية' });
    fireEvent.input(within(card).getByLabelText('وقت تذكير المراجعة'), { target: { value: '19:30' } });
    fireEvent.click(within(card).getByRole('button', { name: 'حفظ تذكير المراجعة' }));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0]).toEqual({
      day_reminders: { morning: null, evening: null, weekly: { time: '19:30', days_mask: 64 } },
    });
  });
});

describe('settings: الاحتفال بالمعالم (العرض)', () => {
  it('is on by default and switching it off is kept on this device, without the server', async () => {
    await open();
    const card = screen.getByRole('region', { name: 'العرض' });
    const toggle = await within(card).findByRole('switch', { name: 'الاحتفال بالمعالم' });
    await waitFor(() => expect((toggle as HTMLButtonElement).disabled).toBe(false));
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('false'));
    expect(await celebrationsEnabled()).toBe(false);
    expect(patches()).toEqual([]);
  });
});

describe('saveRest: the change is the person\'s who asked (SEC-5)', () => {
  it('sends nothing once the person in this tab has changed since the ticket', async () => {
    const ticket = scopeTicket();
    setAccessToken(tokenFor(USER_B));
    setCurrentUser(USER_B);
    expect(await saveRest(6, ticket)).toBeUndefined();
    expect(restPuts).toEqual([]);
  });

  it("sends nothing under another person's token (a refresh brought it)", async () => {
    const ticket = scopeTicket();
    setAccessToken(tokenFor(USER_B));
    expect(await saveRest(6, ticket)).toBeUndefined();
    expect(restPuts).toEqual([]);
  });

  it('keeps no answer that comes back after the person changed', async () => {
    const ticket = scopeTicket();
    const base = fetchMock.getMockImplementation() as ((input: RequestInfo | URL) => Promise<Response>) | undefined;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const answer = await base?.(input);
      setAccessToken(tokenFor(USER_B));
      setCurrentUser(USER_B);
      return answer;
    });
    expect(await saveRest(6, ticket)).toBeUndefined();
    expect(restPuts).toHaveLength(1); // the server did take it: only the answer is not kept
  });

  it('a refresh that names another person during the PUT is not replayed under them', async () => {
    const base = fetchMock.getMockImplementation() as ((input: RequestInfo | URL) => Promise<Response>) | undefined;
    let puts = 0;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const request = input as Request;
      const path = new URL(request.url).pathname;
      if (path === '/v1/auth/refresh') return json({ access_token: tokenFor(USER_B) });
      if (path === '/v1/rest-days' && request.method === 'PUT' && ++puts === 1) return json({ detail: 'expired' }, 401);
      return (await base?.(input)) as Response;
    });
    expect(await saveRest(6, scopeTicket())).toBeUndefined();
    expect(puts).toBe(1);
    expect(restPuts).toEqual([]);
  });

  it("answers the server's reply while the ticket holds", async () => {
    const out = await saveRest(6, scopeTicket());
    expect(out?.weekday).toBe(6);
    expect(restPuts).toHaveLength(1);
  });
});
