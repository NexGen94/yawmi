// @vitest-environment happy-dom
// V3-05 (plan 3.2): the evening in two columns. «كيف كان اليوم؟» with five line faces named in words, the
// feelings, the activities folded under a count, and «تسجيل المزاج»; «الإنجاز» with the day's win and the big
// goal; «إغلاق المهام والأولويات»; «في مثل هذا اليوم»; the folded journal; «دقيقة واحدة» at the foot; and a
// sticky bar with «إغلاق اليوم». The repeated parts are gone (gratitude, the three sliders), and what a saved
// evening holds of them is carried through every closing: hidden is not deleted.
import 'fake-indexeddb/auto';

import { fireEvent, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { closeDb } from '../../src/sync/outbox';
import { click, DAY, entry, evening, NOW, openDay, pendingOf, stubEvening } from './day-helpers';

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

async function openEvening(over: Parameters<typeof stubEvening>[0] = {}) {
  stubEvening(over);
  await openDay('/day/evening');
  await screen.findByRole('button', { name: 'إغلاق اليوم' });
}

const card = (name: string | RegExp): HTMLElement => screen.getByRole('region', { name });

describe('the evening in two columns', () => {
  it('the mood and the win on one side; the closing of tasks and priorities, the journal and «دقيقة واحدة» on the other', async () => {
    await openEvening();
    const cols = document.querySelectorAll('.day-cols > .day-col');
    expect(cols).toHaveLength(2);
    const [first, second] = [...cols] as [HTMLElement, HTMLElement];
    expect(within(first).getByRole('heading', { level: 2, name: 'كيف كان اليوم؟' })).toBeTruthy();
    expect(within(first).getByRole('heading', { level: 2, name: 'الإنجاز' })).toBeTruthy();
    expect(within(second).getByRole('heading', { level: 2, name: 'إغلاق المهام والأولويات' })).toBeTruthy();
    expect(within(second).getByRole('heading', { level: 2, name: 'اليومية' })).toBeTruthy();
    expect(within(second).getByRole('switch', { name: 'دقيقة واحدة' })).toBeTruthy();
    // the switch is the last control of the form, after the journal
    const journal = within(second).getByRole('heading', { level: 2, name: 'اليومية' });
    // eslint-disable-next-line no-bitwise
    expect(journal.compareDocumentPosition(within(second).getByRole('switch', { name: 'دقيقة واحدة' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('no gratitude lines and no sliders: they repeated the morning and the mood', async () => {
    await openEvening();
    expect(screen.queryAllByRole('slider')).toHaveLength(0);
    expect(screen.queryByLabelText('الامتنان 1')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'الامتنان' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'الحالة اليوم' })).toBeNull();
  });

  it('the mood is five line faces named in words, and a face logs its score', async () => {
    await openEvening();
    const group = screen.getByRole('radiogroup', { name: 'المزاج' });
    const faces = within(group).getAllByRole('radio');
    expect(faces.map((f) => f.textContent?.trim())).toEqual(['صعب', 'منخفض', 'متوسط', 'جيد', 'رائع']);
    for (const f of faces) expect(f.querySelector('svg')).not.toBeNull();
    fireEvent.click(within(group).getByRole('radio', { name: 'جيد' }));
    expect(within(group).getByRole('radio', { name: 'جيد' }).getAttribute('aria-checked')).toBe('true');
    click('تسجيل المزاج');
    await waitFor(async () => expect(await pendingOf('mood_logged')).toHaveLength(1));
    expect((await pendingOf('mood_logged'))[0]?.payload).toMatchObject({ day: DAY, score: 4 });
  });

  // GPT review r1 (minor): the arrows of a radio group wrap at its ends (WAI-ARIA radio group pattern)
  // V3-11 (D-171, D-183): a choice group answers no Home and no End (was: Home and End went to the first and the last)
  it('the arrows move between the faces and wrap at the ends; Home and End are not taken', async () => {
    await openEvening();
    const group = screen.getByRole('radiogroup', { name: 'المزاج' });
    const face = (word: string) => within(group).getByRole('radio', { name: word });
    const checked = () => within(group).getAllByRole('radio').find((f) => f.getAttribute('aria-checked') === 'true')?.textContent?.trim();
    fireEvent.click(face('رائع'));
    fireEvent.keyDown(face('رائع'), { key: 'ArrowLeft' });
    expect(checked()).toBe('صعب');
    fireEvent.keyDown(face('صعب'), { key: 'ArrowRight' });
    expect(checked()).toBe('رائع');
    fireEvent.keyDown(face('رائع'), { key: 'ArrowUp' });
    expect(checked()).toBe('جيد');
    expect(fireEvent.keyDown(face('جيد'), { key: 'Home' }), 'Home is left to the browser').toBe(true);
    expect(fireEvent.keyDown(face('جيد'), { key: 'End' }), 'End is left to the browser').toBe(true);
    expect(checked()).toBe('جيد');
    fireEvent.keyDown(face('جيد'), { key: 'ArrowLeft' });
    fireEvent.keyDown(face('رائع'), { key: 'ArrowLeft' });
    expect(checked()).toBe('صعب');
    fireEvent.keyDown(face('صعب'), { key: 'ArrowUp' });
    expect(checked()).toBe('رائع');
    fireEvent.keyDown(face('رائع'), { key: 'ArrowDown' });
    expect(checked()).toBe('صعب');
  });

  it('the activities are folded under «N من عادات اليوم المنجزة», and open to the chips', async () => {
    await openEvening();
    const mood = card('كيف كان اليوم؟');
    const summary = within(mood).getByText(/من عادات اليوم المنجزة/);
    // the two habits done today are the activities at first (an abstain habit's «done» never is one)
    expect(summary.textContent).toContain('الأنشطة · 2 من عادات اليوم المنجزة');
    const details = summary.closest('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(within(details).getByRole('button', { name: 'القراءة' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('«الإنجاز» names the big goal in words, not by a raw code', async () => {
    await openEvening({ goals: undefined });
    const win = card('الإنجاز');
    expect(within(win).getByLabelText('إنجاز اليوم')).toBeTruthy();
    expect(within(win).getByLabelText('الهدف الكبير').tagName).toBe('SELECT');
  });

  it('the sticky bar closes the day and says it saves the mood and feelings too', async () => {
    await openEvening();
    const dock = card('إغلاق اليوم');
    expect(within(dock).getByText('يحفظ المزاج والمشاعر أيضاً')).toBeTruthy();
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'المزاج' })).getByRole('radio', { name: 'رائع' }));
    fireEvent.click(within(dock).getByRole('button', { name: 'إغلاق اليوم' }));
    await waitFor(async () => expect(await pendingOf('journal_saved')).toHaveLength(1));
    expect((await pendingOf('mood_logged'))[0]?.payload).toMatchObject({ score: 5 });
  });
});

describe('what a saved evening holds of the removed parts is kept', () => {
  const saved = () =>
    entry(DAY, 'evening', {
      one_minute: false,
      priorities: [],
      calm: 7,
      distraction: 3,
      presence: 8,
      win: 'يوم طيب',
      win_outcome: null,
      learned: 'الصبر',
      gratitude: ['الصحة', 'الأهل'],
      note: null,
    });

  it('closing again sends the saved sliders, gratitude and learned text unchanged', async () => {
    await openDay_saved(saved());
    click('تعديل الإغلاق');
    await screen.findByRole('button', { name: 'إغلاق اليوم' });
    click('إغلاق اليوم');
    await waitFor(async () => expect(await pendingOf('journal_saved')).toHaveLength(1));
    expect((await pendingOf('journal_saved'))[0]?.payload).toMatchObject({
      answers: { calm: 7, distraction: 3, presence: 8, gratitude: ['الصحة', 'الأهل'], learned: 'الصبر', one_minute: false },
    });
  });

  it('a one-minute closing hides «تعلّمت» but still sends what was saved', async () => {
    await openDay_saved(saved());
    click('تعديل الإغلاق');
    await screen.findByRole('button', { name: 'إغلاق اليوم' });
    expect(screen.getByLabelText('تعلّمت')).toBeTruthy();
    click('دقيقة واحدة', 'switch');
    expect(screen.queryByLabelText('تعلّمت')).toBeNull();
    click('إغلاق اليوم');
    await waitFor(async () => expect(await pendingOf('journal_saved')).toHaveLength(1));
    expect((await pendingOf('journal_saved'))[0]?.payload).toMatchObject({
      answers: { calm: 7, distraction: 3, presence: 8, gratitude: ['الصحة', 'الأهل'], learned: 'الصبر', one_minute: true },
    });
  });

  // GPT review r1 (minor): an edit of a closed day saved goes back to the closed summary, with the focus on it
  it('closing again from «تعديل الإغلاق» folds back into the summary of the closed day', async () => {
    await openDay_saved(saved());
    click('تعديل الإغلاق');
    await screen.findByRole('button', { name: 'إغلاق اليوم' });
    fireEvent.input(screen.getByLabelText('إنجاز اليوم'), { target: { value: 'أنهيت المسودة' } });
    click('إغلاق اليوم');
    await waitFor(async () => expect(await pendingOf('journal_saved')).toHaveLength(1));
    const summary = await screen.findByRole('heading', { name: 'ما سُجّل اليوم' });
    expect(screen.queryByRole('button', { name: 'إغلاق اليوم' })).toBeNull();
    expect(screen.getByRole('button', { name: 'تعديل الإغلاق' })).toBeTruthy();
    // the summary says the edit, and the focus goes to it (the closing button went with the form)
    expect(within(summary.closest('section') as HTMLElement).getByText('أنهيت المسودة')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(summary));
  });

  it('the folded summary still lists the saved gratitude', async () => {
    await openDay_saved(saved());
    const closed = await screen.findByRole('heading', { name: 'ما سُجّل اليوم' });
    const list = closed.closest('section') as HTMLElement;
    expect(within(list).getByText('الصحة، الأهل')).toBeTruthy();
  });
});

async function openDay_saved(saved: ReturnType<typeof entry>) {
  stubEvening({ journal: [evening.morning, saved] });
  await openDay('/day/evening');
  await screen.findByRole('button', { name: 'تعديل الإغلاق' });
}
