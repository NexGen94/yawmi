// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '../../src/app';
import { openAsk } from '../../src/ask/controller';
import { navigate } from '../../src/lib/navigate';
import { userToday } from '../../src/lib/today';
import { closeDb } from '../../src/sync/outbox';
import { card, coded, consent, consentRequired, grounded, json, settings, stubServer, type Handler } from '../helpers/ai-fixtures';
import { milestone, outcome } from '../helpers/goals-fixtures';
import { due, habit, todayOut } from '../helpers/today-fixtures';

// V3-10A (D-171 #4 phase A, #6): «مساعد يومي», opened by the header's «سؤال» (and the phone capsule's), a side panel over
// the page and a full-width page at /ask. Read only: the browser sends the question and the range, nothing else.

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  history.replaceState(null, '', '/');
});

afterEach(() => {
  closeDb();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const QUOTA = 'بلغ استخدام الذكاء اليوم حدّه: 3 من 3. يتجدّد الرصيد عند منتصف الليل بالتوقيت المحلي. وتبقى الكتابة والعادات والأهداف وملخص اليوم عند إغلاقه متاحةً كالمعتاد.';
const RATE = 'طلبات الذكاء متقاربة جداً؛ يمكن المحاولة بعد دقيقة.';
const LINE_2 = 'المحطة G-00000001 متأخرة يومين.';
const LEAD = 'سؤال عن الأيام المسجّلة والعادات والأهداف، بإجابات تذكر مصادرها.';
const DIALOG = 'مساعد يومي';

// D-171: no key opens the assistant; the button does (and `openAsk()` for the pages that call it, such as the home card).
const ctrlK = (): boolean => fireEvent.keyDown(document, { code: 'KeyK', key: 'ن', ctrlKey: true });

const me = (isOwner: boolean) => () => json({ id: '0193a000-0000-7000-8000-000000000001', email: null, is_owner: isOwner });

/** The goals as `GET /v1/goals` gives them. */
const goalsOut = (over: { outcomes?: unknown[]; milestones?: unknown[] } = {}) => ({ outcomes: [], milestones: [], cards: [], cycles: [], ...over });

/** The habits of today: what the home page and the suggestions read (`GET /v1/today`, `/v1/habits`, `/v1/habit-logs`). */
const habitRoutes = (habits: ReturnType<typeof habit>[]): Record<string, Handler> => ({
  'GET /v1/today': () => json(todayOut(habits, { day: userToday(), habits_due: habits.map(due) })),
  'GET /v1/habits': () => json(habits),
  'GET /v1/habit-logs': () => json({ logs: [] }),
});

/** A day `n` days from today on the person's calendar (negative: before). */
const shift = (n: number): string => {
  const d = new Date(`${userToday()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

function serve(over: Record<string, Handler> = {}) {
  return stubServer({
    'GET /v1/goals': () => json(goalsOut()),
    ...habitRoutes([]),
    'GET /v1/settings': () => json(settings()),
    'GET /v1/ai/consent': () => json(consent({ granted: true })),
    'POST /v1/ask': () => json(grounded()),
    ...over,
  });
}

/** Opens the panel from the header button, as a person would, and returns the dialog. */
async function openPanel(): Promise<HTMLElement> {
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'سؤال' }));
  const dialog = await screen.findByRole('dialog', { name: DIALOG });
  await within(dialog).findByLabelText('السؤال'); // the panel is a lazy chunk
  return dialog;
}

const ask = async (scope: HTMLElement, question: string): Promise<void> => {
  fireEvent.input(within(scope).getByLabelText('السؤال'), { target: { value: question } });
  fireEvent.click(within(scope).getByRole('button', { name: 'إرسال' }));
};

/** The /ask page, rendered with the app. */
async function openPage(): Promise<HTMLElement> {
  history.replaceState(null, '', '/ask');
  render(<App />);
  await screen.findByRole('heading', { level: 1, name: DIALOG });
  await screen.findByLabelText('السؤال');
  return screen.getByRole('main');
}

describe('the panel: opening and closing', () => {
  it('Ctrl+K and / open nothing (D-171): the button is the way', async () => {
    serve();
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'الرئيسية' });
    ctrlK();
    fireEvent.keyDown(document, { code: 'Slash', key: 'ظ' });
    fireEvent.keyDown(document, { code: 'Slash', key: '/' });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(location.pathname).toBe('/');
  });

  it('the «سؤال» button opens «مساعد يومي» over the page, which stays where it was, with the focus in the question field', async () => {
    serve();
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'الرئيسية' });
    fireEvent.click(await screen.findByRole('button', { name: 'سؤال' }));
    const dialog = await screen.findByRole('dialog', { name: DIALOG });
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByLabelText('السؤال')));
    expect(location.pathname).toBe('/');
    expect(screen.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeTruthy();
  });

  it('Esc closes it and the focus goes back to the button that opened it', async () => {
    serve();
    render(<App />);
    const button = await screen.findByRole('button', { name: 'سؤال' });
    button.focus();
    fireEvent.click(button);
    await screen.findByRole('dialog', { name: DIALOG });
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(button);
  });

  it('opening it twice leaves one panel', async () => {
    serve();
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'الرئيسية' });
    openAsk();
    await screen.findByRole('dialog', { name: DIALOG });
    openAsk();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('the /ask page holds the assistant in the page, and opening it there focuses its field', async () => {
    serve();
    const main = await openPage();
    const field = within(main).getByLabelText('السؤال');
    openAsk();
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(field));
  });

  it('the composer is pinned under the content of the panel: the range, the field, «إرسال» and the privacy line', async () => {
    serve();
    const dialog = await openPanel();
    const send = within(dialog).getByRole('button', { name: 'إرسال' });
    const foot = send.closest('.layer-actions');
    expect(foot).not.toBeNull();
    expect(within(foot as HTMLElement).getByLabelText('السؤال')).toBeTruthy();
    expect(within(foot as HTMLElement).getByRole('radiogroup', { name: 'نطاق البيانات' })).toBeTruthy();
    expect(foot?.textContent).toContain('قد يخطئ المساعد');
  });
});

describe('the panel moves to the full page and back', () => {
  // The layout of the page at each width is tests/ai/ask-layout.test.tsx (the rules) and e2e/ask.spec.ts (the geometry):
  // happy-dom lays nothing out, so this one only follows the conversation.
  it('«توسيع إلى صفحة كاملة» opens /ask with the same conversation', async () => {
    serve();
    const dialog = await openPanel();
    await ask(dialog, 'ما حالة أهدافي؟');
    await within(dialog).findByText(LINE_2);
    fireEvent.click(within(dialog).getByRole('button', { name: 'توسيع إلى صفحة كاملة' }));
    await waitFor(() => expect(location.pathname).toBe('/ask'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const main = screen.getByRole('main');
    expect(await within(main).findByText(LINE_2)).toBeTruthy();
    expect(within(main).getAllByText('ما حالة أهدافي؟').length).toBeGreaterThan(0);
  });

  it('«تصغير إلى لوحة جانبية» goes back to the page it came from with the panel open and the conversation in it', async () => {
    serve();
    history.replaceState(null, '', '/tasks');
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'سؤال' }));
    let dialog = await screen.findByRole('dialog', { name: DIALOG });
    await within(dialog).findByLabelText('السؤال');
    await ask(dialog, 'ما المتأخر؟');
    await within(dialog).findByText(LINE_2);
    fireEvent.click(within(dialog).getByRole('button', { name: 'توسيع إلى صفحة كاملة' }));
    await waitFor(() => expect(location.pathname).toBe('/ask'));
    fireEvent.click(await screen.findByRole('button', { name: 'تصغير إلى لوحة جانبية' }));
    await waitFor(() => expect(location.pathname).toBe('/tasks'));
    dialog = await screen.findByRole('dialog', { name: DIALOG });
    expect(await within(dialog).findByText(LINE_2)).toBeTruthy();
  });

  it('closing the panel and opening it again keeps the conversation', async () => {
    serve();
    const dialog = await openPanel();
    await ask(dialog, 'س');
    await within(dialog).findByText(LINE_2);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'سؤال' }));
    const again = await screen.findByRole('dialog', { name: DIALOG });
    expect(await within(again).findByText(LINE_2)).toBeTruthy();
  });

  it('«محادثة جديدة» empties the panel, and the page lists the earlier one in this session', async () => {
    serve();
    const dialog = await openPanel();
    await ask(dialog, 'ما حالة أهدافي؟');
    await within(dialog).findByText(LINE_2);
    fireEvent.click(within(dialog).getByRole('button', { name: 'محادثة جديدة' }));
    await within(dialog).findByText(LEAD);
    expect(within(dialog).queryByText(LINE_2)).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'توسيع إلى صفحة كاملة' }));
    await waitFor(() => expect(location.pathname).toBe('/ask'));
    const history_ = await screen.findByRole('region', { name: 'المحادثات السابقة' });
    const earlier = within(history_).getByRole('button', { name: /ما حالة أهدافي؟/ });
    fireEvent.click(earlier);
    expect(await within(screen.getByRole('main')).findByText(LINE_2)).toBeTruthy();
  });

  it('a reply that needs a consent and lands after the panel moved is not left loading: the page offers the consent', async () => {
    let release: (r: Response) => void = () => undefined;
    const gate = new Promise<Response>((resolve) => (release = resolve));
    serve({ 'POST /v1/ask': () => gate, 'GET /v1/ai/consent': () => json(consent()) });
    const dialog = await openPanel();
    await ask(dialog, 'س');
    await within(dialog).findByText('جارٍ القراءة من العادات والأهداف والأيام المسجّلة');
    fireEvent.click(within(dialog).getByRole('button', { name: 'توسيع إلى صفحة كاملة' }));
    await waitFor(() => expect(location.pathname).toBe('/ask'));
    await act(async () => {
      release(consentRequired());
      await gate;
    });
    const main = screen.getByRole('main');
    expect(await within(main).findByText('الذكاء الاصطناعي متوقف حتى الموافقة')).toBeTruthy();
    expect((within(main).getByRole('button', { name: 'إرسال' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('Back to /ask closes the panel: the page holds the assistant, never both', async () => {
    serve();
    const dialog = await openPanel();
    await ask(dialog, 'ما حالة أهدافي؟');
    await within(dialog).findByText(LINE_2);
    await act(async () => navigate('/ask'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await within(screen.getByRole('main')).findByText(LINE_2)).toBeTruthy();
  });

  it('opened again, the panel puts the focus in the question field, not on its first tool', async () => {
    serve();
    const dialog = await openPanel();
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByLabelText('السؤال')));
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'سؤال' }));
    const again = await screen.findByRole('dialog', { name: DIALOG });
    await waitFor(() => expect(document.activeElement).toBe(within(again).getByLabelText('السؤال')));
  });

  it('«محادثة جديدة» starts with an empty field, even before the first question', async () => {
    serve();
    const dialog = await openPanel();
    const field = within(dialog).getByLabelText('السؤال') as HTMLTextAreaElement;
    fireEvent.input(field, { target: { value: 'نص لم يُرسل' } });
    await waitFor(() => expect(field.value).toBe('نص لم يُرسل'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'محادثة جديدة' }));
    await waitFor(() => expect((within(dialog).getByLabelText('السؤال') as HTMLTextAreaElement).value).toBe(''));
  });

  it('choosing an earlier conversation on the page moves the focus to the heading of the conversation', async () => {
    serve();
    const main = await openPage();
    await ask(main, 'ما حالة أهدافي؟');
    await within(main).findByText(LINE_2);
    const history_ = screen.getByRole('region', { name: 'المحادثات السابقة' });
    fireEvent.click(within(history_).getByRole('button', { name: 'محادثة جديدة' }));
    fireEvent.click(await within(history_).findByRole('button', { name: /ما حالة أهدافي؟/ }));
    const current = screen.getByRole('region', { name: 'المحادثة الحالية' });
    await waitFor(() => expect(document.activeElement).toBe(within(current).getByRole('heading', { level: 2, name: 'ما حالة أهدافي؟' })));
  });

  it('the page says when no conversation is kept yet: the history lives in this session only', async () => {
    serve();
    await openPage();
    const history_ = screen.getByRole('region', { name: 'المحادثات السابقة' });
    expect(within(history_).getByText('لا محادثات في هذه الجلسة.')).toBeTruthy();
  });
});

describe('the question', () => {
  it('the default range is «آخر 7 أيام»', async () => {
    serve();
    const dialog = await openPanel();
    const group = within(dialog).getByRole('radiogroup', { name: 'نطاق البيانات' });
    expect(within(group).getByRole('radio', { name: 'آخر 7 أيام' }).getAttribute('aria-checked')).toBe('true');
    expect(within(group).getByRole('radio', { name: 'آخر 30 يوماً' })).toBeTruthy();
    expect(within(group).getByRole('radio', { name: 'الدورة كلها' })).toBeTruthy();
  });

  it('the body of the request has two keys only: question and range', async () => {
    const s = serve();
    const dialog = await openPanel();
    await ask(dialog, 'ما حالة أهدافي؟');
    await within(dialog).findByText(LINE_2);
    const [call] = s.of('POST', '/v1/ask');
    expect(call?.body).toEqual({ question: 'ما حالة أهدافي؟', range: '7d' });
    expect(Object.keys(call?.body as object).sort()).toEqual(['question', 'range']);
  });

  it('a second question goes alone: no earlier turn travels with it', async () => {
    const s = serve();
    const dialog = await openPanel();
    await ask(dialog, 'الأول');
    await within(dialog).findByText(LINE_2);
    await ask(dialog, 'الثاني');
    await waitFor(() => expect(s.of('POST', '/v1/ask')).toHaveLength(2));
    expect(s.of('POST', '/v1/ask')[1]?.body).toEqual({ question: 'الثاني', range: '7d' });
    // both turns stay on screen, the question of each in its bubble
    expect(within(dialog).getByText('الأول')).toBeTruthy();
    expect(within(dialog).getByText('الثاني')).toBeTruthy();
  });

  it('the range that was chosen goes with the question', async () => {
    const s = serve();
    const dialog = await openPanel();
    fireEvent.click(within(dialog).getByRole('radio', { name: 'آخر 30 يوماً' }));
    await ask(dialog, 'س');
    await waitFor(() => expect(s.of('POST', '/v1/ask')).toHaveLength(1));
    expect((s.of('POST', '/v1/ask')[0]?.body as { range: string }).range).toBe('30d');
  });

  it('Enter sends the question, Shift+Enter does not', async () => {
    const s = serve();
    const dialog = await openPanel();
    const field = within(dialog).getByLabelText('السؤال');
    fireEvent.input(field, { target: { value: 'س' } });
    fireEvent.keyDown(field, { key: 'Enter', shiftKey: true });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(s.of('POST', '/v1/ask')).toHaveLength(0);
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(s.of('POST', '/v1/ask')).toHaveLength(1));
  });

  it('an empty question sends nothing', async () => {
    const s = serve();
    const dialog = await openPanel();
    fireEvent.click(within(dialog).getByRole('button', { name: 'إرسال' }));
    expect(s.of('POST', '/v1/ask')).toHaveLength(0);
  });

  // R-handover m-8: the empty press was a silent no-op.
  it.each(['drawer', 'page'])('an empty question in the %s says why on the field and focuses it', async (where) => {
    const s = serve();
    const scope = where === 'drawer' ? await openPanel() : await openPage();
    fireEvent.input(within(scope).getByLabelText('السؤال'), { target: { value: '   ' } });
    fireEvent.click(within(scope).getByRole('button', { name: 'إرسال' }));
    const field = within(scope).getByLabelText('السؤال');
    await waitFor(() => expect(field.getAttribute('aria-invalid')).toBe('true'));
    const described = document.getElementById(field.getAttribute('aria-describedby')?.split(' ').at(-1) ?? '');
    expect(described?.textContent).toBe('يلزم نص السؤال.');
    expect(document.activeElement).toBe(field);
    expect(s.of('POST', '/v1/ask')).toHaveLength(0);
    // typing clears it
    fireEvent.input(field, { target: { value: 'س' } });
    await waitFor(() => expect(field.getAttribute('aria-invalid')).toBeNull());
  });
});

describe('the empty state', () => {
  it('greets, says what it reads, says it only reads for now, and offers four suggestions from the day', async () => {
    serve();
    const dialog = await openPanel();
    expect(within(dialog).getByRole('heading', { name: /^(صباح|مساء) الخير$/ })).toBeTruthy();
    expect(within(dialog).getByText(LEAD)).toBeTruthy();
    expect(within(dialog).getByText(/قراءة وإجابة فقط/)).toBeTruthy();
    const list = within(dialog).getByRole('list', { name: 'مقترحات من بيانات اليوم' });
    const names = within(list)
      .getAllByRole('button')
      .map((b) => b.textContent ?? '');
    expect(names).toHaveLength(4);
    expect(names[0]).toMatch(/^تخطيط اليوم/);
    expect(names[1]).toMatch(/^ما المتأخر الآن؟/);
    expect(names[2]).toMatch(/^مراجعة هذا الأسبوع/);
    expect(names[3]).toMatch(/^أي هدف يحتاج انتباهاً؟/);
  });

  // V3-10A fix round 1 (item 4): the answer reads habits, milestones, goals and the recorded days, never the task list
  // (api/yawmi/ai/grounding.py, the source table). So the lines under the suggestions read the same: a count of tasks
  // would promise what the answer cannot see.
  it('the suggestions read what the answer reads: the late milestones, the habits of today, the nearest milestone', async () => {
    serve({
      'GET /v1/goals': () =>
        json(
          goalsOut({
            outcomes: [outcome('G-00000001')],
            milestones: [
              milestone('m1', 'مراجعة الميزانية', { due_date: shift(-3) }),
              milestone('m2', 'خطة التمرين', { due_date: shift(-1) }),
              milestone('m3', 'منجزة قديمة', { due_date: shift(-5), done: true }),
              milestone('m4', 'اختبار المستوى', { due_date: shift(4) }),
              milestone('m5', 'بعيدة', { due_date: shift(30) }),
            ],
          }),
        ),
      ...habitRoutes([habit('walk', 'المشي'), habit('read', 'القراءة')]),
    });
    const dialog = await openPanel();
    const list = within(dialog).getByRole('list', { name: 'مقترحات من بيانات اليوم' });
    await waitFor(() => expect(list.textContent).toContain('المتأخر: محطتان، أولها مراجعة الميزانية'));
    await waitFor(() => expect(list.textContent).toContain('عادات اليوم: 0 من 2'));
    expect(list.textContent).toContain('أقرب محطة: اختبار المستوى');
    expect(list.textContent).not.toMatch(/مهم(ة|تان|ات)/);
  });

  it('one late milestone is named alone, and none is said plainly', async () => {
    serve({ 'GET /v1/goals': () => json(goalsOut({ outcomes: [outcome('G-00000001')], milestones: [milestone('m1', 'مراجعة الميزانية', { due_date: shift(-2) })] })) });
    const dialog = await openPanel();
    const list = within(dialog).getByRole('list', { name: 'مقترحات من بيانات اليوم' });
    await waitFor(() => expect(list.textContent).toContain('المتأخر: محطة واحدة، مراجعة الميزانية'));
  });

  it('an account with habits and goals but no task is not a first run: the four suggestions stay', async () => {
    serve({
      'GET /v1/tasks': () => json({ items: [], next_cursor: null }),
      'GET /v1/goals': () => json(goalsOut({ outcomes: [outcome('G-00000001')] })),
      ...habitRoutes([habit('walk', 'المشي')]),
    });
    const dialog = await openPanel();
    const list = within(dialog).getByRole('list', { name: 'مقترحات من بيانات اليوم' });
    await waitFor(() => expect(list.textContent).toContain('عادات اليوم: 0 من 1'));
    expect(within(list).getAllByRole('button')).toHaveLength(4);
    expect(within(list).queryByRole('button', { name: /اقتراح أول عادة صغيرة/ })).toBeNull();
  });

  it('a new account with nothing yet gets the two first-run suggestions', async () => {
    serve({ 'GET /v1/tasks': () => json({ items: [], next_cursor: null }) });
    const dialog = await openPanel();
    const list = within(dialog).getByRole('list', { name: 'مقترحات من بيانات اليوم' });
    await waitFor(() => expect(within(list).getAllByRole('button')).toHaveLength(2));
    expect(within(list).getByRole('button', { name: /اقتراح أول عادة صغيرة/ })).toBeTruthy();
    expect(within(list).getByRole('button', { name: /ترتيب أول يوم/ })).toBeTruthy();
  });

  it('the week card asks over the last seven days even when another range is chosen', async () => {
    const s = serve();
    const dialog = await openPanel();
    fireEvent.click(within(dialog).getByRole('radio', { name: 'آخر 30 يوماً' }));
    const list = within(dialog).getByRole('list', { name: 'مقترحات من بيانات اليوم' });
    fireEvent.click(within(list).getByRole('button', { name: /^مراجعة هذا الأسبوع/ }));
    await waitFor(() => expect(s.of('POST', '/v1/ask')).toHaveLength(1));
    expect(s.of('POST', '/v1/ask')[0]?.body).toEqual({ question: 'كيف كان هذا الأسبوع؟', range: '7d' });
  });

  it('a suggestion sends its fixed question, with the range and nothing of the data it shows', async () => {
    const s = serve({ 'GET /v1/goals': () => json(goalsOut({ milestones: [milestone('m1', 'مراجعة الميزانية', { due_date: shift(-2) })] })) });
    const dialog = await openPanel();
    const list = within(dialog).getByRole('list', { name: 'مقترحات من بيانات اليوم' });
    await waitFor(() => expect(list.textContent).toContain('مراجعة الميزانية'));
    fireEvent.click(within(list).getByRole('button', { name: /^ما المتأخر الآن؟/ }));
    await waitFor(() => expect(s.of('POST', '/v1/ask')).toHaveLength(1));
    expect(s.of('POST', '/v1/ask')[0]?.body).toEqual({ question: 'ما المتأخر الآن؟', range: '7d' });
  });
});

describe('the answer', () => {
  it('shows the lines, without a bubble, and the sources folded under «المصادر» with their days', async () => {
    serve({ 'POST /v1/ask': () => json(grounded({ cards: [card('habit:read'), card('goal:G-00000001', { label: 'هدف G-00000001', value: 2, unit: 'من 6', trend: [] })], source_ids: ['habit:read', 'goal:G-00000001'] })) });
    const dialog = await openPanel();
    await ask(dialog, 'س');
    const line = await within(dialog).findByText('القراءة أعلى في أيام المشي.');
    expect(line.closest('.ask-bubble')).toBeNull();
    expect(within(dialog).getByText('س').closest('.ask-bubble')).not.toBeNull();
    const sources = within(dialog).getByText('المصادر (2)').closest('details');
    expect(sources).not.toBeNull();
    expect(sources?.open).toBe(false);
    const cards = within(sources as HTMLElement).getByRole('list', { name: 'مصادر الجواب' });
    expect(within(cards).getAllByRole('listitem')).toHaveLength(2);
    expect(cards.textContent).toContain('4 من 7');
    expect(within(sources as HTMLElement).getByText(/^من أيام:/).textContent).toMatch(/9 نوفمبر.*10 نوفمبر/);
  });

  it('says it is an estimate', async () => {
    serve();
    const dialog = await openPanel();
    await ask(dialog, 'س');
    await within(dialog).findByText(LINE_2);
    expect(within(dialog).getByText('تقدير')).toBeTruthy();
  });

  it('offers two other suggestions to follow, and «إعادة التوليد» asks the same question again', async () => {
    const s = serve();
    const dialog = await openPanel();
    await ask(dialog, 'س');
    await within(dialog).findByText(LINE_2);
    const follow = within(dialog).getByRole('group', { name: 'أسئلة للمتابعة' });
    expect(within(follow).getAllByRole('button')).toHaveLength(2);
    fireEvent.click(within(dialog).getByRole('button', { name: 'إعادة التوليد' }));
    await waitFor(() => expect(s.of('POST', '/v1/ask')).toHaveLength(2));
    expect(s.of('POST', '/v1/ask')[1]?.body).toEqual({ question: 'س', range: '7d' });
  });

  it('a reply with three lines is not shown: «تعذّر التحليل اليوم»', async () => {
    serve({ 'POST /v1/ask': () => json(grounded({ lines: ['أ', 'ب', 'ج'] })) });
    const dialog = await openPanel();
    await ask(dialog, 'س');
    expect(await within(dialog).findByText('تعذّر التحليل اليوم')).toBeTruthy();
    expect(within(dialog).queryByText('ب')).toBeNull();
  });

  it('with ai_lines 1 a reply of two lines is not shown', async () => {
    serve({ 'GET /v1/settings': () => json(settings({ ai_lines: 1 })) });
    const dialog = await openPanel();
    await ask(dialog, 'س');
    expect(await within(dialog).findByText('تعذّر التحليل اليوم')).toBeTruthy();
  });

  it('the out-of-scope line is a plain reply, not an error', async () => {
    const line = 'هذا خارج نطاق المتابعة اليومية، والمختص هو المرجع المناسب.';
    serve({ 'POST /v1/ask': () => json(grounded({ lines: [line], source_ids: [], cards: [], days: [] })) });
    const dialog = await openPanel();
    await ask(dialog, 'س');
    expect(await within(dialog).findByText(line)).toBeTruthy();
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  it('phase A writes nothing (D-171 #4): no «حفظ في الذاكرة» under an answer, and nothing posted to the memory', async () => {
    const s = serve();
    const dialog = await openPanel();
    await ask(dialog, 'س');
    await within(dialog).findByText(LINE_2);
    expect(within(dialog).queryByRole('button', { name: 'حفظ في الذاكرة' })).toBeNull();
    expect(s.of('POST', '/v1/ai/memory')).toHaveLength(0);
  });
});

describe('the privacy line and the quota', () => {
  it('the privacy line is always there, and names the provider the question goes to', async () => {
    serve();
    const dialog = await openPanel();
    await waitFor(() => expect(within(dialog).getByText(/قد يخطئ المساعد/).textContent).toContain('إلى Anthropic'));
    expect(within(dialog).getByText(/قد يخطئ المساعد/).textContent).toContain('تُراجَع التفاصيل قبل الاعتماد');
  });

  it('it says all that goes with a question: the data of the range and the memory, never «only the range»', async () => {
    serve();
    const dialog = await openPanel();
    const line = (): string => within(dialog).getByText(/قد يخطئ المساعد/).textContent ?? '';
    await waitFor(() => expect(line()).toContain('إلى Anthropic'));
    expect(line()).toContain('بيانات النطاق المختار');
    expect(line()).toContain('العدسات والملاحظات المفعّلة في الذاكرة');
    expect(line()).not.toContain('فقط');
    // the consent here does not send «رسالتي» and «رؤيتي»: the line does not claim it
    expect(line()).not.toContain('رسالتي');
  });

  it('with «رسالتي» and «رؤيتي» in the consent, the line names them too', async () => {
    serve({ 'GET /v1/ai/consent': () => json(consent({ granted: true, personal_text: true })) });
    const dialog = await openPanel();
    await waitFor(() => expect(within(dialog).getByText(/قد يخطئ المساعد/).textContent).toContain('«رسالتي» و«رؤيتي»'));
  });

  it('a consent given in the dialog with «رسالتي» on is read again: the line then names them', async () => {
    let state = consent();
    serve({
      'POST /v1/ask': () => (state.granted ? json(grounded()) : consentRequired()),
      'GET /v1/ai/consent': () => json(state),
      'PUT /v1/ai/consent': () => {
        state = consent({ granted: true, personal_text: true });
        return json(state);
      },
    });
    const dialog = await openPanel();
    await ask(dialog, 'س');
    const consentDialog = await screen.findByRole('dialog', { name: /Anthropic/ });
    fireEvent.click(within(consentDialog).getByRole('checkbox', { name: /رسالتي/ }));
    fireEvent.click(within(consentDialog).getByRole('button', { name: 'موافقة' }));
    await within(dialog).findByText(LINE_2);
    await waitFor(() => expect(within(dialog).getByText(/قد يخطئ المساعد/).textContent).toContain('«رسالتي» و«رؤيتي»'));
  });

  it('an older consent reading that lands late never undoes a newer consent: the grant and the latest reading win', async () => {
    // review round 2: the reading of the opening is slow; meanwhile the dialog grants the consent with «رسالتي» and
    // «رؤيتي»; then the old reading (before the grant) arrives and must not drop the names the next question sends
    let state = consent();
    let release: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => (release = resolve));
    let gateNext = false;
    serve({
      'POST /v1/ask': () => (state.granted ? json(grounded()) : consentRequired()),
      'GET /v1/ai/consent': () => {
        if (gateNext) {
          gateNext = false;
          const before = state;
          return slow.then(() => json(before));
        }
        return json(state);
      },
      'PUT /v1/ai/consent': () => {
        state = consent({ granted: true, personal_text: true });
        return json(state);
      },
    });
    render(<App />);
    const button = await screen.findByRole('button', { name: 'سؤال' });
    gateNext = true; // the reading of the opening is the slow one
    fireEvent.click(button);
    const dialog = await screen.findByRole('dialog', { name: DIALOG });
    await within(dialog).findByLabelText('السؤال');
    await waitFor(() => expect(gateNext).toBe(false));
    await ask(dialog, 'س');
    const consentDialog = await screen.findByRole('dialog', { name: /Anthropic/ });
    fireEvent.click(within(consentDialog).getByRole('checkbox', { name: /رسالتي/ }));
    fireEvent.click(within(consentDialog).getByRole('button', { name: 'موافقة' }));
    await within(dialog).findByText(LINE_2);
    const line = (): string => within(dialog).getByText(/قد يخطئ المساعد/).textContent ?? '';
    await waitFor(() => expect(line()).toContain('«رسالتي» و«رؤيتي»'));
    await act(async () => {
      release();
      await slow;
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(line()).toContain('«رسالتي» و«رؤيتي»');
  });

  it('a consent changed while the panel was closed (the settings, another tab) is read again when it opens', async () => {
    let state = consent({ granted: true });
    serve({ 'GET /v1/ai/consent': () => json(state) });
    const dialog = await openPanel();
    await waitFor(() => expect(within(dialog).getByText(/قد يخطئ المساعد/).textContent).toContain('إلى Anthropic'));
    expect(within(dialog).getByText(/قد يخطئ المساعد/).textContent).not.toContain('رسالتي');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    state = consent({ granted: true, personal_text: true });
    fireEvent.click(screen.getByRole('button', { name: 'سؤال' }));
    const again = await screen.findByRole('dialog', { name: DIALOG });
    await waitFor(() => expect(within(again).getByText(/قد يخطئ المساعد/).textContent).toContain('«رسالتي» و«رؤيتي»'));
  });

  it('the line links to the AI settings, and from the panel the link closes it before going there', async () => {
    serve();
    const dialog = await openPanel();
    const link = within(dialog).getByRole('link', { name: 'إعدادات الذكاء' });
    expect(link.getAttribute('href')).toBe('/settings?section=ai');
    fireEvent.click(link);
    await waitFor(() => expect(location.pathname).toBe('/settings'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: DIALOG })).toBeNull());
  });

  it('an account that is not the owner sees its daily quota', async () => {
    serve({ 'GET /v1/me': me(false) });
    const dialog = await openPanel();
    expect(await within(dialog).findByText('3 طلبات في اليوم لهذا الحساب، ويتجدد الرصيد عند منتصف الليل.')).toBeTruthy();
  });

  it("the owner's account has no quota line", async () => {
    const s = serve({ 'GET /v1/me': me(true) });
    const dialog = await openPanel();
    await waitFor(() => expect(s.of('GET', '/v1/me').length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(within(dialog).queryByText(/طلبات في اليوم/)).toBeNull();
  });
});

describe('the states of a reply', () => {
  it('loading: busy while the provider answers', async () => {
    let release: (r: Response) => void = () => undefined;
    serve({ 'POST /v1/ask': () => new Promise<Response>((resolve) => (release = resolve)) });
    const dialog = await openPanel();
    await ask(dialog, 'س');
    const busy = await within(dialog).findByText('جارٍ القراءة من العادات والأهداف والأيام المسجّلة');
    expect(busy.closest('[aria-busy="true"]')).toBeTruthy();
    expect((within(dialog).getByRole('button', { name: 'إرسال' }) as HTMLButtonElement).disabled).toBe(true);
    release(json(grounded()));
    await within(dialog).findByText(LINE_2);
    expect(within(dialog).queryByText('جارٍ القراءة من العادات والأهداف والأيام المسجّلة')).toBeNull();
  });

  it('a 503 for an account that is not the owner is a calm «المساعد غير متاح», never the raw error', async () => {
    serve({ 'GET /v1/me': me(false), 'POST /v1/ask': () => coded(503, 'الخدمة الذكية غير مفعّلة', 'ai_not_configured') });
    const dialog = await openPanel();
    await ask(dialog, 'س');
    expect(await within(dialog).findByRole('heading', { name: 'المساعد غير متاح' })).toBeTruthy();
    expect(dialog.textContent).toContain('وباقي «يومي» يعمل كالمعتاد');
    expect(dialog.textContent).not.toContain('503');
    expect(dialog.textContent).not.toContain('الخدمة الذكية غير مفعّلة');
    const closed = within(dialog).getByRole('heading', { name: 'المساعد غير متاح' }).closest('.ask-closed') as HTMLElement;
    expect(within(closed).getByRole('link', { name: 'إعدادات الذكاء' }).getAttribute('href')).toBe('/settings?section=ai');
    expect((within(dialog).getByLabelText('السؤال') as HTMLTextAreaElement).disabled).toBe(true);
  });

  it('«إعدادات الذكاء» of the calm state closes the panel before it goes to the settings', async () => {
    serve({ 'GET /v1/me': me(false), 'POST /v1/ask': () => coded(503, 'الخدمة الذكية غير مفعّلة', 'ai_not_configured') });
    const dialog = await openPanel();
    await ask(dialog, 'س');
    const closed = (await within(dialog).findByRole('heading', { name: 'المساعد غير متاح' })).closest('.ask-closed') as HTMLElement;
    fireEvent.click(within(closed).getByRole('link', { name: 'إعدادات الذكاء' }));
    await waitFor(() => expect(location.pathname).toBe('/settings'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: DIALOG })).toBeNull());
  });

  it('the same 503 for the owner says what the server said, with «إعادة المحاولة»', async () => {
    let n = 0;
    const s = serve({
      'GET /v1/me': me(true),
      'POST /v1/ask': () => (++n === 1 ? coded(503, 'الخدمة الذكية غير مفعّلة', 'ai_not_configured') : json(grounded())),
    });
    const dialog = await openPanel();
    await waitFor(() => expect(s.of('GET', '/v1/me').length).toBeGreaterThan(0));
    await ask(dialog, 'س');
    expect(await within(dialog).findByText('الخدمة الذكية غير مفعّلة')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'إعادة المحاولة' }));
    expect(await within(dialog).findByText(LINE_2)).toBeTruthy();
  });

  it('the service-wide daily ceiling (503 ai_global_limit) shows the text of the server and no retry', async () => {
    const text = 'بلغت الخدمة الذكية حدّها اليومي؛ يمكن المحاولة بعد منتصف الليل بتوقيت غرينتش.';
    serve({ 'GET /v1/me': me(false), 'POST /v1/ask': () => coded(503, text, 'ai_global_limit') });
    const dialog = await openPanel();
    await ask(dialog, 'س');
    expect(await within(dialog).findByText(text)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'إعادة المحاولة' })).toBeNull();
  });

  it('a 429 of the AI meter shows the exact text of the server and no «إعادة المحاولة»', async () => {
    serve({ 'POST /v1/ask': () => coded(429, QUOTA, 'ai_quota_exceeded') });
    const dialog = await openPanel();
    await ask(dialog, 'س');
    expect(await within(dialog).findByText(QUOTA)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'إعادة المحاولة' })).toBeNull();
  });

  it('the minute guard (ai_rate_limited) is shown the same way', async () => {
    serve({ 'POST /v1/ask': () => coded(429, RATE, 'ai_rate_limited') });
    const dialog = await openPanel();
    await ask(dialog, 'س');
    expect(await within(dialog).findByText(RATE)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'إعادة المحاولة' })).toBeNull();
  });

  it("the edge's own 429 (a plain-text body, no code) stays «unavailable» with its retry button", async () => {
    serve({ 'POST /v1/ask': () => new Response('Too Many Requests', { status: 429, headers: { 'Content-Type': 'text/plain' } }) });
    const dialog = await openPanel();
    await ask(dialog, 'س');
    expect(await within(dialog).findByText('تعذّر التحليل اليوم')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'إعادة المحاولة' })).toBeTruthy();
  });

  it('offline: «يحتاج اتصالاً»', async () => {
    serve({ 'POST /v1/ask': () => Promise.reject(new TypeError('Failed to fetch')) });
    const dialog = await openPanel();
    await ask(dialog, 'س');
    expect(await within(dialog).findByText('يحتاج اتصالاً')).toBeTruthy();
  });

  it('offline from the start: nothing is sent', async () => {
    const s = serve();
    const dialog = await openPanel();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await ask(dialog, 'س');
    expect(await within(dialog).findByText('يحتاج اتصالاً')).toBeTruthy();
    expect(s.of('POST', '/v1/ask')).toHaveLength(0);
  });

  it('without the consent the dialog opens, and «موافقة» asks again', async () => {
    let granted = false;
    const s = serve({
      'POST /v1/ask': () => (granted ? json(grounded()) : consentRequired()),
      'GET /v1/ai/consent': () => json(consent()),
      'PUT /v1/ai/consent': () => {
        granted = true;
        return json(consent({ granted: true }));
      },
    });
    const dialog = await openPanel();
    await ask(dialog, 'س');
    const consentDialog = await screen.findByRole('dialog', { name: /Anthropic/ });
    fireEvent.click(within(consentDialog).getByRole('button', { name: 'موافقة' }));
    expect(await screen.findByText(LINE_2)).toBeTruthy();
    expect(s.of('POST', '/v1/ask')).toHaveLength(2);
  });

  it('«ليس الآن» leaves the reply saying the AI is stopped until the consent', async () => {
    const s = serve({ 'POST /v1/ask': () => consentRequired(), 'GET /v1/ai/consent': () => json(consent()) });
    const dialog = await openPanel();
    await ask(dialog, 'س');
    const consentDialog = await screen.findByRole('dialog', { name: /Anthropic/ });
    await within(consentDialog).findAllByText(/Anthropic/);
    fireEvent.click(within(consentDialog).getByRole('button', { name: 'ليس الآن' }));
    expect(await screen.findByText('الذكاء الاصطناعي متوقف حتى الموافقة')).toBeTruthy();
    expect(s.of('PUT', '/v1/ai/consent')).toHaveLength(0);
  });
});
