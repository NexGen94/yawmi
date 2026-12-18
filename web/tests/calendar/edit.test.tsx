// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { describe, expect, it, vi } from 'vitest';

import CalendarPage from '../../src/pages/calendar';
import { CUSTOM_WORDS } from '../../src/pages/calendar/AlertSelect';
import { EDIT_WORDS, NEW_WORDS } from '../../src/pages/calendar/NewSheet';
import { endScope, startScope } from '../../src/sync/scope';
import { item, json, useCalendarHarness } from '../helpers/calendar-fixtures';

// V2-F10: an appointment opens in the sheet from its row (day panel, agenda) or its line in a week cell;
// the sheet sends what changed and offers «حذف الموعد», and the toast after a delete offers «تراجع».
// The question's primary and the sheet's «حفظ» take one press while their request is out. The hours of
// the day are one tab stop. «مخصص…» takes a number and a unit, checked under the field.

const server = useCalendarHarness();

const ID = '0190f0f0-0000-7000-8000-000000000001';
/** A second appointment of the same day (`second: true`). */
const ID_B = '0190f0f0-0000-7000-8000-000000000002';
const STORED = {
  id: ID,
  title: 'طبيب',
  starts_at: '2026-11-10T09:00:00+03:00',
  ends_at: '2026-11-10T10:00:00+03:00',
  all_day: false,
  tz: 'Asia/Riyadh',
  note: 'الملف الأزرق',
  alert_minutes: [30],
  created_at: '2026-11-01T06:00:00Z',
  updated_at: '2026-11-01T06:00:00Z',
};

interface Call {
  method: string;
  path: string;
  body: unknown;
}

/** The calendar server of the harness, plus the appointments API around `STORED` (`gone` answers its
 *  day without it). Every appointments call is kept; `hold` keeps a write's reply until it is released. */
interface ServerOptions {
  gone?: boolean;
  hold?: Promise<void>;
  /** Keeps the reply of a read (`GET /v1/appointments`) until it is released: the `n`th read (from 1). */
  holdRead?(n: number): Promise<void> | undefined;
  /** A second appointment that day, «مراجعة» at 11:00 (`ID_B`). */
  second?: boolean;
  /** The appointment the server holds (`STORED` unless said). */
  stored?: typeof STORED;
  /** The reply to the `n`th POST (from 1), when it is not the saved row: a status, or `'lost'` for no reply. */
  post?(n: number): number | 'lost' | undefined;
}

function withServer(options: ServerOptions = {}): Call[] {
  const calls: Call[] = [];
  server.items = [{ ...item({ kind: 'appointment', day: '2026-11-10', title: 'طبيب', source: ID, status: 'open', start: '09:00' }), end: '10:00' }];
  if (options.second) {
    server.items.push({ ...item({ kind: 'appointment', day: '2026-11-10', title: 'مراجعة', source: ID_B, status: 'open', start: '11:00' }), end: '12:00' });
  }
  const storedB = { ...STORED, id: ID_B, title: 'مراجعة', starts_at: '2026-11-10T11:00:00+03:00', ends_at: '2026-11-10T12:00:00+03:00' };
  const calendar = server.fetchMock as unknown as (input: RequestInfo | URL) => Promise<Response>;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const request = input as Request;
      const url = new URL(request.url);
      if (!url.pathname.startsWith('/v1/appointments')) return calendar(input);
      const text = await request.clone().text();
      const body: unknown = text === '' ? undefined : JSON.parse(text);
      calls.push({ method: request.method, path: url.pathname, body });
      if (request.method !== 'GET') await options.hold;
      else await options.holdRead?.(calls.filter((c) => c.method === 'GET').length);
      const row = options.stored ?? STORED;
      if (request.method === 'GET') return json({ items: options.gone ? [] : options.second ? [row, storedB] : [row], next_cursor: null });
      if (request.method === 'PATCH') return json({ ...row, ...(body as object), updated_at: '2026-11-10T06:00:00Z' });
      if (request.method === 'DELETE') return new Response(null, { status: 204 });
      const answer = options.post?.(calls.filter((c) => c.method === 'POST').length);
      if (answer === 'lost') throw new TypeError('Failed to fetch');
      if (answer !== undefined) return json({ detail: 'x', errors: [{ loc: ['body'], type: 'all_day_bounds' }] }, answer);
      return json({ ...(body as object), tz: 'Asia/Riyadh', created_at: '2026-11-10T06:00:00Z', updated_at: '2026-11-10T06:00:00Z' }, 201);
    }),
  );
  return calls;
}

async function open(search: string): Promise<void> {
  history.replaceState(null, '', `/calendar${search}`);
  render(
    <LocationProvider>
      <CalendarPage />
    </LocationProvider>,
  );
  await screen.findByRole('heading', { level: 1, name: 'التقويم' });
}

/** A move of the address within the page, as the browser's back and forward make it (preact-iso hears popstate). */
function goTo(search: string): void {
  act(() => {
    history.pushState(null, '', `/calendar${search}`);
    dispatchEvent(new PopStateEvent('popstate'));
  });
}

const panel = () => within(document.querySelector('.cal-panel') as HTMLElement);
const sheet = async (): Promise<HTMLElement> => screen.findByRole('dialog', { name: EDIT_WORDS.title });
const value = (box: HTMLElement, label: string): string => (within(box).getByLabelText(label) as HTMLInputElement).value;

async function openFromPanel(): Promise<HTMLElement> {
  await open('?view=week');
  await screen.findByRole('grid');
  fireEvent.click(await panel().findByRole('button', { name: /^طبيب/ }));
  return sheet();
}

describe('calendar_edit', () => {
  it('a press on the row opens the stored appointment in the sheet', async () => {
    const calls = withServer();
    const box = await openFromPanel();
    expect(calls[0]).toMatchObject({ method: 'GET', path: '/v1/appointments' });
    expect(value(box, 'العنوان')).toBe('طبيب');
    expect(value(box, 'اليوم')).toBe('2026-11-10');
    expect(value(box, 'يبدأ')).toBe('09:00');
    expect(value(box, 'ينتهي')).toBe('10:00');
    expect(value(box, 'ملاحظة (اختيارية)')).toBe('الملف الأزرق');
    expect(value(box, 'التنبيه')).toBe('30');
    expect(within(box).queryByRole('radio', { name: 'مهمة' })).toBeNull();
  });

  // V3-05 (GPT review r1 #3): a block of the day board links to its appointment, which opens in the sheet
  it('`?appointment=<id>` opens that appointment in the sheet once its day is read, and only once', async () => {
    const calls = withServer();
    await open(`?view=week&day=2026-11-10&appointment=${ID}`);
    const box = await sheet();
    expect(value(box, 'العنوان')).toBe('طبيب');
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(1);
  });

  // GPT re-review of 22147f13 (major): a slow read of the asked appointment does not open it over what the person
  // moved on to (here «جديد»): the reply counts only while the address still asks for it
  it('a read of `?appointment=` that answers after the person moved on opens nothing', async () => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const calls = withServer({ holdRead: () => held });
    await open(`?view=week&day=2026-11-10&appointment=${ID}`);
    await waitFor(() => expect(calls.filter((c) => c.method === 'GET')).toHaveLength(1));
    goTo('?view=week&day=2026-11-10&new=event');
    await screen.findByRole('dialog', { name: NEW_WORDS.title });
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('dialog', { name: EDIT_WORDS.title })).toBeNull();
    expect(screen.getByRole('dialog', { name: NEW_WORDS.title })).toBeTruthy();
  });

  // Final re-review of 68708173 (major): a read still pending for one asked appointment does not swallow the next
  // one. Asked for B (its read held), then back to A: A is read and opens; B's late reply opens nothing.
  it('a pending read of an asked appointment does not swallow the next one asked', async () => {
    let releaseB = (): void => undefined;
    const heldB = new Promise<void>((resolve) => (releaseB = resolve));
    const calls = withServer({ second: true, holdRead: (n) => (n === 1 ? heldB : undefined) });
    await open(`?view=week&day=2026-11-10&appointment=${ID_B}`);
    await waitFor(() => expect(calls.filter((c) => c.method === 'GET')).toHaveLength(1));
    goTo(`?view=week&day=2026-11-10&appointment=${ID}`);
    expect(value(await sheet(), 'العنوان')).toBe('طبيب');
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(2);
    releaseB();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getAllByRole('dialog', { name: EDIT_WORDS.title })).toHaveLength(1);
    expect(value(await sheet(), 'العنوان')).toBe('طبيب');
  });

  // Re-review of b88ad14c (major): a press on a row and a deep link take their numbers from one counter, so only the
  // latest read opens the sheet. Opened A by its link, closed it, pressed B's row (its read held), back to A's
  // link: A opens; B's late reply does not replace it.
  it('a held read from a row press does not replace the appointment a later deep link opened', async () => {
    let releaseB = (): void => undefined;
    const heldB = new Promise<void>((resolve) => (releaseB = resolve));
    const calls = withServer({ second: true, holdRead: (n) => (n === 2 ? heldB : undefined) });
    await open(`?view=week&day=2026-11-10&appointment=${ID}`);
    fireEvent.click(within(await sheet()).getByRole('button', { name: 'إلغاء' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: EDIT_WORDS.title })).toBeNull());
    goTo('?view=week&day=2026-11-10');
    fireEvent.click(await panel().findByRole('button', { name: /^مراجعة/ }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'GET')).toHaveLength(2));
    goTo(`?view=week&day=2026-11-10&appointment=${ID}`);
    expect(value(await sheet(), 'العنوان')).toBe('طبيب');
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(3);
    releaseB();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getAllByRole('dialog', { name: EDIT_WORDS.title })).toHaveLength(1);
    expect(value(await sheet(), 'العنوان')).toBe('طبيب');
  });

  // GPT re-review of 22147f13 (minor): the once-per-id guard holds while the address asks for it; left and asked
  // again, the appointment opens again
  it('leaving `?appointment=` and coming back to it opens the appointment again', async () => {
    const calls = withServer();
    await open(`?view=week&day=2026-11-10&appointment=${ID}`);
    fireEvent.click(within(await sheet()).getByRole('button', { name: 'إلغاء' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: EDIT_WORDS.title })).toBeNull());
    goTo('?view=week&day=2026-11-10');
    await screen.findByRole('grid');
    goTo(`?view=week&day=2026-11-10&appointment=${ID}`);
    expect(value(await sheet(), 'العنوان')).toBe('طبيب');
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(2);
  });

  it('a new title alone is sent alone, and the toast says it was changed', async () => {
    const calls = withServer();
    const box = await openFromPanel();
    fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'طبيب الأسنان' } });
    fireEvent.click(within(box).getByRole('button', { name: EDIT_WORDS.save }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.filter((c) => c.method === 'PATCH')).toEqual([{ method: 'PATCH', path: `/v1/appointments/${ID}`, body: { title: 'طبيب الأسنان' } }]);
    expect(await screen.findByText(`${EDIT_WORDS.saved}: طبيب الأسنان`)).toBeTruthy();
  });

  it('a new hour sends the span on the person’s clock', async () => {
    const calls = withServer();
    const box = await openFromPanel();
    fireEvent.input(within(box).getByLabelText('يبدأ'), { target: { value: '14:00' } });
    fireEvent.click(within(box).getByRole('button', { name: EDIT_WORDS.save }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ starts_at: '2026-11-10T14:00:00+03:00', ends_at: '2026-11-10T15:00:00+03:00', all_day: false });
  });

  it('nothing changed sends nothing and closes the sheet', async () => {
    const calls = withServer();
    const box = await openFromPanel();
    fireEvent.click(within(box).getByRole('button', { name: EDIT_WORDS.save }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.filter((c) => c.method !== 'GET')).toEqual([]);
  });

  it('«حذف الموعد» in the sheet asks, deletes, and «تراجع» puts the same appointment back under a new id', async () => {
    const calls = withServer();
    const box = await openFromPanel();
    fireEvent.click(within(box).getByRole('button', { name: EDIT_WORDS.delete }));
    const ask = await screen.findByRole('dialog', { name: 'حذف الموعد؟' });
    fireEvent.click(within(ask).getByRole('button', { name: 'حذف الموعد' }));
    expect(await screen.findByText('حُذف الموعد: طبيب')).toBeTruthy();
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: EDIT_WORDS.undo }));
    expect(await screen.findByText(`${EDIT_WORDS.restored}: طبيب`)).toBeTruthy();
    const posted = calls.find((c) => c.method === 'POST')?.body as Record<string, unknown>;
    expect(posted).toMatchObject({ title: 'طبيب', starts_at: STORED.starts_at, ends_at: STORED.ends_at, all_day: false, note: 'الملف الأزرق', alert_minutes: [30] });
    expect(posted.id).not.toBe(ID);
  });

  it('the row’s «حذف» reads the appointment first, so its toast offers «تراجع» too', async () => {
    withServer();
    await open('?view=week');
    await screen.findByRole('grid');
    fireEvent.click(await panel().findByRole('button', { name: 'حذف الموعد: طبيب' }));
    const ask = await screen.findByRole('dialog', { name: 'حذف الموعد؟' });
    fireEvent.click(within(ask).getByRole('button', { name: 'حذف الموعد' }));
    expect(await screen.findByText('حُذف الموعد: طبيب')).toBeTruthy();
    expect(screen.getByRole('button', { name: EDIT_WORDS.undo })).toBeTruthy();
  });

  it('two presses on the question’s «حذف الموعد» send one delete', async () => {
    let release = (): void => undefined;
    const calls = withServer({ hold: new Promise<void>((resolve) => (release = resolve)) });
    await open('?view=week');
    await screen.findByRole('grid');
    fireEvent.click(await panel().findByRole('button', { name: 'حذف الموعد: طبيب' }));
    const ask = await screen.findByRole('dialog', { name: 'حذف الموعد؟' });
    const confirm = within(ask).getByRole('button', { name: 'حذف الموعد' });
    // two presses in one tick, before a render can turn the button off (fireEvent would render between them)
    confirm.click();
    confirm.click();
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(true));
    release();
    expect(await screen.findByText('حُذف الموعد: طبيب')).toBeTruthy();
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
  });

  it('two presses on «حفظ» send one write', async () => {
    let release = (): void => undefined;
    const calls = withServer({ hold: new Promise<void>((resolve) => (release = resolve)) });
    await open('?view=week&new=event');
    const box = await screen.findByRole('dialog', { name: NEW_WORDS.title });
    fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'طبيب' } });
    const save = within(box).getByRole('button', { name: 'حفظ الموعد' });
    save.click();
    save.click();
    release();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('an appointment deleted elsewhere is said, and no sheet opens', async () => {
    withServer({ gone: true });
    await open('?view=week');
    await screen.findByRole('grid');
    fireEvent.click(await panel().findByRole('button', { name: /^طبيب/ }));
    expect(await screen.findByText(EDIT_WORDS.openGone)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the agenda’s row opens it too', async () => {
    withServer();
    await open('?view=agenda');
    fireEvent.click(await screen.findByRole('button', { name: /^طبيب/ }));
    expect(value(await sheet(), 'العنوان')).toBe('طبيب');
  });

  it('a click on its line in the week cell opens it too', async () => {
    withServer();
    await open('?view=week');
    await screen.findByRole('grid');
    const line = await waitFor(() => {
      const found = document.querySelector(`[data-appointment="${ID}"]`);
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    fireEvent.click(line);
    expect(value(await sheet(), 'العنوان')).toBe('طبيب');
  });
});

describe('calendar_hours', () => {
  it('the hours are one tab stop, and the arrows, Home and End move between them', async () => {
    withServer();
    await open('?view=week');
    await screen.findByRole('grid');
    const hours = await panel().findAllByRole('button', { name: /^إضافة في/ });
    expect(hours.filter((b) => b.tabIndex === 0).map((b) => b.textContent)).toEqual(['08:00']);
    const eight = panel().getByRole('button', { name: 'إضافة في 08:00' });
    eight.focus();
    fireEvent.keyDown(eight, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toBe('09:00');
    fireEvent.keyDown(document.activeElement as Element, { key: 'End' });
    expect(document.activeElement?.textContent).toBe('23:00');
    fireEvent.keyDown(document.activeElement as Element, { key: 'Home' });
    expect(document.activeElement?.textContent).toBe('00:00');
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowUp' });
    expect(document.activeElement?.textContent).toBe('00:00');
    expect(hours.filter((b) => b.tabIndex === 0).map((b) => b.textContent)).toEqual(['00:00']);
    expect(panel().getByRole('toolbar', { name: 'الساعات' })).toBeTruthy();
  });
});

describe('calendar_custom_alert', () => {
  it('«مخصص…» takes a number and a unit, and the minutes are sent', async () => {
    const calls = withServer();
    await open('?view=week&new=event');
    const box = await screen.findByRole('dialog', { name: NEW_WORDS.title });
    fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'طبيب' } });
    fireEvent.change(within(box).getByLabelText('التنبيه'), { target: { value: 'custom' } });
    fireEvent.input(within(box).getByLabelText(`${CUSTOM_WORDS.amount} (التنبيه)`), { target: { value: '3' } });
    fireEvent.change(within(box).getByLabelText(`${CUSTOM_WORDS.unit} (التنبيه)`), { target: { value: 'hour' } });
    expect(within(box).getByText('قبل 3 ساعات.')).toBeTruthy();
    fireEvent.click(within(box).getByRole('button', { name: 'حفظ الموعد' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    expect((calls.find((c) => c.method === 'POST')?.body as { alert_minutes: number[] }).alert_minutes).toEqual([180]);
  });

  it('past four weeks is said under the field, and nothing is sent', async () => {
    const calls = withServer();
    await open('?view=week&new=event');
    const box = await screen.findByRole('dialog', { name: NEW_WORDS.title });
    fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'طبيب' } });
    fireEvent.change(within(box).getByLabelText('التنبيه'), { target: { value: 'custom' } });
    fireEvent.change(within(box).getByLabelText(`${CUSTOM_WORDS.unit} (التنبيه)`), { target: { value: 'day' } });
    fireEvent.input(within(box).getByLabelText(`${CUSTOM_WORDS.amount} (التنبيه)`), { target: { value: '29' } });
    expect(within(box).getByText(CUSTOM_WORDS.invalid)).toBeTruthy();
    fireEvent.click(within(box).getByRole('button', { name: 'حفظ الموعد' }));
    expect(await within(box).findByText(NEW_WORDS.badAlert)).toBeTruthy();
    expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
  });

  it('a switch to a task drops a custom duration (a task has no «مخصص…»)', async () => {
    withServer();
    await open('?view=week&new=event');
    const box = await screen.findByRole('dialog', { name: NEW_WORDS.title });
    fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'اتصال' } });
    fireEvent.change(within(box).getByLabelText('التنبيه'), { target: { value: 'custom' } });
    fireEvent.input(within(box).getByLabelText(`${CUSTOM_WORDS.amount} (التنبيه)`), { target: { value: '99999' } });
    fireEvent.click(within(box).getByRole('radio', { name: 'مهمة' }));
    expect(within(box).queryByLabelText(`${CUSTOM_WORDS.amount} (التنبيه)`)).toBeNull();
    expect(value(box, 'التنبيه')).toBe('');
    fireEvent.click(within(box).getByRole('radio', { name: 'موعد' }));
    expect(within(box).queryByLabelText(`${CUSTOM_WORDS.amount} (التنبيه)`)).toBeNull();
  });
});

describe('calendar_undo', () => {
  /** Deletes the appointment from its row, and returns the toast's «تراجع». */
  async function deleteFromRow(): Promise<HTMLElement> {
    await open('?view=week');
    await screen.findByRole('grid');
    fireEvent.click(await panel().findByRole('button', { name: 'حذف الموعد: طبيب' }));
    const ask = await screen.findByRole('dialog', { name: 'حذف الموعد؟' });
    fireEvent.click(within(ask).getByRole('button', { name: 'حذف الموعد' }));
    expect(await screen.findByText('حُذف الموعد: طبيب')).toBeTruthy();
    return screen.getByRole('button', { name: EDIT_WORDS.undo });
  }
  const posts = (calls: Call[]): Record<string, unknown>[] => calls.filter((c) => c.method === 'POST').map((c) => c.body as Record<string, unknown>);

  it('a «تراجع» that fails keeps «تراجع», and the next press sends the same id', async () => {
    const calls = withServer({ post: (n) => (n === 1 ? 'lost' : undefined) });
    fireEvent.click(await deleteFromRow());
    expect(await screen.findByText(EDIT_WORDS.restoreLost)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: EDIT_WORDS.undo }));
    expect(await screen.findByText(`${EDIT_WORDS.restored}: طبيب`)).toBeTruthy();
    const sent = posts(calls);
    expect(sent).toHaveLength(2);
    expect(sent[1]?.id).toBe(sent[0]?.id);
    expect(sent[0]?.id).not.toBe(ID);
  });

  it('two presses on «تراجع» in one tick send one restore', async () => {
    const calls = withServer();
    const undo = await deleteFromRow();
    undo.click();
    undo.click();
    expect(await screen.findByText(`${EDIT_WORDS.restored}: طبيب`)).toBeTruthy();
    expect(posts(calls)).toHaveLength(1);
  });

  it('an all-day appointment saved in another zone comes back on its days in the person’s zone', async () => {
    const trip = { ...STORED, all_day: true, tz: 'UTC', starts_at: '2026-11-10T00:00:00Z', ends_at: '2026-11-12T00:00:00Z' };
    const calls = withServer({ stored: trip });
    fireEvent.click(await deleteFromRow());
    expect(await screen.findByText(`${EDIT_WORDS.restored}: طبيب`)).toBeTruthy();
    expect(posts(calls)[0]).toMatchObject({ all_day: true, starts_at: '2026-11-10T00:00:00+03:00', ends_at: '2026-11-12T00:00:00+03:00' });
  });

  it('a restore the server refuses says so, not that the connection is down', async () => {
    withServer({ post: () => 422 });
    fireEvent.click(await deleteFromRow());
    expect(await screen.findByText(EDIT_WORDS.restoreRefused)).toBeTruthy();
  });

  it('a page held for another person sends neither the change nor the restore', async () => {
    const calls = withServer();
    const box = await openFromPanel();
    endScope();
    try {
      fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'طبيب الأسنان' } });
      fireEvent.click(within(box).getByRole('button', { name: EDIT_WORDS.save }));
      expect(await within(box).findByText(NEW_WORDS.lost)).toBeTruthy();
      expect(calls.filter((c) => c.method === 'PATCH')).toEqual([]);
    } finally {
      startScope();
    }
  });

  it('a held page keeps «تراجع» and sends no restore', async () => {
    const calls = withServer();
    const undo = await deleteFromRow();
    endScope();
    try {
      fireEvent.click(undo);
      expect(await screen.findByText(EDIT_WORDS.restoreLost)).toBeTruthy();
      expect(screen.getByRole('button', { name: EDIT_WORDS.undo })).toBeTruthy();
      expect(posts(calls)).toEqual([]);
    } finally {
      startScope();
    }
  });
});
