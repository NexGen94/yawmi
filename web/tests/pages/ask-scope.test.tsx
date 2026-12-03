// @vitest-environment happy-dom
// SEC-5 round 4 (isolation review of 7534e57, MUST): the «سؤال» drawer and the panel inside it hold one
// person's question and grounded answer. Every way a session ends here leaves through `navigate()`, an
// in-app route change with no reload (another tab's sign-out, the wipe of a refused session, a logout,
// B's pairing on /pair), so the drawer, which lives in the shell, used to keep A's question and answer on
// screen over /login and through B's pairing. And a reply that arrives after the person changed used to
// be shown. Real scope and real shell; only the network is stubbed.
import 'fake-indexeddb/auto';

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, commitPairing, setAccessToken } from '../../src/api/auth';
import { App } from '../../src/app';
import { navigate } from '../../src/lib/navigate';
import { AskPanel } from '../../src/pages/ask/AskPanel';
import { closeDb } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { consent, grounded, json, settings, stubServer, type Handler } from '../helpers/ai-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const QUESTION = 'ما سرّ أسبوع الأول؟';
const ANSWER = 'القراءة أعلى في أيام المشي.';

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  history.replaceState(null, '', '/');
});

afterEach(() => {
  closeDb();
  clearAccessToken();
  localStorage.clear();
  loadScope();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function serve(over: Record<string, Handler> = {}) {
  return stubServer({
    'GET /v1/settings': () => json(settings()),
    'GET /v1/ai/consent': () => json(consent({ granted: true })),
    'POST /v1/ask': () => json(grounded({ lines: [ANSWER, 'المحطة G-00000001 متأخرة يومين.'] })),
    ...over,
  });
}

/** A asks in the side panel and the answer is on screen. */
async function openWithAnswer(): Promise<void> {
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'سؤال' }));
  const dialog = await screen.findByRole('dialog', { name: 'سؤال' });
  fireEvent.input(await within(dialog).findByLabelText('السؤال'), { target: { value: QUESTION } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'سؤال' }));
  await within(dialog).findByText(ANSWER);
}

/** The browser tells this tab that another tab removed the stored person (the way it really arrives). */
const otherTabSignsOut = (): void => {
  window.dispatchEvent(new StorageEvent('storage', { key: 'yawmi.user', oldValue: USER_A, newValue: null }));
};

describe('the drawer when the person changes without a reload', () => {
  it("another tab's sign-out closes the drawer: nothing of A's question or answer stays on screen over /login", async () => {
    serve();
    await openWithAnswer();

    await act(async () => otherTabSignsOut());

    await waitFor(() => expect(location.pathname).toBe('/login'));
    expect(screen.queryByRole('dialog', { name: 'سؤال' })).toBeNull();
    expect(document.body.textContent).not.toContain(ANSWER);
    expect(document.querySelector('.field-input')?.getAttribute('value') ?? '').not.toContain(QUESTION);
    expect(document.body.textContent).not.toContain(QUESTION);
  });

  it("B's pairing in that page (an in-app route change) does not bring A's answer back", async () => {
    serve();
    await openWithAnswer();
    await act(async () => otherTabSignsOut());
    await waitFor(() => expect(location.pathname).toBe('/login'));

    // B pairs in this very page (no reload) and lands on the home page.
    await act(async () => {
      commitPairing({ token: tokenFor(USER_B), deviceId: null });
      navigate('/');
    });

    await waitFor(() => expect(screen.queryByRole('heading', { level: 1, name: 'الرئيسية' })).not.toBeNull());
    expect(screen.queryByRole('dialog', { name: 'سؤال' })).toBeNull();
    expect(document.body.textContent).not.toContain(ANSWER);
    // And B opening the drawer finds an empty question, not A's.
    fireEvent.click(await screen.findByRole('button', { name: 'سؤال' }));
    const dialog = await screen.findByRole('dialog', { name: 'سؤال' });
    const field = await within(dialog).findByLabelText('السؤال');
    expect((field as HTMLInputElement).value).toBe('');
    expect(dialog.textContent).not.toContain(ANSWER);
  });

  it('an in-app route change to a page without a session (no change of person yet) unmounts the drawer: the shell does not render it there', async () => {
    serve();
    await openWithAnswer();

    await act(async () => navigate('/pair'));

    await waitFor(() => expect(location.pathname).toBe('/pair'));
    expect(screen.queryByRole('dialog', { name: 'سؤال' })).toBeNull();
    expect(document.body.textContent).not.toContain(ANSWER);
    // Coming back, the drawer starts closed and empty: its state did not wait under the pairing page.
    await act(async () => navigate('/'));
    await screen.findByRole('heading', { level: 1, name: 'الرئيسية' });
    expect(screen.queryByRole('dialog', { name: 'سؤال' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'سؤال' }));
    const dialog = await screen.findByRole('dialog', { name: 'سؤال' });
    expect(((await within(dialog).findByLabelText('السؤال')) as HTMLInputElement).value).toBe('');
    expect(dialog.textContent).not.toContain(ANSWER);
  });

  it('a change of person with the drawer open and nobody signing out (another tab paired B) closes it too', async () => {
    serve();
    await openWithAnswer();

    // Another tab switched the stored person to B: this tab follows through the stored person.
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'yawmi.user', oldValue: USER_A, newValue: USER_B }));
    });

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'سؤال' })).toBeNull());
    expect(document.body.textContent).not.toContain(ANSWER);
  });
});

describe('a reply that arrives after the person changed', () => {
  it("is not shown: the panel goes back to its empty state, and A's answer never reaches B's screen", async () => {
    let reply!: (response: Response) => void;
    const gate = new Promise<Response>((resolve) => (reply = resolve));
    const s = serve({ 'POST /v1/ask': () => gate });
    render(<AskPanel />);
    fireEvent.input(await screen.findByLabelText('السؤال'), { target: { value: QUESTION } });
    fireEvent.click(screen.getByRole('button', { name: 'سؤال' }));
    await waitFor(() => expect(s.of('POST', '/v1/ask')).toHaveLength(1));

    // B signs in over A's page while the question is out; then A's reply lands.
    await act(async () => setCurrentUser(USER_B));
    await act(async () => {
      reply(json(grounded({ lines: [ANSWER, 'المحطة G-00000001 متأخرة يومين.'] })));
      await gate;
    });

    await waitFor(() => expect(screen.queryByText('جارٍ التحليل')).toBeNull());
    expect(document.body.textContent).not.toContain(ANSWER);
    expect(screen.queryByText('يمكن كتابة سؤال أو اختيار واحد من الأسئلة الجاهزة')).not.toBeNull();
  });

  it("a «حفظ في الذاكرة» that is answered after the person changed shows no status to the next person", async () => {
    let reply!: (response: Response) => void;
    const gate = new Promise<Response>((resolve) => (reply = resolve));
    const s = serve({ 'POST /v1/ai/memory': () => gate });
    render(<AskPanel />);
    fireEvent.input(await screen.findByLabelText('السؤال'), { target: { value: QUESTION } });
    fireEvent.click(screen.getByRole('button', { name: 'سؤال' }));
    await screen.findByText(ANSWER);
    fireEvent.click(screen.getByRole('button', { name: 'حفظ في الذاكرة' }));
    await waitFor(() => expect(s.of('POST', '/v1/ai/memory')).toHaveLength(1));

    await act(async () => setCurrentUser(USER_B));
    await act(async () => {
      reply(json({ id: '0193a000-0000-7000-8000-0000000000aa', kind: 'note', text: 'x', created_at: '2026-12-03T00:00:00Z' }));
      await gate;
    });
    // The reply is parsed and applied a few ticks later: a negative check needs the time to have passed.
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(screen.queryByText('حُفظ في الذاكرة')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('control: the same reply with the same person still in force is shown', async () => {
    serve();
    render(<AskPanel />);
    fireEvent.input(await screen.findByLabelText('السؤال'), { target: { value: QUESTION } });
    fireEvent.click(screen.getByRole('button', { name: 'سؤال' }));
    await screen.findByText(ANSWER);
  });
});
