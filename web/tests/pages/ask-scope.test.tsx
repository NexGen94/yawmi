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
import { saveNote } from '../../src/ai/conversation';
import { endScope, loadScope, setCurrentUser } from '../../src/sync/scope';
import { consent, grounded, json, settings, stubServer, type Handler } from '../helpers/ai-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const QUESTION = 'ما سرّ أسبوع الأول؟';
const ANSWER = 'القراءة أعلى في أيام المشي.';
/** The lead line of the empty assistant (V3-10A): nothing asked, nothing answered. */
const LEAD = 'سؤال عن الأيام المسجّلة والمهام والأهداف، بإجابات تذكر مصادرها.';
/** What a turn says while the provider answers (was «جارٍ التحليل» before V3-10A). */
const LOADING = 'جارٍ القراءة من المهام والعادات والأهداف';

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
  const dialog = await screen.findByRole('dialog', { name: 'مساعد يومي' });
  fireEvent.input(await within(dialog).findByLabelText('السؤال'), { target: { value: QUESTION } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'إرسال' }));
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
    expect(screen.queryByRole('dialog', { name: 'مساعد يومي' })).toBeNull();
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
    expect(screen.queryByRole('dialog', { name: 'مساعد يومي' })).toBeNull();
    expect(document.body.textContent).not.toContain(ANSWER);
    // And B opening the drawer finds an empty question, not A's.
    fireEvent.click(await screen.findByRole('button', { name: 'سؤال' }));
    const dialog = await screen.findByRole('dialog', { name: 'مساعد يومي' });
    const field = await within(dialog).findByLabelText('السؤال');
    expect((field as HTMLInputElement).value).toBe('');
    expect(dialog.textContent).not.toContain(ANSWER);
  });

  it('an in-app route change to a page without a session (no change of person yet) unmounts the drawer: the shell does not render it there', async () => {
    serve();
    await openWithAnswer();

    await act(async () => navigate('/pair'));

    await waitFor(() => expect(location.pathname).toBe('/pair'));
    expect(screen.queryByRole('dialog', { name: 'مساعد يومي' })).toBeNull();
    expect(document.body.textContent).not.toContain(ANSWER);
    // Coming back, the drawer starts closed and empty: its state did not wait under the pairing page.
    await act(async () => navigate('/'));
    await screen.findByRole('heading', { level: 1, name: 'الرئيسية' });
    expect(screen.queryByRole('dialog', { name: 'مساعد يومي' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'سؤال' }));
    const dialog = await screen.findByRole('dialog', { name: 'مساعد يومي' });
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

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'مساعد يومي' })).toBeNull());
    expect(document.body.textContent).not.toContain(ANSWER);
  });
});

describe('the conversation kept between the panel and the /ask page (V3-10A)', () => {
  it("a change of person drops A's conversation and A's earlier ones: B's /ask page starts empty with no history", async () => {
    serve();
    history.replaceState(null, '', '/ask');
    render(<App />);
    fireEvent.input(await screen.findByLabelText('السؤال'), { target: { value: QUESTION } });
    fireEvent.click(screen.getByRole('button', { name: 'إرسال' }));
    await screen.findByText(ANSWER);
    // the first conversation goes to this session's history, and a second one starts
    fireEvent.click(within(screen.getByRole('complementary', { name: 'المحادثات السابقة' })).getByRole('button', { name: 'محادثة جديدة' }));
    await screen.findByText(LEAD);

    await act(async () => otherTabSignsOut());
    await waitFor(() => expect(location.pathname).toBe('/login'));
    expect(document.body.textContent).not.toContain(ANSWER);

    await act(async () => {
      commitPairing({ token: tokenFor(USER_B), deviceId: null });
      navigate('/ask');
    });
    const field = await screen.findByLabelText('السؤال');
    expect((field as HTMLTextAreaElement).value).toBe('');
    expect(document.body.textContent).not.toContain(ANSWER);
    expect(document.body.textContent).not.toContain(QUESTION);
    expect(within(screen.getByRole('complementary', { name: 'المحادثات السابقة' })).getByText('لا محادثات في هذه الجلسة.')).toBeTruthy();
  });

  it('an answer that lands after the panel moved to the page is shown on the page, for the same person', async () => {
    let reply!: (response: Response) => void;
    const gate = new Promise<Response>((resolve) => (reply = resolve));
    serve({ 'POST /v1/ask': () => gate });
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'سؤال' }));
    const dialog = await screen.findByRole('dialog', { name: 'مساعد يومي' });
    fireEvent.input(await within(dialog).findByLabelText('السؤال'), { target: { value: QUESTION } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'إرسال' }));
    await within(dialog).findByText(LOADING);
    fireEvent.click(within(dialog).getByRole('button', { name: 'توسيع إلى صفحة كاملة' }));
    await waitFor(() => expect(location.pathname).toBe('/ask'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(async () => {
      reply(json(grounded({ lines: [ANSWER, 'المحطة G-00000001 متأخرة يومين.'] })));
      await gate;
    });
    expect(await within(screen.getByRole('main')).findByText(ANSWER)).toBeTruthy();
  });
});

describe('a reply that arrives after the person changed', () => {
  it("is not shown: the panel goes back to its empty state, and A's answer never reaches B's screen", async () => {
    let reply!: (response: Response) => void;
    const gate = new Promise<Response>((resolve) => (reply = resolve));
    const s = serve({ 'POST /v1/ask': () => gate });
    render(<AskPanel />);
    fireEvent.input(await screen.findByLabelText('السؤال'), { target: { value: QUESTION } });
    fireEvent.click(screen.getByRole('button', { name: 'إرسال' }));
    await waitFor(() => expect(s.of('POST', '/v1/ask')).toHaveLength(1));

    // B signs in over A's page while the question is out; then A's reply lands.
    await act(async () => setCurrentUser(USER_B));
    await act(async () => {
      reply(json(grounded({ lines: [ANSWER, 'المحطة G-00000001 متأخرة يومين.'] })));
      await gate;
    });

    await waitFor(() => expect(screen.queryByText(LOADING)).toBeNull());
    expect(document.body.textContent).not.toContain(ANSWER);
    expect(screen.queryByText(LEAD)).not.toBeNull();
  });

  it("a «حفظ في الذاكرة» that is answered after the person changed shows no status to the next person", async () => {
    let reply!: (response: Response) => void;
    const gate = new Promise<Response>((resolve) => (reply = resolve));
    const s = serve({ 'POST /v1/ai/memory': () => gate });
    render(<AskPanel />);
    fireEvent.input(await screen.findByLabelText('السؤال'), { target: { value: QUESTION } });
    fireEvent.click(screen.getByRole('button', { name: 'إرسال' }));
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
    fireEvent.click(screen.getByRole('button', { name: 'إرسال' }));
    await screen.findByText(ANSWER);
  });
});

// SEC-5 round 5 (leader check 7): the question and the AI answer are one person's own text. A page that is
// held (its session ended in this tab, or another tab moved the person) has already cleared its token; sending
// from it would refresh, get the NEXT person's token from the shared cookie, and put A's text under B's account.
describe('a question or a note sent from a page that no longer belongs to the person in force', () => {
  const NOTE_BUTTON = 'حفظ في الذاكرة';
  const refreshes = (s: ReturnType<typeof serve>): number => s.of('POST', '/v1/auth/refresh').length;

  /** The shared cookie is B's: any refresh hands out B's token. */
  const withB = (over: Record<string, Handler> = {}) => serve({ 'POST /v1/auth/refresh': () => json({ access_token: tokenFor(USER_B) }), ...over });

  it('a held page asks nothing: no question, no refresh, and the panel stays empty', async () => {
    const s = withB();
    render(<AskPanel />);
    fireEvent.input(await screen.findByLabelText('السؤال'), { target: { value: QUESTION } });
    await act(async () => endScope()); // this tab's own session ended: the page is held
    clearAccessToken();

    fireEvent.click(screen.getByRole('button', { name: 'إرسال' }));
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(s.of('POST', '/v1/ask')).toHaveLength(0);
    expect(refreshes(s)).toBe(0);
    expect(screen.queryByText(LOADING)).toBeNull();
    expect(screen.queryByText(LEAD)).not.toBeNull();
  });

  it('a held page saves no note: nothing goes to the memory, no refresh', async () => {
    const s = withB({ 'POST /v1/ai/memory': () => json({ id: '0193a000-0000-7000-8000-0000000000aa', kind: 'note', text: 'x', created_at: '2026-12-03T00:00:00Z' }) });
    render(<AskPanel />);
    fireEvent.input(await screen.findByLabelText('السؤال'), { target: { value: QUESTION } });
    fireEvent.click(screen.getByRole('button', { name: 'إرسال' }));
    await screen.findByText(ANSWER);
    await act(async () => endScope());
    clearAccessToken();

    // V3-10A: a held page is a change of person, so the conversation empties: A's answer and its button are gone
    expect(document.body.textContent).not.toContain(ANSWER);
    expect(screen.queryByRole('button', { name: NOTE_BUTTON })).toBeNull();
    // and the store's own guard still holds: a save asked for from the held page (a stale handler) sends nothing
    await act(async () => saveNote(1, grounded({ lines: [ANSWER] })));
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(s.of('POST', '/v1/ai/memory')).toHaveLength(0);
    expect(refreshes(s)).toBe(0);
    expect(screen.queryByText('حُفظ في الذاكرة')).toBeNull();
  });

  it("a question whose first send is refused (401) while the shared cookie has become B's is sent once, under A's token, and never replayed", async () => {
    let asks = 0;
    const s = withB({
      'POST /v1/ask': () => {
        asks += 1;
        return asks === 1 ? json({ detail: 'expired' }, 401) : json(grounded({ lines: [ANSWER, 'المحطة G-00000001 متأخرة يومين.'] }));
      },
    });
    render(<AskPanel />);
    fireEvent.input(await screen.findByLabelText('السؤال'), { target: { value: QUESTION } });

    fireEvent.click(screen.getByRole('button', { name: 'إرسال' }));
    await waitFor(() => expect(refreshes(s)).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(s.of('POST', '/v1/ask')).toHaveLength(1); // the replay under B's token never went out
    expect(document.body.textContent).not.toContain(ANSWER);
    expect(screen.queryByText(LOADING)).toBeNull();
  });

  it("a note whose first send is refused (401) while the shared cookie has become B's is sent once, and never replayed under B's account", async () => {
    let saves = 0;
    const s = withB({
      'POST /v1/ai/memory': () => {
        saves += 1;
        return saves === 1 ? json({ detail: 'expired' }, 401) : json({ id: '0193a000-0000-7000-8000-0000000000aa', kind: 'note', text: 'x', created_at: '2026-12-03T00:00:00Z' });
      },
    });
    render(<AskPanel />);
    fireEvent.input(await screen.findByLabelText('السؤال'), { target: { value: QUESTION } });
    fireEvent.click(screen.getByRole('button', { name: 'إرسال' }));
    await screen.findByText(ANSWER);

    fireEvent.click(screen.getByRole('button', { name: NOTE_BUTTON }));
    await waitFor(() => expect(refreshes(s)).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(s.of('POST', '/v1/ai/memory')).toHaveLength(1);
    expect(screen.queryByText('حُفظ في الذاكرة')).toBeNull();
  });
});
