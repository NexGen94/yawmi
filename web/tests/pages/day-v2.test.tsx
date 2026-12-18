// @vitest-environment happy-dom
// V2-P5 (notes 2أ, 2ج): the morning and the evening are one page each. The morning: the planning step (late
// first, then «بدء اليوم»), the priorities, enthusiasm on five points, gratitude in one to three lines with
// «سطر آخر», and the free text folded. The evening adds «نقل المهام المفتوحة إلى الغد».
import 'fake-indexeddb/auto';

import { act, fireEvent, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { scopeTicket } from '../../src/data/cache';
import { saveRitual } from '../../src/pages/day/ritual';
import { closeDb, openDb } from '../../src/sync/outbox';
import { pollTimeouts } from '../../src/tasks/useTasks';
import { serverTask } from '../tasks/fixtures';
import { click, DAY, entry, NOW, offline, openDay, pendingOf, stubApi, stubEvening, type } from './day-helpers';

vi.mock('../../src/sync/outbox', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/sync/outbox')>();
  return { ...original, scheduleFlush: vi.fn() };
});

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function queueMoved(): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new Event('online'));
  });
}

async function refuse(id: string): Promise<void> {
  const db = await openDb();
  const events = (await db.getAll('outbox')).filter((e) => e.id === id);
  const tx = db.transaction(['outbox', 'quarantine'], 'readwrite');
  const errors = [{ loc: ['body', 'events', 0, 'payload', 'answers', 'enthusiasm'], type: 'string_too_long', msg: 'too long' }];
  for (const event of events) {
    void tx.objectStore('quarantine').put({ ...event, errors, quarantined_at: new Date().toISOString() });
    void tx.objectStore('outbox').delete(event.id);
  }
  await tx.done;
  await queueMoved();
}

const scale = (): HTMLElement => screen.getByRole('radiogroup', { name: 'الحماس' });
const radio = (name: string): HTMLElement => within(scale()).getByRole('radio', { name });
const answersOf = async (): Promise<Record<string, unknown>> => {
  const [event] = await pendingOf('journal_saved');
  return (event?.payload as { answers: Record<string, unknown> }).answers;
};

async function openMorning(data: Parameters<typeof stubApi>[0] = {}) {
  stubApi(data);
  const view = await openDay('/day/morning');
  await screen.findByRole('button', { name: 'حفظ الصباح' });
  return view;
}

describe('the morning is one page (2أ)', () => {
  it('has no steps: the priorities, the enthusiasm, the gratitude and the folded free text are all on it', async () => {
    await openMorning();
    expect(screen.getByRole('heading', { name: 'الأولويات' })).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: 'الحماس' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'الامتنان' })).toBeTruthy();
    expect(screen.queryByText(/الخطوة|خطوات/)).toBeNull();
    const details = screen.getByLabelText('اليومية').closest('details');
    expect(details).not.toBeNull();
    expect(details?.open).toBe(false);
  });

  it('saves a level of enthusiasm as its word, gratitude lines added with «سطر آخر», and the free text', async () => {
    await openMorning();
    type('الأولوية 1', 'مراجعة الفصل');
    fireEvent.click(radio('عالٍ'));
    type('الامتنان 1', 'الصحة');
    click('سطر آخر');
    click('سطر آخر');
    type('الامتنان 3', 'القهوة');
    type('اليومية', 'يوم هادئ');
    click('حفظ الصباح');
    await waitFor(async () => expect(await pendingOf('journal_saved')).toHaveLength(1));
    const answers = await answersOf();
    expect(answers.enthusiasm).toBe('عالٍ');
    expect(answers.gratitude).toEqual(['الصحة', 'القهوة']);
    expect(answers.note).toBe('يوم هادئ');
    // waiting on the device, with «تراجع», until the server has it
    expect(await screen.findByText('حُفظ على الجهاز · لم يُرسل بعد')).toBeTruthy();
  });

  it('saves no enthusiasm when no point is chosen, and «مسح الاختيار» takes a point back', async () => {
    await openMorning();
    expect(screen.getByText('الحماس: لم يُحدَّد، ولن يُسجَّل')).toBeTruthy();
    fireEvent.click(radio('متوسط'));
    expect(radio('متوسط').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('الحماس: متوسط، 3 من 5')).toBeTruthy();
    click('مسح الاختيار');
    expect(radio('متوسط').getAttribute('aria-checked')).toBe('false');
    click('حفظ الصباح');
    await waitFor(async () => expect(await pendingOf('journal_saved')).toHaveLength(1));
    expect((await answersOf()).enthusiasm).toBeNull();
  });

  it('the scale is one tab stop and moves with the arrows the way the page reads (left is higher)', async () => {
    await openMorning();
    const radios = within(scale()).getAllByRole('radio');
    expect(radios).toHaveLength(5);
    expect(radios.map((r) => r.getAttribute('tabindex'))).toEqual(['0', '-1', '-1', '-1', '-1']);
    fireEvent.keyDown(radios[0] as HTMLElement, { key: 'ArrowLeft' });
    expect(radio('منخفض جداً').getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(radio('منخفض جداً'), { key: 'ArrowLeft' });
    expect(radio('منخفض').getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(radio('منخفض'), { key: 'ArrowRight' });
    expect(radio('منخفض جداً').getAttribute('aria-checked')).toBe('true');
    // V3-11 (D-171, D-183): a choice group answers no Home and no End (was: End chose «عالٍ جداً», Home «منخفض جداً»)
    expect(fireEvent.keyDown(radio('منخفض جداً'), { key: 'End' }), 'End is left to the browser').toBe(true);
    expect(fireEvent.keyDown(radio('منخفض جداً'), { key: 'Home' }), 'Home is left to the browser').toBe(true);
    expect(radio('منخفض جداً').getAttribute('aria-checked')).toBe('true');
    expect(radio('منخفض جداً').getAttribute('tabindex')).toBe('0');
  });

  // V3-05 (plan 3.2): a new morning shows its three lines at once. Replaced «gratitude starts with one line, adds
  // up to three, says when full, and a line can be removed»: the start is three lines, the rest is the same.
  it('gratitude starts with three lines, says the limit, and a line can be removed and added back', async () => {
    await openMorning();
    expect(screen.getAllByLabelText(/^الامتنان \d$/)).toHaveLength(3);
    for (const field of screen.getAllByLabelText(/^الامتنان \d$/)) expect(field.getAttribute('maxlength')).toBe('200');
    expect(screen.getByText('اكتمل الحد: ثلاثة أسطر')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'سطر آخر' }) as HTMLButtonElement).disabled).toBe(true);
    type('الامتنان 2', 'ب');
    type('الامتنان 3', 'ج');
    click('حذف سطر الامتنان 2');
    const left = screen.getAllByLabelText(/^الامتنان \d$/) as HTMLInputElement[];
    expect(left.map((f) => f.value)).toEqual(['', 'ج']);
    expect(screen.getByText('2 من 3')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'حذف سطر الامتنان 1' })).toBeNull();
    click('سطر آخر');
    expect(screen.getAllByLabelText(/^الامتنان \d$/)).toHaveLength(3);
  });

  it('reads a saved morning back: the level, every gratitude line, and the free text open', async () => {
    await openMorning({
      journal: [entry(DAY, 'morning', { priorities: [], enthusiasm: 'منخفض', gratitude: ['أ', 'ب'], note: 'نص محفوظ' })],
    });
    await waitFor(() => expect(radio('منخفض').getAttribute('aria-checked')).toBe('true'));
    expect((screen.getAllByLabelText(/^الامتنان \d$/) as HTMLInputElement[]).map((f) => f.value)).toEqual(['أ', 'ب']);
    expect(screen.getByLabelText('اليومية').closest('details')?.open).toBe(true);
  });

  it('a free line of enthusiasm of before is shown and kept, until a point replaces it', async () => {
    await openMorning({ journal: [entry(DAY, 'morning', { priorities: [], enthusiasm: 'جلسة تركيز طويلة' })] });
    expect(await screen.findByText('جلسة تركيز طويلة')).toBeTruthy();
    click('حفظ الصباح');
    await waitFor(async () => expect(await pendingOf('journal_saved')).toHaveLength(1));
    expect((await answersOf()).enthusiasm).toBe('جلسة تركيز طويلة');
  });

  it('a point chosen over that line replaces it', async () => {
    await openMorning({ journal: [entry(DAY, 'morning', { priorities: [], enthusiasm: 'جلسة تركيز طويلة' })] });
    await screen.findByText('جلسة تركيز طويلة');
    fireEvent.click(radio('عالٍ جداً'));
    click('حفظ الصباح');
    await waitFor(async () => expect(await pendingOf('journal_saved')).toHaveLength(1));
    expect((await answersOf()).enthusiasm).toBe('عالٍ جداً');
  });

  it('a refused save says so and keeps the chosen point and the lines in the draft for the next visit', async () => {
    const view = await openMorning();
    fireEvent.click(radio('متوسط'));
    type('الامتنان 1', 'الصحة');
    click('سطر آخر');
    type('الامتنان 2', 'النوم');
    click('حفظ الصباح');
    await waitFor(async () => expect(await pendingOf('journal_saved')).toHaveLength(1));
    const [event] = await pendingOf('journal_saved');
    await refuse(event?.id ?? '');
    expect((await screen.findByRole('alert')).textContent).toContain('تعذّر الحفظ');
    view.unmount();

    await openMorning();
    expect(radio('متوسط').getAttribute('aria-checked')).toBe('true');
    expect((screen.getAllByLabelText(/^الامتنان \d$/) as HTMLInputElement[]).map((f) => f.value)).toEqual(['الصحة', 'النوم']);
  });

  it('saves offline on the device, from the saved copy', async () => {
    const first = await openMorning();
    first.unmount();
    stubApi({}, { today: offline, journal: offline, mood: offline });
    await openDay('/day/morning');
    await screen.findByText('نسخة محفوظة · بلا اتصال');
    fireEvent.click(radio('منخفض'));
    click('حفظ الصباح');
    expect(await screen.findByText('حُفظ على الجهاز · لم يُرسل بعد')).toBeTruthy();
    expect((await answersOf()).enthusiasm).toBe('منخفض');
  });

  it('a draft of before (three gratitude fields, no level) still opens', async () => {
    localStorage.clear();
    const { writeDraft } = await import('../../src/pages/day/draft');
    const slot = { title: '', source_id: null, goal_ref: null, mode: 'own' };
    writeDraft(DAY, 'morning', { slots: [slot, slot, slot], planned: null, enthusiasm: '', gratitude: ['أ', '', 'ج'], note: '' });
    await openMorning();
    expect((screen.getAllByLabelText(/^الامتنان \d$/) as HTMLInputElement[]).map((f) => f.value)).toEqual(['أ', '', 'ج']);
    expect(within(scale()).getAllByRole('radio').every((r) => r.getAttribute('aria-checked') === 'false')).toBe(true);
  });
});

describe('the planning step of the morning (2ج)', () => {
  const LATE = serverTask({ n: 1, title: 'تقرير متأخر', due_day: '2026-11-08' });
  const TODAY_A = serverTask({ n: 2, title: 'شراء هدية', due_day: DAY, goal_ref: 'G-00000001' });
  const TODAY_B = serverTask({ n: 3, title: 'ب'.repeat(150), due_day: DAY });
  const LATER = serverTask({ n: 4, title: 'لاحقاً', due_day: '2026-11-12' });

  it('lists the late tasks first, then those due today (chosen), and no other task', async () => {
    await openMorning({ tasks: [LATER, TODAY_A, LATE, TODAY_B] });
    const step = (await screen.findByRole('heading', { name: 'مهام اليوم' })).closest('section') as HTMLElement;
    const groups = within(step).getAllByRole('group');
    expect(groups.map((g) => g.querySelector('legend')?.textContent)).toEqual(['متأخرة', 'مستحقة اليوم']);
    expect(within(groups[0] as HTMLElement).getByRole('checkbox', { name: /تقرير متأخر/ })).toBeTruthy();
    const boxes = within(step).getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual([false, true, true]);
    expect(within(step).queryByText('لاحقاً')).toBeNull();
    expect(within(step).getByText('المختار: 2')).toBeTruthy();
  });

  it('«بدء اليوم» puts the chosen tasks into the free priority slots, cut to their length, and folds', async () => {
    await openMorning({ tasks: [TODAY_A, LATE, TODAY_B] });
    await screen.findByRole('heading', { name: 'مهام اليوم' });
    type('الأولوية 1', 'أولويتي');
    fireEvent.click(screen.getByRole('checkbox', { name: /تقرير متأخر/ }));
    click('بدء اليوم');
    expect(await screen.findByRole('heading', { name: 'بدأ اليوم' })).toBeTruthy();
    expect(screen.getByText(/3 مختارة · انتقل إلى الأولويات: 2/)).toBeTruthy();
    expect((screen.getByLabelText('الأولوية 1') as HTMLInputElement).value).toBe('أولويتي');
    expect((screen.getByLabelText('الأولوية 2') as HTMLInputElement).value).toBe('تقرير متأخر');
    expect((screen.getByLabelText('الأولوية 3') as HTMLInputElement).value).toBe('شراء هدية');

    click('حفظ الصباح');
    await waitFor(async () => expect(await pendingOf('journal_saved')).toHaveLength(1));
    const priorities = (await answersOf()).priorities as { title: string }[];
    expect(priorities.map((p) => p.title)).toEqual(['أولويتي', 'تقرير متأخر', 'شراء هدية']);
  });

  it('«بدء اليوم» again after «تعديل الاختيار» does not put a task that is already a priority in twice (S3)', async () => {
    await openMorning({ tasks: [TODAY_A, LATE] });
    await screen.findByRole('heading', { name: 'مهام اليوم' });
    click('بدء اليوم');
    await screen.findByRole('heading', { name: 'بدأ اليوم' });
    click('تعديل الاختيار');
    fireEvent.click(await screen.findByRole('checkbox', { name: /تقرير متأخر/ }));
    click('بدء اليوم');
    await screen.findByRole('heading', { name: 'بدأ اليوم' });
    const values = (screen.getAllByLabelText(/^الأولوية \d$/) as HTMLInputElement[]).map((f) => f.value);
    expect(values).toEqual(['شراء هدية', 'تقرير متأخر', '']);
    expect(screen.getByText(/2 مختارة · انتقل إلى الأولويات: 1/)).toBeTruthy();
  });

  it('the focus follows the step when it folds and opens, so it is not lost with the button pressed (S4)', async () => {
    await openMorning({ tasks: [TODAY_A, LATE] });
    await screen.findByRole('heading', { name: 'مهام اليوم' });
    click('بدء اليوم');
    const folded = await screen.findByRole('heading', { name: 'بدأ اليوم' });
    await waitFor(() => expect(document.activeElement).toBe(folded));
    click('تعديل الاختيار');
    const open = await screen.findByRole('heading', { name: 'مهام اليوم' });
    await waitFor(() => expect(document.activeElement).toBe(open));
  });

  it('while the tasks are read, the step holds its place with a quiet note', async () => {
    const waiting: ((r: Response) => void)[] = [];
    const release = (make: () => Response) => waiting.splice(0).forEach((r) => r(make()));
    stubApi({}, { tasks: () => new Promise<Response>((r) => waiting.push(r)) });
    await openDay('/day/morning');
    await screen.findByRole('button', { name: 'حفظ الصباح' });
    expect(await screen.findByText('جارٍ قراءة مهام اليوم…')).toBeTruthy();
    await waitFor(() => expect(waiting.length).toBeGreaterThan(0));
    release(() => new Response(JSON.stringify({ items: [TODAY_A] }), { status: 200, headers: { 'content-type': 'application/json' } }));
    await screen.findByRole('heading', { name: 'مهام اليوم' });
    expect(screen.queryByText('جارٍ قراءة مهام اليوم…')).toBeNull();
  });

  it('tasks that cannot be read say so, in place of the step', async () => {
    stubApi({}, { tasks: () => Promise.resolve(new Response('{}', { status: 500 })) });
    await openDay('/day/morning');
    expect(await screen.findByText('تعذّرت قراءة المهام، فلا قائمة لمهام اليوم الآن.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'مهام اليوم' })).toBeNull();
  });

  it('the planning step keeps the page to one prominent action: «حفظ الصباح»', async () => {
    const view = await openMorning({ tasks: [TODAY_A, LATE] });
    await screen.findByRole('heading', { name: 'مهام اليوم' });
    const primaries = [...view.container.querySelectorAll('.btn-primary')].map((b) => b.textContent?.trim());
    expect(primaries).toEqual(['حفظ الصباح']);
  });

  it('a task title longer than a priority is cut so the morning is not refused', async () => {
    await openMorning({ tasks: [TODAY_B] });
    await screen.findByRole('heading', { name: 'مهام اليوم' });
    click('بدء اليوم');
    await screen.findByRole('heading', { name: 'بدأ اليوم' });
    expect([...(screen.getByLabelText('الأولوية 1') as HTMLInputElement).value]).toHaveLength(120);
  });

  it('«تعديل الاختيار» opens the step again, and the step stays started on the next visit', async () => {
    const view = await openMorning({ tasks: [TODAY_A] });
    await screen.findByRole('heading', { name: 'مهام اليوم' });
    click('بدء اليوم');
    await screen.findByRole('heading', { name: 'بدأ اليوم' });
    view.unmount();

    await openMorning({ tasks: [TODAY_A] });
    expect(await screen.findByRole('heading', { name: 'بدأ اليوم' })).toBeTruthy();
    click('تعديل الاختيار');
    expect(await screen.findByRole('heading', { name: 'مهام اليوم' })).toBeTruthy();
  });

  it('shows no step when there is no open task for the day, or the tasks cannot be read', async () => {
    await openMorning({ tasks: [LATER] });
    expect(screen.queryByRole('heading', { name: 'مهام اليوم' })).toBeNull();
  });
});

describe('the evening: moving the open tasks to tomorrow (2أ)', () => {
  const OPEN = serverTask({ n: 11, title: 'إرسال الملف', due_day: DAY, goal_ref: 'G-00000002', note: 'قبل الظهر' });
  const LATE = serverTask({ n: 12, title: 'ترتيب المكتب', due_day: '2026-11-07' });
  const DONE = serverTask({ n: 13, title: 'منجزة', due_day: DAY, done_at: '2026-11-10T06:00:00Z' });

  it('lists the open tasks of the day and before, each to move when the day is closed', async () => {
    stubEvening({ tasks: [OPEN, LATE, DONE] });
    await openDay('/day/evening');
    const list = (await screen.findByRole('heading', { name: 'المهام المفتوحة' })).closest('section') as HTMLElement;
    const buttons = within(list).getAllByRole('button', { name: /^نقل للغد: / });
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['نقل للغد: ترتيب المكتب', 'نقل للغد: إرسال الملف']);
    expect(within(list).queryByText('منجزة')).toBeNull();
  });

  it('closing the day queues the moved tasks with tomorrow and their whole state; «تراجع» takes them back', async () => {
    stubEvening({ tasks: [OPEN, LATE] });
    await openDay('/day/evening');
    await screen.findByRole('heading', { name: 'المهام المفتوحة' });
    const move = screen.getByRole('button', { name: 'نقل للغد: إرسال الملف' });
    fireEvent.click(move);
    expect(move.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('تُنقل إلى الغد عند إغلاق اليوم: 1')).toBeTruthy();
    click('إغلاق اليوم');
    await waitFor(async () => expect(await pendingOf('task_saved')).toHaveLength(1));
    const [saved] = await pendingOf('task_saved');
    expect(saved?.payload).toEqual({
      task_id: OPEN.id,
      title: 'إرسال الملف',
      goal_ref: 'G-00000002',
      due_day: '2026-11-11',
      note: 'قبل الظهر',
      due_time: null,
      alert_minutes: [],
      done: false,
      archived: false,
    });
    expect(await pendingOf('journal_saved')).toHaveLength(1);

    fireEvent.click(await screen.findByRole('button', { name: 'تراجع' }));
    await waitFor(async () => expect(await pendingOf('task_saved')).toHaveLength(0));
    expect(await pendingOf('journal_saved')).toHaveLength(0);
  });

  it('a task not chosen is not touched, and the choice can be taken back before closing', async () => {
    stubEvening({ tasks: [OPEN, LATE] });
    await openDay('/day/evening');
    await screen.findByRole('heading', { name: 'المهام المفتوحة' });
    const move = screen.getByRole('button', { name: 'نقل للغد: ترتيب المكتب' });
    fireEvent.click(move);
    fireEvent.click(move);
    expect(move.getAttribute('aria-pressed')).toBe('false');
    click('إغلاق اليوم');
    await waitFor(async () => expect(await pendingOf('journal_saved')).toHaveLength(1));
    expect(await pendingOf('task_saved')).toHaveLength(0);
  });

  it('a task the morning took as a priority is listed once, under the priorities, not again with the open tasks', async () => {
    const TAKEN = serverTask({ n: 14, title: 'مراجعة الفصل', due_day: DAY });
    stubEvening({ tasks: [OPEN, TAKEN] });
    await openDay('/day/evening');
    const list = (await screen.findByRole('heading', { name: 'المهام المفتوحة' })).closest('section') as HTMLElement;
    expect(within(list).queryByText('مراجعة الفصل')).toBeNull();
    expect(within(list).getAllByRole('button', { name: /^نقل للغد: / })).toHaveLength(1);
    expect(screen.getAllByText('مراجعة الفصل')).toHaveLength(1);
  });

  it('moving that priority to tomorrow moves its task too, and «تراجع» takes it back', async () => {
    const TAKEN = serverTask({ n: 14, title: 'مراجعة الفصل', due_day: DAY });
    stubEvening({ tasks: [OPEN, TAKEN] });
    await openDay('/day/evening');
    await screen.findByRole('heading', { name: 'المهام المفتوحة' });
    const priorities = screen.getByRole('heading', { name: 'أولويات الصباح' }).closest('section') as HTMLElement;
    fireEvent.click(within(priorities).getAllByRole('button', { name: 'نقل للغد' })[0] as HTMLElement);
    click('إغلاق اليوم');
    await waitFor(async () => expect(await pendingOf('task_saved')).toHaveLength(1));
    const [saved] = await pendingOf('task_saved');
    expect(saved?.payload).toMatchObject({ task_id: TAKEN.id, due_day: '2026-11-11' });
    fireEvent.click(await screen.findByRole('button', { name: 'تراجع' }));
    await waitFor(async () => expect(await pendingOf('task_saved')).toHaveLength(0));
  });

  it('of two open tasks of the priority\'s title, the one the morning picked is the priority; the other stays open (S2)', async () => {
    const EARLY = serverTask({ n: 15, title: 'مراجعة الفصل', due_day: '2026-11-08' });
    const PICKED = serverTask({ n: 16, title: 'مراجعة الفصل', due_day: DAY });
    await saveRitual({ day: DAY, started: true, picked: [PICKED.id], adopted: 1 }, scopeTicket());
    stubEvening({ tasks: [EARLY, PICKED] });
    await openDay('/day/evening');
    const list = (await screen.findByRole('heading', { name: 'المهام المفتوحة' })).closest('section') as HTMLElement;
    // the one left open is the earlier, late one (once the morning's choice is read)
    expect(await within(list).findByText(/^متأخرة/)).toBeTruthy();
    expect(within(list).getAllByRole('button', { name: /^نقل للغد: / })).toHaveLength(1);
    const priorities = screen.getByRole('heading', { name: 'أولويات الصباح' }).closest('section') as HTMLElement;
    fireEvent.click(within(priorities).getAllByRole('button', { name: 'نقل للغد' })[0] as HTMLElement);
    click('إغلاق اليوم');
    await waitFor(async () => expect(await pendingOf('task_saved')).toHaveLength(1));
    const [saved] = await pendingOf('task_saved');
    expect(saved?.payload).toMatchObject({ task_id: PICKED.id });
  });

  it('with no open task besides the priorities, the open tasks section is not shown', async () => {
    const TAKEN = serverTask({ n: 14, title: 'مراجعة الفصل', due_day: DAY });
    const { calls } = stubEvening({ tasks: [TAKEN] });
    await openDay('/day/evening');
    await screen.findByRole('button', { name: 'إغلاق اليوم' });
    await waitFor(() => expect(calls.some((u) => u.pathname === '/v1/tasks')).toBe(true));
    // the tasks are read: let the list they feed render before looking for it
    for (let i = 0; i < 5; i++) await act(() => Promise.resolve());
    expect(screen.queryByRole('heading', { name: 'المهام المفتوحة' })).toBeNull();
  });

  /** The evening read once, then the network gone: every later request fails as a lost connection does. */
  async function openEveningThenOffline(tasks: unknown[]) {
    const { fetchMock } = stubEvening({ tasks });
    await openDay('/day/evening');
    await screen.findByRole('heading', { name: 'المهام المفتوحة' });
    fetchMock.mockImplementation(async () => offline());
  }

  it('moving to tomorrow works offline: the closing queues the move on the device', async () => {
    await openEveningThenOffline([OPEN]);
    fireEvent.click(screen.getByRole('button', { name: 'نقل للغد: إرسال الملف' }));
    click('إغلاق اليوم');
    await waitFor(async () => expect(await pendingOf('task_saved')).toHaveLength(1));
    const [saved] = await pendingOf('task_saved');
    expect(saved?.payload).toMatchObject({ task_id: OPEN.id, due_day: '2026-11-11' });
  });

  it('«تراجع» offline takes the moves back with the closing, and the form opens again', async () => {
    const before = pollTimeouts.pendingMs;
    pollTimeouts.pendingMs = 20;
    try {
      await openEveningThenOffline([OPEN]);
      fireEvent.click(screen.getByRole('button', { name: 'نقل للغد: إرسال الملف' }));
      click('إغلاق اليوم');
      await waitFor(async () => expect(await pendingOf('task_saved')).toHaveLength(1));
      fireEvent.click(await screen.findByRole('button', { name: 'تراجع' }));
      await waitFor(async () => expect(await pendingOf('task_saved')).toHaveLength(0));
      expect(await pendingOf('journal_saved')).toHaveLength(0);
      expect(await screen.findByRole('button', { name: 'إغلاق اليوم' })).toBeTruthy();
      // that no reader of the tasks lays the taken-back move over them as sent: tests/tasks/use-tasks-takeback.test.tsx
    } finally {
      pollTimeouts.pendingMs = before;
    }
  });

  it('a move the server refuses says so, and the task is not counted as moved', async () => {
    stubEvening({ tasks: [OPEN] });
    await openDay('/day/evening');
    await screen.findByRole('heading', { name: 'المهام المفتوحة' });
    fireEvent.click(screen.getByRole('button', { name: 'نقل للغد: إرسال الملف' }));
    click('إغلاق اليوم');
    await waitFor(async () => expect(await pendingOf('task_saved')).toHaveLength(1));
    const [moved] = await pendingOf('task_saved');
    await refuse(moved?.id ?? '');
    expect((await screen.findByRole('alert')).textContent).toContain('تعذّر');
    expect(await pendingOf('task_saved')).toHaveLength(0);
  });

  // V3-05: gratitude is written in the morning only (plan 3.2 removes the evening's copy), so the evening has
  // no «الامتنان» heading at all. Was: «the morning priorities and the gratitude each appear once».
  it('the evening is one page too: the morning priorities appear once, and gratitude not at all', async () => {
    stubEvening({ tasks: [OPEN] });
    await openDay('/day/evening');
    await screen.findByRole('button', { name: 'إغلاق اليوم' });
    expect(screen.getAllByRole('heading', { name: 'أولويات الصباح' })).toHaveLength(1);
    expect(screen.queryAllByRole('heading', { name: 'الامتنان' })).toHaveLength(0);
    expect(screen.queryByText(/الخطوة|خطوات/)).toBeNull();
  });
});
