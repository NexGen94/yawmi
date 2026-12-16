// @vitest-environment happy-dom
// SEC-7 R3 (the day page): an action that queues two events, or writes a draft after an `await`, is decided
// for one person. A change of person in this tab (a pairing, a confirmed switch) does not set `held`, so the
// second event, the draft write after the save, an undo's `onUndone`, a draft removal and a queue reading that
// feeds `reconcileDrafts` could all land under the next person with the first person's journal text.
import 'fake-indexeddb/auto';

import { act, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setAccessToken } from '../../src/api/auth';
import { writeDraft } from '../../src/pages/day/draft';
import { EveningForm } from '../../src/pages/day/EveningForm';
import { MorningForm } from '../../src/pages/day/MorningForm';
import { closeDb } from '../../src/sync/outbox';
import { setCurrentUser, syncScope, userDbName } from '../../src/sync/scope';
import { keysNamed, readNamed, seedNamed } from '../helpers/idb-named';
import { freshDevice, becomeB } from '../helpers/scope-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';
import { click, DAY, evening, NOW, openDay, stubApi, stubEvening, type } from './day-helpers';

let afterEvent: (() => void) | undefined;
let afterDiscard: (() => void) | undefined;
let afterListPending: (() => void) | undefined;
let discards = 0;
const takeHook = (hook: (() => void) | undefined, clear: () => void): void => {
  clear();
  hook?.();
};

vi.mock('../../src/data/events', async (original) => {
  const real = await original<typeof import('../../src/data/events')>();
  const after = <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      const result = await call(...args);
      takeHook(afterEvent, () => (afterEvent = undefined));
      return result;
    };
  return { ...real, logMood: after(real.logMood), saveJournal: after(real.saveJournal) };
});
vi.mock('../../src/sync/outbox', async (original) => {
  const real = await original<typeof import('../../src/sync/outbox')>();
  return {
    ...real,
    scheduleFlush: vi.fn(),
    discard: async (id: string) => {
      const found = await real.discard(id);
      discards += 1;
      takeHook(afterDiscard, () => (afterDiscard = undefined));
      return found;
    },
    listPending: async () => {
      const waiting = await real.listPending();
      takeHook(afterListPending, () => (afterListPending = undefined));
      return waiting;
    },
  };
});

const A_DB = userDbName(USER_A);
const B_DB = userDbName(USER_B);
const draftB = (part: 'morning' | 'evening', saved = false): string => `yawmi.draft.u.${USER_B}.day.${DAY}.${part}${saved ? '.saved' : ''}`;
const settle = (): Promise<void> => act(async () => new Promise((resolve) => setTimeout(resolve, 120)));
async function typesIn(db: string): Promise<string[]> {
  const found = await Promise.all((await keysNamed(db, 'outbox')).map((id) => readNamed<{ type: string }>(db, 'outbox', id)));
  return found.map((e) => e?.type ?? '').sort();
}

type SaveRef = { current: (() => Promise<void>) | null };
const noop = async (): Promise<void> => {};
/** The morning form on its own, so the action's own promise can be awaited through its `saveRef`. */
function mountMorning(): SaveRef {
  const saveRef: SaveRef = { current: null };
  render(<MorningForm day={DAY} entry={undefined} insight={null} habits={[]} onSaved={noop} saveRef={saveRef} />);
  return saveRef;
}
/** The evening form on its own, as above. */
function mountEvening(): SaveRef {
  const saveRef: SaveRef = { current: null };
  render(
    <EveningForm
      day={DAY}
      morning={evening.morning}
      evening={undefined}
      entries={[]}
      mood={undefined}
      habits={[]}
      habitsKnown
      doneCodes={[]}
      closure={{ closed: false, waiting: false, offline: false }}
      onSaved={noop}
      saveRef={saveRef}
    />,
  );
  return saveRef;
}

beforeEach(() => {
  freshDevice();
  afterEvent = afterDiscard = afterListPending = undefined;
  discards = 0;
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('«إغلاق اليوم»: the mood, then the journal', () => {
  it("a change of person in this tab after the mood queues no journal_saved for B", async () => {
    stubEvening();
    const saveRef = mountEvening();
    await screen.findByRole('button', { name: 'إغلاق اليوم' });
    click('جيد جداً', 'radio') /* V3-05: a face is named by its word */;
    afterEvent = becomeB;
    await act(async () => saveRef.current!());

    expect(afterEvent).toBeUndefined();
    expect(await typesIn(B_DB)).toEqual([]);
    expect(await typesIn(A_DB)).toEqual(['mood_logged']);
  });

  it('a change written by another tab after the mood: the close resolves, and nothing is queued for B', async () => {
    stubEvening();
    const saveRef = mountEvening();
    await screen.findByRole('button', { name: 'إغلاق اليوم' });
    click('جيد جداً', 'radio') /* V3-05: a face is named by its word */;
    afterEvent = () => localStorage.setItem('yawmi.user', USER_B);
    await act(async () => expect(saveRef.current!()).resolves.toBeUndefined());

    expect(afterEvent).toBeUndefined();
    expect(await typesIn(B_DB)).toEqual([]);
    expect(await typesIn(A_DB)).toEqual(['mood_logged']);
  });

  it("control: with A in force both events are queued for A and the evening draft is under A's key", async () => {
    stubEvening();
    await openDay('/day/evening');
    await screen.findByRole('button', { name: 'إغلاق اليوم' });
    click('جيد جداً', 'radio') /* V3-05: a face is named by its word */;
    click('إغلاق اليوم');
    await waitFor(async () => expect(await typesIn(A_DB)).toEqual(['journal_saved', 'mood_logged']));

    expect(localStorage.getItem(`yawmi.draft.u.${USER_A}.day.${DAY}.evening.saved`)).not.toBeNull();
  });
});

describe('«حفظ الصباح»: the journal, then the draft', () => {
  it("a change of person in this tab after the journal writes no draft under B's key", async () => {
    stubApi();
    const saveRef = mountMorning();
    await screen.findByRole('button', { name: 'حفظ الصباح' });
    type('الأولوية 1', 'أولوية خاصة بأ');
    afterEvent = becomeB;
    await act(async () => saveRef.current!());

    expect(afterEvent).toBeUndefined();
    expect(localStorage.getItem(draftB('morning'))).toBeNull();
    expect(localStorage.getItem(draftB('morning', true))).toBeNull();
    expect(await typesIn(A_DB)).toEqual(['journal_saved']);
  });

  it("control: with A in force the morning draft is under A's key", async () => {
    stubApi();
    await openDay('/day/morning');
    await screen.findByRole('button', { name: 'حفظ الصباح' });
    type('الأولوية 1', 'أولوية');
    click('حفظ الصباح');
    await waitFor(async () => expect(await typesIn(A_DB)).toEqual(['journal_saved']));

    expect(localStorage.getItem(`yawmi.draft.u.${USER_A}.day.${DAY}.morning.saved`)).not.toBeNull();
  });
});

describe('«تراجع» on a saved journal', () => {
  it("a change of person during the discards does not reopen A's text as a draft of B", async () => {
    stubApi();
    await openDay('/day/morning');
    await screen.findByRole('button', { name: 'حفظ الصباح' });
    type('الأولوية 1', 'أولوية خاصة بأ');
    click('حفظ الصباح');
    await screen.findByText(/لم يُرسل بعد/);
    afterDiscard = becomeB;
    click('تراجع');
    await waitFor(() => expect(discards).toBe(1));
    await act(async () => {});
    await settle();

    expect(localStorage.getItem(draftB('morning'))).toBeNull();
  });

  it('control: with A in force the undo reopens the draft under A and clears its marker', async () => {
    stubApi();
    await openDay('/day/morning');
    await screen.findByRole('button', { name: 'حفظ الصباح' });
    type('الأولوية 1', 'أولوية');
    click('حفظ الصباح');
    await screen.findByText(/لم يُرسل بعد/);
    click('تراجع');
    await screen.findByText('أُلغي الحفظ');

    expect(localStorage.getItem(`yawmi.draft.u.${USER_A}.day.${DAY}.morning`)).not.toBeNull();
    expect(localStorage.getItem(`yawmi.draft.u.${USER_A}.day.${DAY}.morning.saved`)).toBeNull();
  });
});

describe('the draft record on a page that followed another tab to B', () => {
  it("a keystroke after a save does not remove B's saved marker", async () => {
    localStorage.setItem(draftB('morning', true), JSON.stringify(['b-1']));
    stubApi();
    await openDay('/day/morning');
    await screen.findByRole('button', { name: 'حفظ الصباح' });
    localStorage.setItem('yawmi.user', USER_B);
    syncScope();

    type('الأولوية 1', 'ح');
    await settle();

    expect(localStorage.getItem(draftB('morning', true))).toBe('["b-1"]');
  });

  it("control: with A in force a keystroke after a save removes A's own marker", async () => {
    const markerA = `yawmi.draft.u.${USER_A}.day.${DAY}.morning.saved`;
    localStorage.setItem(markerA, JSON.stringify(['a-1']));
    stubApi();
    await openDay('/day/morning');
    await screen.findByRole('button', { name: 'حفظ الصباح' });

    type('الأولوية 1', 'ح');

    expect(localStorage.getItem(markerA)).toBeNull();
  });
});

describe('the queue reading that feeds the draft reconcile', () => {
  it("a change of person while A's queue is read does not discard B's draft for the day", async () => {
    // B's draft and its marker for the page's day, and B's queue holds the event the marker names.
    localStorage.setItem(draftB('morning'), JSON.stringify({ note: 'نص ب' }));
    localStorage.setItem(draftB('morning', true), JSON.stringify(['b-1']));
    await seedNamed(B_DB, 'outbox', undefined, { id: 'b-1', type: 'journal_saved', payload: { part: 'morning', day: DAY, answers: {} }, occurred_at: NOW, tz: 'Asia/Riyadh' });
    stubApi();
    afterListPending = becomeB;

    await openDay('/day/morning');
    await waitFor(() => expect(afterListPending).toBeUndefined());
    await act(async () => {});
    await settle();

    expect(localStorage.getItem(draftB('morning'))).not.toBeNull();
    expect(localStorage.getItem(draftB('morning', true))).toBe('["b-1"]');
  });

  it("control: with A in force a day page whose queue no longer holds A's saved ids removes A's accepted draft", async () => {
    setCurrentUser(USER_A);
    writeDraft(DAY, 'morning', { note: 'نص أ' });
    localStorage.setItem(`yawmi.draft.u.${USER_A}.day.${DAY}.morning.saved`, JSON.stringify(['a-1']));
    stubApi();

    await openDay('/day/morning');

    await waitFor(() => expect(localStorage.getItem(`yawmi.draft.u.${USER_A}.day.${DAY}.morning`)).toBeNull());
  });
});
