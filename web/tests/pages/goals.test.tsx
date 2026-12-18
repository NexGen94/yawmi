// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider } from 'preact-iso';
import { readFileSync } from 'node:fs';
import { CHANGED_SINCE, NOT_UNDOABLE } from '../../src/goals/edits';
import type { MilestoneFull } from '../../src/goals/types';
import type { HabitOut } from '../../src/habits/types';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readCache, scopeTicket, writeCache } from '../../src/data/cache';
import { DomainCards } from '../../src/goals/DomainCards';
import GoalsPage from '../../src/pages/goals/index';
import { pollTimeouts } from '../../src/tasks/useTasks';
import { fmt, setDigits } from '../../src/lib/format';
import { clearOutbox, closeDb, flush, listPending } from '../../src/sync/outbox';
import {
  aggregate,
  card,
  EMPTY_GOALS,
  type GoalsOut,
  goals,
  milestone,
  NOON_RIYADH,
  OUTCOME_TITLES,
} from '../helpers/goals-fixtures';
import { habit, morningEntry, routeFetch, STORY_HABITS, STORY_LOGS, todayOut } from '../helpers/today-fixtures';
import { type GoalTaskOut, serverTask } from '../tasks/fixtures';

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const DEFAULT_COLUMNS = {
  outcomes: ['code', 'title', 'completion', 'next_milestone', 'target_date'],
  milestones: ['title', 'outcome_code', 'due_date', 'done', 'cycle_no'],
  cards: ['title', 'status', 'outcome_codes', 'target_date', 'next_step', 'milestones_done'],
};

let fetchMock: ReturnType<typeof vi.fn>;
let patches: unknown[];
let postedCards: unknown[];
let postedMilestones: unknown[];
let postedOutcomes: unknown[];
let milestonePatches: { id: string; body: Record<string, unknown> }[];
/** The undos asked of the log (`POST /v1/goal-changes/{id}/undo`), by change id. */
let undone: string[];
/** The answer to an undo: 409 when the server has a newer change of the field. */
let undoStatus: number;
/** The change log as the server keeps it (oldest first): one row per field a PATCH changed, none for a field sent
 *  with the value it already had. */
let changeLog: { id: string; target_id: string; field: string; old_value: unknown; new_value: unknown; undone_at: string | null }[];
/** The milestones as the server holds them now (PATCHes and undos written in). */
let held: Map<string, MilestoneFull>;
/** A change of a milestone written elsewhere (another tab, another device): the row and the log as the server would. */
const writeElsewhere = (id: string, field: keyof MilestoneFull, value: unknown): void => {
  const row = held.get(id) as MilestoneFull;
  changeLog.push({ id: `elsewhere-${changeLog.length}`, target_id: id, field, old_value: row[field], new_value: value, undone_at: null });
  held.set(id, { ...row, [field]: value });
};
let goalReads: number;

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const settings = (columns: Record<string, string[]> = DEFAULT_COLUMNS) => ({
  mission: '',
  vision: '',
  digits: 'latn',
  ai_lines: 2,
  ai_tone: 'direct',
  ai_checkin: 'evening',
  late_notice_enabled: true,
  late_notice_time: '20:00',
  goal_columns: columns,
});

interface Serve {
  goals?: GoalsOut;
  fail?: 'network' | 500;
  /** What PATCH /v1/settings answers with (default: the columns it was sent). */
  patchStatus?: number;
  /** What GET /v1/settings answers with (default 200). */
  settingsStatus?: number;
  /** The stored column choice (default: the server's defaults). */
  columns?: Record<string, string[]>;
  /** The tasks of `GET /v1/tasks` (default none). */
  tasks?: GoalTaskOut[];
  /** The habits of the day's reading (default the story's). */
  habits?: HabitOut[];
  /** `GET /v1/tasks` fails with a 500. */
  tasksFail?: boolean;
}

function serve({ goals: data = goals(), fail, patchStatus = 200, settingsStatus = 200, columns = DEFAULT_COLUMNS, tasks = [], habits = STORY_HABITS, tasksFail = false }: Serve = {}): void {
  const rest = vi.fn();
  routeFetch(
    rest,
    {
      habits,
      today: todayOut(habits),
      logs: STORY_LOGS,
      journal: [morningEntry({ priorities: [{ title: 'أولوية أولى' }, { title: 'أولوية ثانية' }] })],
    },
    {},
  );
  held = new Map(data.milestones.map((m) => [m.page_id, m]));
  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input as Request;
    const url = new URL(request.url);
    if (url.pathname === '/v1/goals') {
      goalReads += 1;
      if (fail === 'network') throw new TypeError('Failed to fetch');
      if (fail === 500) return json({ detail: 'خطأ' }, 500);
      // the plan as the server holds it now: every milestone PATCH and undo so far written in
      return json({ ...data, milestones: data.milestones.map((m) => held.get(m.page_id) ?? m) });
    }
    if ((url.pathname === '/v1/cards' || url.pathname === '/v1/milestones') && request.method === 'POST') {
      const body = (await request.clone().json()) as Record<string, unknown>;
      (url.pathname === '/v1/cards' ? postedCards : postedMilestones).push(body);
      return json({ ...body, page_id: 'new-row' }, 201);
    }
    if (url.pathname === '/v1/outcomes' && request.method === 'POST') {
      const body = (await request.clone().json()) as Record<string, unknown>;
      postedOutcomes.push(body);
      return json({ ...body, code: 'G-0a1b2c3d' }, 201);
    }
    if (url.pathname.startsWith('/v1/milestones/') && request.method === 'PATCH') {
      const body = (await request.clone().json()) as Record<string, unknown>;
      const id = decodeURIComponent(url.pathname.slice('/v1/milestones/'.length));
      const at = milestonePatches.push({ id, body }) - 1;
      let row = held.get(id) ?? (data.milestones[0] as MilestoneFull);
      for (const [field, value] of Object.entries(body)) {
        const before = (row as Record<string, unknown>)[field];
        // a field sent with the value it holds is no change: nothing is logged (local_store `_patch`)
        if (JSON.stringify(before) === JSON.stringify(value)) continue;
        changeLog.push({ id: `c-${at}-${field}`, target_id: id, field, old_value: before, new_value: value, undone_at: null });
        row = { ...row, [field]: value };
      }
      held.set(id, row);
      return json(row);
    }
    if (url.pathname === '/v1/tasks') return tasksFail ? json({ detail: 'خطأ' }, 500) : json({ items: tasks });
    // the log holds one change per field each PATCH wrote, the newest first
    if (url.pathname === '/v1/goal-changes' && request.method === 'GET') {
      const target = url.searchParams.get('target_id');
      const items = changeLog
        .filter((c) => target === null || c.target_id === target)
        .reverse()
        .slice(0, Number(url.searchParams.get('limit') ?? 50))
        .map((c) => ({ ...c, target_kind: 'milestone', at: '2026-11-10T09:00:00Z', note: '', undoable: c.undone_at === null }));
      return json({ items, next_before: null });
    }
    const undo = /^\/v1\/goal-changes\/([^/]+)\/undo$/.exec(url.pathname);
    if (undo && request.method === 'POST') {
      if (undoStatus !== 200) return json({ detail: 'تغيير أحدث' }, undoStatus);
      const id = decodeURIComponent(undo[1] ?? '');
      const at = changeLog.findIndex((c) => c.id === id);
      const change = changeLog[at];
      if (change === undefined) return json({ detail: 'لا يوجد' }, 404);
      // only the latest change of its field that is not undone can be undone; the old value goes back
      const newer = changeLog.slice(at + 1).some((c) => c.target_id === change.target_id && c.field === change.field && c.undone_at === null);
      if (newer || change.undone_at !== null) return json({ detail: 'تغيير أحدث' }, 409);
      change.undone_at = '2026-11-10T09:01:00Z';
      const row = held.get(change.target_id) as MilestoneFull;
      held.set(change.target_id, { ...row, [change.field]: change.old_value });
      undone.push(id);
      return json({ ...change, target_kind: 'milestone', at: '2026-11-10T09:00:00Z', note: '', undoable: false });
    }
    if (url.pathname === '/v1/settings') {
      if (request.method === 'PATCH') {
        const body = (await request.clone().json()) as { goal_columns: Record<string, string[]> };
        patches.push(body);
        return patchStatus === 200 ? json(settings(body.goal_columns)) : json({ detail: 'خطأ' }, patchStatus);
      }
      return settingsStatus === 200 ? json(settings(columns)) : json({ detail: 'خطأ' }, settingsStatus);
    }
    return rest(input, init);
  });
}

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
  fetchMock = vi.fn();
  patches = [];
  postedCards = [];
  postedMilestones = [];
  postedOutcomes = [];
  milestonePatches = [];
  undone = [];
  undoStatus = 200;
  changeLog = [];
  held = new Map();
  goalReads = 0;
  vi.stubGlobal('fetch', fetchMock);
  history.replaceState(null, '', '/goals');
});

afterEach(async () => {
  setDigits('latn');
  await clearOutbox().catch(() => undefined);
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

async function open(url = '/goals', options: Serve = {}) {
  history.replaceState(null, '', url);
  serve(options);
  const view = render(
    <LocationProvider>
      <GoalsPage />
    </LocationProvider>,
  );
  await screen.findByRole('radiogroup', { name: 'العرض' });
  return view;
}

const setOnline = (online: boolean): void => {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
};
afterEach(() => setOnline(true));

describe('the domain cards', () => {
  const titled: GoalsOut = (() => {
    const base = goals();
    return {
      ...base,
      outcomes: base.outcomes.map((o) => ({ ...o, title: `عنوان مميز ${o.code}` })),
    };
  })();

  it('there is one card for each big goal of the user, under the name the user gave it', async () => {
    await open('/goals', { goals: titled });
    const names = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    for (const o of titled.outcomes) {
      expect(names).toContain(`عنوان مميز ${o.code}`);
      expect(screen.getByRole('region', { name: `عنوان مميز ${o.code}` })).toBeTruthy();
    }
  });

  it('builds no fixed domain and no professional title of its own', async () => {
    await open();
    expect(screen.queryByRole('region', { name: 'المهني' })).toBeNull();
    expect(document.body.textContent).not.toContain('Digital Business Transformation');
  });

  it('shows a dash, never 0% or NaN, for a goal with nothing to measure', () => {
    const { container } = render(<DomainCards outcomes={[{ code: 'G-0a1b2c3d', title: 'هدفي', completion: null }]} />);
    expect(within(screen.getByRole('region', { name: 'هدفي' })).getByText('هدفي')).toBeTruthy();
    expect(container.textContent).toContain('—');
    expect(container.textContent).not.toMatch(/NaN|0%/);
  });

  it('shows the completion of a goal as a percentage', () => {
    render(<DomainCards outcomes={[{ code: 'G-0a1b2c3d', title: 'هدفي', completion: 0.25 }]} />);
    expect(within(screen.getByRole('region', { name: 'هدفي' })).getAllByText('25%').length).toBeGreaterThan(0);
  });

  it('draws nothing for an account with no big goal', () => {
    const { container } = render(<DomainCards outcomes={[]} />);
    expect(container.innerHTML).toBe('');
  });
});


describe('the big goal shows what its small goals have done (L-10 Q2, Q3, Q4)', () => {
  const O1 = 'G-00000001';
  /** The plan with the roll-up of `O1` replaced; its milestone ratio is told apart from the roll-up's. */
  const withRollUp = (rollUp: ReturnType<typeof aggregate>, own: Partial<GoalsOut['outcomes'][number]> = {}): GoalsOut => {
    const base = goals();
    return {
      ...base,
      outcomes: base.outcomes.map((o) => (o.code === O1 ? { ...o, milestones_total: 6, milestones_done: 4, completion: 4 / 6, aggregate: rollUp, ...own } : o)),
    };
  };
  const rowOf = (container: Element): HTMLElement => container.querySelector(`[data-outcome="${O1}"]`) as HTMLElement;
  const headOf = (container: Element): string => (rowOf(container).querySelector('summary') as HTMLElement).textContent ?? '';

  it('the tree row shows the server’s roll-up, 83%, and not the milestone ratio (67%)', async () => {
    const { container } = await open('/goals', { goals: withRollUp(aggregate({ completion: 0.8333, children_counted: 2, children_total: 3, measured: 2, unmeasured: 1 })) });
    expect(headOf(container)).toContain('83%');
    expect(headOf(container)).not.toContain('67%');
    expect(rowOf(container).textContent).toContain(`${'المحطات'} ${fmt.num(4)} من ${fmt.num(6)}`);
  });

  it('a roll-up of null is a dash, never 0%, even when the milestones have a ratio', async () => {
    const { container } = await open('/goals', { goals: withRollUp(aggregate({ completion: null, children_total: 2, unmeasured: 2 }), { completion: 0.5 }) });
    const head = headOf(container);
    expect(head).toContain('—');
    expect(head).not.toContain('50%');
    expect(head).not.toMatch(/(^|\D)0%/);
  });

  it('«يُقاس 2 من 3» from children_counted and children_total, and the note when some have no measure', async () => {
    const { container } = await open('/goals', { goals: withRollUp(aggregate({ completion: 0.5, children_counted: 2, children_total: 3, measured: 2, unmeasured: 1 })) });
    expect(rowOf(container).textContent).toContain('يُقاس 2 من 3');
    expect(rowOf(container).textContent).toContain('بلا مقياس بعد');
  });

  it('says nothing about a missing measure when every small goal is measured', async () => {
    const { container } = await open('/goals', { goals: withRollUp(aggregate({ completion: 0.5, children_counted: 2, children_total: 2, measured: 2, unmeasured: 0 })) });
    expect(rowOf(container).textContent).toContain('يُقاس 2 من 2');
    expect(rowOf(container).textContent).not.toContain('بلا مقياس بعد');
  });

  it('«بأوزان مخصّصة» only when the roll-up is weighted', async () => {
    const weighted = await open('/goals', { goals: withRollUp(aggregate({ completion: 0.5, weighted: true, children_counted: 1, children_total: 1, measured: 1 })) });
    expect(rowOf(weighted.container).textContent).toContain('بأوزان مخصّصة');
    weighted.unmount();
    const plain = await open('/goals', { goals: withRollUp(aggregate({ completion: 0.5, weighted: false, children_counted: 1, children_total: 1, measured: 1 })) });
    expect(rowOf(plain.container).textContent).not.toContain('بأوزان مخصّصة');
  });

  it('a small goal under two big goals is listed under both (Q4)', async () => {
    const base = withRollUp(aggregate());
    const both = { ...base, cards: [card('c-shared', 'بطاقة مشتركة', { outcome_codes: [O1, 'G-00000002'] })] };
    const { container } = await open('/goals', { goals: both });
    for (const code of [O1, 'G-00000002']) {
      const row = container.querySelector(`[data-outcome="${code}"]`) as HTMLElement;
      expect(within(row).getByRole('link', { name: 'بطاقة مشتركة' }).getAttribute('href')).toBe('/goals/c-shared');
    }
  });

  it('the strip card of a big goal shows its roll-up (50%), not its milestone ratio (20%)', async () => {
    await open('/goals', { goals: withRollUp(aggregate({ completion: 0.5, children_counted: 1, children_total: 1, measured: 1 }), { title: 'هدف مجمَّع', completion: 0.2 }) });
    const region = screen.getByRole('region', { name: 'هدف مجمَّع' });
    expect(within(region).getAllByText('50%').length).toBeGreaterThan(0);
    expect(region.textContent).not.toContain('20%');
  });

  it('the cards are a one-line strip that opens with a disclosure, and the switcher chips wrap', async () => {
    await open();
    const strip = document.querySelector('.goals-strip') as HTMLElement;
    expect(strip.querySelector('summary')?.textContent).toBe('الأهداف الكبيرة: 12');
    expect(strip.querySelectorAll('.domain-card')).toHaveLength(12);
    expect(screen.getByRole('radiogroup', { name: 'العرض' }).className).toContain('segmented-chips');
  });

  it('an empty plan shows one short neutral line: no template and no «ابدأ صغيراً»', async () => {
    serve({ goals: EMPTY_GOALS });
    render(
      <LocationProvider>
        <GoalsPage />
      </LocationProvider>,
    );
    const note = await screen.findByText(/تُضاف الأهداف بأسمائها/);
    expect(note.textContent?.length).toBeLessThan(120);
    expect(document.body.textContent).not.toContain('ابدأ صغيراً');
    expect(screen.queryByRole('region', { name: /قالب|قوالب/ })).toBeNull();
  });

  it('the home source is not changed: DomainCards without a roll-up still reads the milestone ratio', () => {
    render(<DomainCards outcomes={[{ code: 'G-0a1b2c3d', title: 'هدفي', completion: 0.25 }]} />);
    expect(within(screen.getByRole('region', { name: 'هدفي' })).getAllByText('25%').length).toBeGreaterThan(0);
  });
});

describe('the cycle card', () => {
  it('says the cycle, its theme and the day in it', async () => {
    await open();
    const card = screen.getByRole('region', { name: 'الدورة 1' });
    expect(card.textContent).toContain('التأسيس');
    expect(card.textContent).toContain('اليوم 11 من 57');
  });
});

describe('the outcome tree', () => {
  it('lists the 12 outcomes with their title and acceptance in the head', async () => {
    const { container } = await open();
    const items = container.querySelectorAll('[data-outcome]');
    expect(items).toHaveLength(12);
    const o4 = container.querySelector('[data-outcome="G-00000004"]') as HTMLElement;
    const head = within(o4).getByText(OUTCOME_TITLES['G-00000004'] as string).closest('summary') as HTMLElement;
    expect(head.textContent).toContain('معيار قبول G-00000004');
  });

  it('opens on the supporting habits, then the milestones, then the cards', async () => {
    const base = goals();
    const data: GoalsOut = {
      ...base,
      outcomes: base.outcomes.map((o) =>
        o.code === 'G-00000001' ? { ...o, habits: [{ code: 'wake_water', title_ar: 'شرب الماء', adherence: 0.8, total_done: 12 }] } : o,
      ),
    };
    const { container } = await open('/goals', { goals: data });
    const o1 = container.querySelector('[data-outcome="G-00000001"]') as HTMLElement;
    const summary = o1.querySelector('summary') as HTMLElement;
    fireEvent.click(summary);
    const body = o1.querySelector('.disclosure-body') as HTMLElement;
    const text = body.textContent ?? '';
    expect(text.indexOf('شرب الماء')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('فحص الدم السنوي')).toBeGreaterThan(text.indexOf('شرب الماء'));
    expect(text.indexOf('خطة اللياقة')).toBeGreaterThan(text.indexOf('فحص الدم السنوي'));
  });

  it('says a milestone is done or open, and how late a late one is', async () => {
    const { container } = await open();
    const o8 = container.querySelector('[data-outcome="G-00000008"]') as HTMLElement;
    expect(within(o8).getByText('مراجعة الميزانية')).toBeTruthy();
    expect(o8.textContent).toContain('متأخرة يومين');
    const o1 = container.querySelector('[data-outcome="G-00000001"]') as HTMLElement;
    expect(o1.textContent).toContain('منجزة');
  });

  it('links an outcome and its milestones to their detail pages', async () => {
    const { container } = await open();
    const o1 = container.querySelector('[data-outcome="G-00000001"]') as HTMLElement;
    expect(within(o1).getByRole('link', { name: 'تفاصيل المخرج' }).getAttribute('href')).toBe('/goals/G-00000001');
    expect(within(o1).getByRole('link', { name: 'فحص الدم السنوي' }).getAttribute('href')).toBe('/goals/m-blood');
  });
});

describe('the table', () => {
  const headers = (): string[] => screen.getAllByRole('columnheader').map((h) => h.textContent ?? '');

  it('opens on the milestones with their default columns', async () => {
    await open('/goals?view=table');
    expect(headers()).toEqual(['العنوان', 'المخرج', 'الموعد', 'الإنجاز', 'الدورة']);
  });

  it('shows the cards with their target date and next step, a dash when empty', async () => {
    await open('/goals?view=table&table=cards');
    expect(headers()).toEqual(['العنوان', 'الحالة', 'المخرجات', 'الموعد المستهدف', 'الخطوة التالية', 'المحطات المنجزة']);
    const filled = screen.getByText('خطة اللياقة').closest('tr') as HTMLElement;
    expect(filled.textContent).toContain('حجز موعد الفحص');
    expect(filled.textContent).toContain('الخميس، 31 ديسمبر 2026');
    const empty = screen.getByText('مسار الإنجليزية').closest('tr') as HTMLElement;
    expect(within(empty).getAllByText('—')).toHaveLength(2);
  });

  it('switches table through ?table=', async () => {
    await open('/goals?view=table');
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'الجدول' })).getByRole('radio', { name: 'البطاقات' }));
    await waitFor(() => expect(location.search).toContain('table=cards'));
    expect(headers()).toContain('الخطوة التالية');
  });

  it('the chooser shows the evidence column and saves it with one PATCH', async () => {
    await open('/goals?view=table');
    fireEvent.click(screen.getByRole('button', { name: 'الدليل' }));
    await waitFor(() => expect(headers()).toContain('الدليل'));
    expect(patches).toHaveLength(1);
    const sent = (patches[0] as { goal_columns: Record<string, string[]> }).goal_columns;
    expect(sent.milestones).toEqual([...DEFAULT_COLUMNS.milestones, 'evidence']);
    // the server replaces the whole object, so the other two tables are sent as they are
    expect(sent.outcomes).toEqual(DEFAULT_COLUMNS.outcomes);
    expect(sent.cards).toEqual(DEFAULT_COLUMNS.cards);
    expect(screen.getByText('نتيجة المختبر')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'الدليل' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('writes the saved choice to the offline copy of the settings', async () => {
    await open('/goals?view=table');
    fireEvent.click(screen.getByRole('button', { name: 'الدليل' }));
    await waitFor(() => expect(patches).toHaveLength(1));
    await waitFor(async () => {
      const cached = await readCache<{ goal_columns: Record<string, string[]> }>('settings');
      expect(cached?.value.goal_columns.milestones).toContain('evidence');
    });
  });

  it('says the columns could not be loaded, not that a connection is needed, when online and the settings failed', async () => {
    await open('/goals?view=table', { settingsStatus: 500 });
    await screen.findByText('تعذّر تحميل الأعمدة');
    expect(screen.queryByText('يحتاج اتصالاً')).toBeNull();
    expect((screen.getByRole('button', { name: 'الدليل' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('hiding a column takes it away', async () => {
    await open('/goals?view=table');
    fireEvent.click(screen.getByRole('button', { name: 'الدورة' }));
    await waitFor(() => expect(headers()).not.toContain('الدورة'));
    expect((patches[0] as { goal_columns: Record<string, string[]> }).goal_columns.milestones).toEqual([
      'title',
      'outcome_code',
      'due_date',
      'done',
    ]);
  });

  it('keeps the table as it was, and says so, when the save is refused', async () => {
    await open('/goals?view=table', { patchStatus: 500 });
    fireEvent.click(screen.getByRole('button', { name: 'الدليل' }));
    await screen.findByText('تعذّر حفظ الأعمدة');
    expect(headers()).not.toContain('الدليل');
  });

  it('is disabled without a connection, and says it needs one', async () => {
    setOnline(false);
    await open('/goals?view=table');
    const chip = screen.getByRole('button', { name: 'الدليل' }) as HTMLButtonElement;
    expect(chip.disabled).toBe(true);
    expect(screen.getByText('يحتاج اتصالاً')).toBeTruthy();
    fireEvent.click(chip);
    expect(patches).toHaveLength(0);
  });

  it('the last column cannot be taken away', async () => {
    await open('/goals?view=table', {});
    for (const name of ['المخرج', 'الموعد', 'الإنجاز', 'الدورة']) {
      fireEvent.click(screen.getByRole('button', { name }));
      await waitFor(() => expect(headers()).not.toContain(name));
    }
    expect((screen.getByRole('button', { name: 'العنوان' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('is operated by the keyboard: a chip is a button reached by Tab', async () => {
    await open('/goals?view=table');
    const chip = screen.getByRole('button', { name: 'الدليل' });
    expect(chip.tagName).toBe('BUTTON');
    expect(chip.getAttribute('tabindex')).not.toBe('-1');
  });
});

describe('الأقرب استحقاقاً', () => {
  it('lists the late ones first with how late, then the coming ones by date with how far', async () => {
    await open('/goals?view=due');
    const rows = Array.from(document.querySelectorAll('[data-due]')).map((r) => r.textContent ?? '');
    expect(rows[0]).toContain('مراجعة الميزانية');
    expect(rows[0]).toContain('متأخرة يومين');
    expect(rows[1]).toContain('فحص الدم السنوي');
    expect(rows[1]).toContain('بعد يومين');
    expect(rows[3]).toContain('حجز دورة الإنجليزية');
    expect(rows[3]).toContain('بعد 5 أيام');
    expect(rows[1]).toContain('الخميس، 12 نوفمبر 2026');
  });

  it('says there is nothing due when there is nothing', async () => {
    await open('/goals?view=due', { goals: goals({ milestones: [milestone('a', 'منجزة', { done: true, due_date: '2026-11-01' })] }), habits: [] });
    // said once the tasks and the habits are read too: nothing late among them either
    expect(await screen.findByText('لا شيء مستحق')).toBeTruthy();
  });
});

describe('the horizons', () => {
  it('shows the five lines with the words of the design', async () => {
    await open('/goals?view=horizons');
    await waitFor(() => expect(screen.getByText(/أولويتان مفتوحتان/)).toBeTruthy());
    const lines = Array.from(document.querySelectorAll('[data-horizon]')).map((l) => l.textContent);
    expect(lines).toEqual([
      'اليوم: أولويتان مفتوحتان، و3 عادات باقية',
      'الأسبوع: محطتان مستحقتان، أقربها فحص الدم السنوي',
      'الشهر: 4 محطات مستحقة',
      'الدورة 1: اليوم 11 من 57 · التأسيس',
      `الخطة: 3 من 122 محطة · 3338 يوماً حتى الاثنين، 31 ديسمبر 2035`,
    ]);
  });

  it('a line with no data says there is nothing due', async () => {
    await open('/goals?view=horizons', {
      goals: goals({ milestones: [], cards: [] }),
    });
    await waitFor(() => expect(document.querySelectorAll('[data-horizon]')).toHaveLength(5));
    expect(document.querySelector('[data-horizon="week"]')?.textContent).toBe('الأسبوع: لا شيء مستحق');
    expect(document.querySelector('[data-horizon="plan"]')?.textContent).toBe('الخطة: لا شيء مستحق');
  });
});

describe('the timeline view', () => {
  // «الخارطة» replaced charts/Timeline here (V2-P6, lead ruling): one time view, named with what it holds.
  it('draws the roadmap with its Arabic name, which says the milestones done of all', async () => {
    await open('/goals?view=timeline');
    const board = await screen.findByRole('region', { name: /^الخارطة: / });
    expect(board.getAttribute('aria-label')).toContain('3 من 122');
  });

  it('draws no second time chart beside it', async () => {
    await open('/goals?view=timeline');
    await screen.findByRole('region', { name: /^الخارطة: / });
    expect(screen.queryByRole('img', { name: /الخط الزمني/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /الخطة كاملة|السنة الحالية/ })).toBeNull();
  });
});

describe('the view switch', () => {
  it('never scrolls the window: not on load, and not when the view changes', async () => {
    const intoView = vi.fn();
    const windowScroll = vi.fn();
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: intoView });
    vi.stubGlobal('scrollTo', windowScroll);
    await open('/goals?view=timeline');
    await new Promise((r) => setTimeout(r, 50));
    expect(intoView).not.toHaveBeenCalled();
    expect(windowScroll).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: 'الآفاق' }));
    await waitFor(() => expect(location.search).toContain('view=horizons'));
    expect(intoView).not.toHaveBeenCalled();
    expect(windowScroll).not.toHaveBeenCalled();
  });

  it('the switch sits right under the page head, before the cycle card and the strip of big goals', async () => {
    await open('/goals?view=tree');
    const switchBox = document.querySelector('.goals-switch') as HTMLElement;
    const head = document.querySelector('.goals-head') as HTMLElement;
    const before = (a: Element, b: Element | null): boolean => b !== null && Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(head, switchBox)).toBe(true);
    expect(before(switchBox, document.querySelector('.cycle-card'))).toBe(true);
    expect(before(switchBox, document.querySelector('.goals-strip'))).toBe(true);
    expect(before(switchBox, document.querySelector('.goals-view'))).toBe(true);
  });

  it('nothing scrolls inside the switch: the chips wrap, so its scrollLeft is never set, on load or on a change', async () => {
    const sets: string[] = [];
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollLeft');
    Object.defineProperty(HTMLElement.prototype, 'scrollLeft', {
      configurable: true,
      get: () => 0,
      set(this: HTMLElement) {
        if (this.closest('.goals-switch')) sets.push(this.className);
      },
    });
    try {
      await open('/goals?view=horizons');
      await new Promise((r) => setTimeout(r, 50));
      fireEvent.click(screen.getByRole('radio', { name: 'الشجرة' }));
      await waitFor(() => expect(location.search).toContain('view=tree'));
      await new Promise((r) => setTimeout(r, 50));
      expect(sets).toEqual([]);
    } finally {
      if (original) Object.defineProperty(HTMLElement.prototype, 'scrollLeft', original);
      else delete (HTMLElement.prototype as { scrollLeft?: number }).scrollLeft;
    }
  });

  it('writes the view in ?view= and opens the tree by default', async () => {
    await open();
    expect(screen.getByRole('radio', { name: 'الشجرة' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: 'الآفاق' }));
    await waitFor(() => expect(location.search).toContain('view=horizons'));
    expect(screen.getByRole('radio', { name: 'الآفاق' }).getAttribute('aria-checked')).toBe('true');
  });

  it('falls back to the tree for a view it does not know', async () => {
    await open('/goals?view=nonsense');
    expect(screen.getByRole('radio', { name: 'الشجرة' }).getAttribute('aria-checked')).toBe('true');
  });
});

describe('the four states', () => {
  it('loading: skeleton and aria-busy', async () => {
    fetchMock.mockImplementation(() => new Promise<Response>(() => undefined));
    const { container } = render(
      <LocationProvider>
        <GoalsPage />
      </LocationProvider>,
    );
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'الأهداف' })).toBeTruthy();
  });

  it('an empty plan says «لا أهداف مضافة بعد», without an error, and still offers the creation buttons', async () => {
    serve({ goals: EMPTY_GOALS });
    render(
      <LocationProvider>
        <GoalsPage />
      </LocationProvider>,
    );
    await screen.findByText('لا أهداف مضافة بعد');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('تعذّر التحميل')).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: 'العرض' })).toBeNull();
    // the empty state offers the first step itself: a big goal
    const first = screen.getByRole('button', { name: 'إضافة هدف كبير' });
    fireEvent.click(first);
    expect(screen.getByRole('dialog', { name: 'هدف كبير جديد' })).toBeTruthy();
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'هدف جديد' }));
    expect(screen.getByRole('button', { name: 'بطاقة جديدة' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'محطة جديدة' })).toBeTruthy();
  });

  it('outcomes without milestones or cards are not the empty state', async () => {
    await open('/goals?view=horizons', { goals: goals({ milestones: [], cards: [] }) });
    expect(screen.queryByText('لا أهداف مضافة بعد')).toBeNull();
  });

  it('a null indicator is a dash everywhere, never 0% or NaN', async () => {
    const base = goals();
    const nothing: GoalsOut = {
      ...base,
      milestones: [],
      cards: [],
      outcomes: base.outcomes.map((o) => ({ ...o, milestones_total: 0, milestones_done: 0, completion: null })),
    };
    const { container } = await open('/goals', { goals: nothing });
    expect(container.textContent).not.toMatch(/NaN|0%/);
    expect(container.textContent).toContain('—');
  });

  it('error: «تعذّر التحميل» with a retry that reads again', async () => {
    history.replaceState(null, '', '/goals');
    serve({ fail: 500 });
    render(
      <LocationProvider>
        <GoalsPage />
      </LocationProvider>,
    );
    await screen.findByText('تعذّر التحميل');
    expect(screen.queryByText(/500|HTTP/)).toBeNull();
    serve();
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    await screen.findByRole('radiogroup', { name: 'العرض' });
  });

  it('offline with a saved copy: the copy and the badge', async () => {
    await writeCache('goals', goals(), scopeTicket());
    serve({ fail: 'network' });
    render(
      <LocationProvider>
        <GoalsPage />
      </LocationProvider>,
    );
    await screen.findByText('نسخة محفوظة · بلا اتصال');
    expect(screen.getByRole('region', { name: 'الصحة الجسدية' })).toBeTruthy();
  });

  it('offline with no copy: «لا نسخة محفوظة بعد»', async () => {
    serve({ fail: 'network' });
    render(
      <LocationProvider>
        <GoalsPage />
      </LocationProvider>,
    );
    await screen.findByText('لا نسخة محفوظة بعد');
    expect(screen.queryByRole('radiogroup', { name: 'العرض' })).toBeNull();
  });
});

describe('what the page does not do', () => {
  it('has no delete, and no edit field: the views are read only', async () => {
    await open('/goals?view=table');
    expect(screen.queryByRole('button', { name: /حذف/ })).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});

/** Opens «جديد» in the head of the page and picks one of its three. */
function create(name: 'هدف كبير جديد' | 'بطاقة جديدة' | 'محطة جديدة'): void {
  fireEvent.click(screen.getByRole('button', { name: 'هدف جديد' }));
  fireEvent.click(screen.getByRole('button', { name }));
}

describe('creating cards and milestones', () => {
  it('creates a new card via POST /v1/cards, with no delete anywhere', async () => {
    await open('/goals');
    expect(screen.queryByRole('button', { name: /حذف/ })).toBeNull();
    create('بطاقة جديدة');
    fireEvent.input(screen.getByLabelText('العنوان'), { target: { value: 'خطة جديدة' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(postedCards).toHaveLength(1));
  });

  it('the new card carries its title and the chosen outcome, the dialog closes and the plan is read again', async () => {
    await open('/goals');
    const before = fetchMock.mock.calls.filter(([r]) => new URL((r as Request).url).pathname === '/v1/goals').length;
    create('بطاقة جديدة');
    const dialog = screen.getByRole('dialog', { name: 'بطاقة جديدة' });
    expect(within(dialog).queryByRole('button', { name: /حذف/ })).toBeNull();
    fireEvent.input(within(dialog).getByLabelText('العنوان'), { target: { value: 'خطة جديدة' } });
    fireEvent.change(within(dialog).getByLabelText('المخرج'), { target: { value: 'G-00000007' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(postedCards).toEqual([{ title: 'خطة جديدة', outcome_codes: ['G-00000007'] }]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([r]) => new URL((r as Request).url).pathname === '/v1/goals').length).toBeGreaterThan(before),
    );
  });

  it('a new milestone goes out with POST /v1/milestones, with its outcome and due date', async () => {
    await open('/goals');
    create('محطة جديدة');
    const dialog = screen.getByRole('dialog', { name: 'محطة جديدة' });
    fireEvent.input(within(dialog).getByLabelText('العنوان'), { target: { value: 'محطة أولى' } });
    fireEvent.change(within(dialog).getByLabelText('المخرج'), { target: { value: 'G-00000001' } });
    fireEvent.input(within(dialog).getByLabelText('الموعد'), { target: { value: '2026-12-01' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(postedMilestones).toEqual([{ title: 'محطة أولى', outcome_code: 'G-00000001', due_date: '2026-12-01' }]));
    expect(postedCards).toHaveLength(0);
  });

  // R-handover C-1: an unfinished date is not sent as a date of the plan, nor refused as out of range.
  it('an unfinished due date is not sent, and the field says why', async () => {
    await open('/goals');
    create('محطة جديدة');
    const dialog = screen.getByRole('dialog', { name: 'محطة جديدة' });
    fireEvent.input(within(dialog).getByLabelText('العنوان'), { target: { value: 'محطة أولى' } });
    const due = within(dialog).getByLabelText('الموعد');
    fireEvent.input(due, { target: { value: '2026-12' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(due.getAttribute('aria-invalid')).toBe('true'));
    expect(within(dialog).getByText(/تاريخ غير مكتمل أو غير صحيح/)).toBeTruthy();
    expect(postedMilestones).toHaveLength(0);
  });

  // R-handover M-18: a due date outside the plan is said on the date field, not in a detached alert.
  it('a due date outside the plan is said on its field, and nothing is sent', async () => {
    await open('/goals');
    create('محطة جديدة');
    const dialog = screen.getByRole('dialog', { name: 'محطة جديدة' });
    fireEvent.input(within(dialog).getByLabelText('العنوان'), { target: { value: 'محطة أولى' } });
    const due = within(dialog).getByLabelText('الموعد');
    fireEvent.input(due, { target: { value: '2100-01-01' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(due.getAttribute('aria-invalid')).toBe('true'));
    const described = (due.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '');
    expect(described.join(' ')).toContain('خارج النطاق المقبول');
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(document.activeElement).toBe(due);
    expect(postedMilestones).toHaveLength(0);
  });

  it('Enter in the title field saves, as a submit button would', async () => {
    await open('/goals');
    create('بطاقة جديدة');
    const title = screen.getByLabelText('العنوان');
    fireEvent.input(title, { target: { value: 'بطاقة بالمفتاح' } });
    fireEvent.keyDown(title, { key: 'Enter' });
    await waitFor(() => expect(postedCards).toEqual([{ title: 'بطاقة بالمفتاح' }]));
  });

  it('Escape closes the dialog without sending, and focus goes back to the button that opened it', async () => {
    await open('/goals');
    // V3-07: the dialog is opened from the list of «جديد», which closes on the pick: the focus goes back to «جديد»
    const opener = screen.getByRole('button', { name: 'هدف جديد' });
    opener.focus();
    fireEvent.click(opener);
    fireEvent.click(screen.getByRole('button', { name: 'محطة جديدة' }));
    const dialog = screen.getByRole('dialog', { name: 'محطة جديدة' });
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByLabelText('العنوان')));
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
    expect(postedMilestones).toHaveLength(0);
  });

  it('a title is needed; an empty one sends nothing and says so', async () => {
    await open('/goals');
    create('بطاقة جديدة');
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    expect(await screen.findByText('العنوان مطلوب.')).toBeTruthy();
    expect(postedCards).toHaveLength(0);
  });

  it('the table never shows a column a stored choice names that the table does not offer', async () => {
    const stored = { ...DEFAULT_COLUMNS, milestones: [...DEFAULT_COLUMNS.milestones, 'gone_column'] };
    await open('/goals?view=table', { columns: stored });
    await waitFor(() => expect(screen.getByRole('button', { name: 'الدليل' })).toBeTruthy());
    const shown = screen.getAllByRole('columnheader').map((h) => h.textContent ?? '');
    expect(shown).not.toContain('gone_column');
    expect(shown).toContain('الموعد');
  });

  it('the table offers the time of the last edit as a column', async () => {
    await open('/goals?view=table');
    expect(screen.getByRole('button', { name: 'آخر تعديل' })).toBeTruthy();
  });
});

describe('the head of the goals page (V3-07)', () => {
  it('every view is its own Tab stop (D-171)', async () => {
    await open('/goals');
    const views = screen.getByRole('radiogroup', { name: 'العرض' });
    expect(within(views).getAllByRole('radio').every((r) => r.getAttribute('tabindex') === '0')).toBe(true);
  });

  it('links to «رسالتي ورؤيتي»', async () => {
    await open('/goals');
    expect(screen.getByRole('link', { name: 'رسالتي ورؤيتي' }).getAttribute('href')).toBe('/mission');
  });

  it('«جديد» opens a list of three: a big goal, a card and a milestone; Escape closes it and gives the focus back', async () => {
    await open('/goals');
    const toggle = screen.getByRole('button', { name: 'هدف جديد' });
    // its own name, so it is never taken for «جديد» of the shell; the visible word stays «جديد» (inside the name)
    expect(toggle.textContent?.trim()).toBe('جديد');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: 'هدف كبير جديد' })).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const list = document.getElementById(toggle.getAttribute('aria-controls') ?? '') as HTMLElement;
    expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual(['هدف كبير جديد', 'بطاقة جديدة', 'محطة جديدة']);
    fireEvent.keyDown(within(list).getByRole('button', { name: 'بطاقة جديدة' }), { key: 'Escape' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle);
  });

  it('a new big goal goes out with POST /v1/outcomes and the plan is read again', async () => {
    await open('/goals');
    const before = fetchMock.mock.calls.filter(([r]) => new URL((r as Request).url).pathname === '/v1/goals').length;
    create('هدف كبير جديد');
    const dialog = screen.getByRole('dialog', { name: 'هدف كبير جديد' });
    fireEvent.input(within(dialog).getByRole('textbox', { name: /العنوان/ }), { target: { value: 'لياقة أعلى' } });
    fireEvent.input(within(dialog).getByLabelText(/الموعد المستهدف/), { target: { value: '2027-06-30' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(postedOutcomes).toEqual([{ title: 'لياقة أعلى', target_date: '2027-06-30' }]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([r]) => new URL((r as Request).url).pathname === '/v1/goals').length).toBeGreaterThan(before),
    );
  });
});

describe('«الجارية»: the goals still on (V3-07, D-162)', () => {
  const plan = () => {
    const base = goals();
    return {
      ...base,
      outcomes: base.outcomes.map((o, i) =>
        i === 0 ? { ...o, status: 'مكتمل' } : i === 1 ? { ...o, target_date: '2026-11-01' } : o,
      ),
    };
  };

  it('the chip counts the big goals and cards still on, and writes ?active=1', async () => {
    await open('/goals', { goals: plan() });
    const chip = screen.getByRole('button', { name: /^الجارية/ });
    // 12 big goals, one of them over, and 2 cards
    expect(chip.textContent).toBe('الجارية (13)');
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(chip);
    await waitFor(() => expect(location.search).toContain('active=1'));
    expect(screen.getByRole('button', { name: /^الجارية/ }).getAttribute('aria-pressed')).toBe('true');
  });

  it('with ?active=1 the tree leaves out a goal that is over, and a goal past its date says so, calmly', async () => {
    await open('/goals?active=1', { goals: plan() });
    const codes = [...document.querySelectorAll('[data-outcome]')].map((el) => el.getAttribute('data-outcome'));
    expect(codes).not.toContain('G-00000001');
    expect(codes).toContain('G-00000002');
    const past = document.querySelector('[data-outcome="G-00000002"]') as HTMLElement;
    const badge = within(past).getByText('تجاوز موعده');
    expect(badge.closest('.badge')?.className).not.toMatch(/err|signal/);
  });

  it('without the filter every goal is listed', async () => {
    await open('/goals', { goals: plan() });
    expect([...document.querySelectorAll('[data-outcome]')].map((el) => el.getAttribute('data-outcome'))).toContain('G-00000001');
  });
});

describe('the pace of the whole cycle (V3-07, A7-10)', () => {
  it('the cycle card counts the big goals ahead, on pace and behind, from the cycle\'s milestones against the days gone', async () => {
    await open('/goals');
    const card = screen.getByRole('region', { name: 'الدورة 1' });
    const count = (kind: string) => card.querySelector(`[data-pace="${kind}"] .pace-n`)?.textContent;
    // day 11 of 57: G-01, G-06 and G-07 have done one of two, G-08 and G-04 none of one
    expect(count('ahead')).toBe('3');
    expect(count('on')).toBe('0');
    expect(count('behind')).toBe('2');
    expect(card.textContent).toContain('أُنجز 38%');
    expect(card.textContent).toContain('مضى 19%');
  });

  it('the card plots the progress against the time gone: the share done fills the bar, a mark stands at the days gone', async () => {
    await open('/goals');
    const card = screen.getByRole('region', { name: 'الدورة 1' });
    const chart = within(card).getByRole('img', { name: 'أُنجز 38% من محطات الدورة، ومضى 19% من أيامها' });
    // from the inline start (the right in RTL): 3 of 8 milestones done fill 37.5%, the mark stands at day 11 of 57
    expect(parseFloat(chart.querySelector('.bar-fill')?.getAttribute('width') ?? '')).toBeCloseTo(37.5, 1);
    expect(parseFloat(chart.querySelector('.bar-fill')?.getAttribute('x') ?? '')).toBeCloseTo(100 - 37.5, 1);
    expect(parseFloat(chart.querySelector('.pace-mark')?.getAttribute('x1') ?? '')).toBeCloseTo(100 - (100 * 11) / 57, 1);
  });

  it('the pace of the cycle is the same with «الجارية» on', async () => {
    await open('/goals?active=1');
    const card = screen.getByRole('region', { name: 'الدورة 1' });
    expect(card.querySelector('[data-pace="ahead"] .pace-n')?.textContent).toBe('3');
    expect(card.textContent).toContain('أُنجز 38%');
  });
});

describe('«الأقرب استحقاقاً»: done and a new date in the row (V3-07)', () => {
  it('«إنجاز» marks the milestone done with one PATCH and reads the plan again; «تراجع» undoes that change through the log', async () => {
    await open('/goals?view=due');
    const reads = goalReads;
    const row = document.querySelector('[data-due="m-late"]') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'إنجاز: مراجعة الميزانية' }));
    await waitFor(() => expect(milestonePatches).toEqual([{ id: 'm-late', body: { done: true } }]));
    await waitFor(() => expect(goalReads).toBeGreaterThan(reads));
    fireEvent.click(await screen.findByRole('button', { name: 'تراجع' }));
    // the guarded undo of the change this edit made, never a second PATCH over whatever is there now
    await waitFor(() => expect(undone).toEqual(['c-0-done']));
    expect(milestonePatches).toHaveLength(1);
    // the plan is read again and the milestone is back in the list
    await waitFor(() => expect(document.querySelector('[data-due="m-late"]')).not.toBeNull());
  });

  it('«نقل الموعد» asks a new date and sends it; «تراجع» undoes that change through the log', async () => {
    await open('/goals?view=due');
    const row = document.querySelector('[data-due="m-late"]') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'نقل الموعد: مراجعة الميزانية' }));
    const dialog = screen.getByRole('dialog', { name: 'نقل الموعد' });
    fireEvent.input(within(dialog).getByLabelText('الموعد الجديد'), { target: { value: '2026-11-20' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(milestonePatches).toEqual([{ id: 'm-late', body: { due_date: '2026-11-20' } }]));
    await waitFor(() => expect(document.querySelector('[data-due="m-late"] .due-meta')?.textContent).toContain(fmt.day('2026-11-20')));
    fireEvent.click(await screen.findByRole('button', { name: 'تراجع' }));
    await waitFor(() => expect(undone).toEqual(['c-0-due_date']));
    expect(milestonePatches).toHaveLength(1);
    // the old date is back on the row
    await waitFor(() => expect(document.querySelector('[data-due="m-late"] .due-meta')?.textContent).toContain(fmt.day('2026-11-08')));
  });

  it('a date saved unchanged writes nothing and offers no «تراجع»: never the undo of an earlier edit', async () => {
    await open('/goals?view=due');
    const move = async (day: string): Promise<void> => {
      const row = document.querySelector('[data-due="m-late"]') as HTMLElement;
      fireEvent.click(within(row).getByRole('button', { name: 'نقل الموعد: مراجعة الميزانية' }));
      const dialog = await screen.findByRole('dialog', { name: 'نقل الموعد' });
      fireEvent.input(within(dialog).getByLabelText('الموعد الجديد'), { target: { value: day } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'نقل الموعد' })).toBeNull());
    };
    await move('2026-11-20');
    await screen.findByRole('button', { name: 'تراجع' });
    await waitFor(() => expect(document.querySelector('[data-due="m-late"] .due-meta')?.textContent).toContain(fmt.day('2026-11-20')));
    await move('2026-11-20');
    expect(milestonePatches).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'تراجع' })).toBeNull();
    expect(undone).toEqual([]);
  });

  it('after «إنجاز» the focus goes on to the next row', async () => {
    await open('/goals?view=due');
    const row = document.querySelector('[data-due="m-late"]') as HTMLElement;
    const next = document.querySelector('[data-due="m-blood"]') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'إنجاز: مراجعة الميزانية' }));
    await waitFor(() => expect(document.activeElement).toBe(within(next).getByRole('link', { name: 'فحص الدم السنوي' })));
  });

  it('«تراجع» refused by the server (a newer change of the field) says so and writes nothing', async () => {
    await open('/goals?view=due');
    undoStatus = 409;
    const row = document.querySelector('[data-due="m-late"]') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'إنجاز: مراجعة الميزانية' }));
    fireEvent.click(await screen.findByRole('button', { name: 'تراجع' }));
    expect(await screen.findByText(NOT_UNDOABLE)).toBeTruthy();
    expect(undone).toEqual([]);
    expect(milestonePatches).toHaveLength(1);
  });

  it('«تراجع» after a newer change of the same field written elsewhere is refused: that change stays', async () => {
    await open('/goals?view=due');
    const row = document.querySelector('[data-due="m-late"]') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'نقل الموعد: مراجعة الميزانية' }));
    const dialog = await screen.findByRole('dialog', { name: 'نقل الموعد' });
    fireEvent.input(within(dialog).getByLabelText('الموعد الجديد'), { target: { value: '2026-11-25' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    const undo = await screen.findByRole('button', { name: 'تراجع' });
    writeElsewhere('m-late', 'due_date', '2026-12-01');
    fireEvent.click(undo);
    expect(await screen.findByText(NOT_UNDOABLE)).toBeTruthy();
    expect(undone).toEqual([]);
    expect(held.get('m-late')?.due_date).toBe('2026-12-01');
  });

  it('when the done row was the last one the focus stays in the report, never on a removed row', async () => {
    const base = goals();
    await open('/goals?view=due', { goals: { ...base, milestones: base.milestones.filter((m) => m.page_id === 'm-late') } });
    const row = document.querySelector('[data-due="m-late"]') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'إنجاز: مراجعة الميزانية' }));
    await waitFor(() => expect(document.querySelector('[data-due="m-late"]')).toBeNull());
    // the next place still drawn: the heading of a section left (here the late habits), else the report itself
    await waitFor(() => {
      const report = document.querySelector('.due') as HTMLElement;
      const at = document.activeElement as HTMLElement;
      expect(at.isConnected && report.contains(at)).toBe(true);
      expect(at === report || at.classList.contains('due-heading')).toBe(true);
    });
  });

  describe('the late habits of the goals (3.7)', () => {
    // daily habits never logged since the plan began: each is late (a scheduled day left without a log)
    const HABITS = [
      habit('h_goal', 'عادة هدف جارٍ', { outcome: 'G-00000008' }),
      habit('h_card', 'عادة بطاقة', { goal_ref: 'c-health' }),
      habit('h_over', 'عادة هدف منتهٍ', { outcome: 'G-00000001' }),
      habit('h_free', 'عادة بلا هدف'),
    ];
    const names = (section: HTMLElement): string[] => [...section.querySelectorAll('a')].map((a) => a.textContent ?? '');

    it('are listed, each a link to its habit with the name of its goal; a habit of no goal is not', async () => {
      await open('/goals?view=due', { habits: HABITS });
      const section = await screen.findByRole('region', { name: /^عادات قيد الاستحقاق/ });
      expect(names(section)).toEqual(['عادة هدف جارٍ', 'عادة بطاقة', 'عادة هدف منتهٍ']);
      expect(within(section).getByRole('link', { name: 'عادة هدف جارٍ' }).getAttribute('href')).toBe('/habits/h_goal');
      const row = section.querySelector('[data-due-habit="h_goal"]') as HTMLElement;
      expect(row.querySelector('.due-main .badge')?.textContent).toBe(OUTCOME_TITLES['G-00000008']);
      expect(row.querySelector('.due-meta')?.textContent).toBe('قيد الاستحقاق');
    });

    it('«الجارية» leaves out the habits of a goal that is over', async () => {
      const base = goals();
      const plan = { ...base, outcomes: base.outcomes.map((o, i) => (i === 0 ? { ...o, status: 'مكتمل' } : o)) };
      await open('/goals?view=due&active=1', { goals: plan, habits: HABITS });
      const section = await screen.findByRole('region', { name: /^عادات قيد الاستحقاق/ });
      expect(names(section)).not.toContain('عادة هدف منتهٍ');
      expect(names(section)).toContain('عادة هدف جارٍ');
    });
  });

  it('a new date that moves the row to another section hands the focus to the moved row, not to the page', async () => {
    await open('/goals?view=due');
    const row = document.querySelector('[data-due="m-late"]') as HTMLElement;
    within(row).getByRole('button', { name: 'نقل الموعد: مراجعة الميزانية' }).focus();
    fireEvent.click(within(row).getByRole('button', { name: 'نقل الموعد: مراجعة الميزانية' }));
    const dialog = await screen.findByRole('dialog', { name: 'نقل الموعد' });
    fireEvent.input(within(dialog).getByLabelText('الموعد الجديد'), { target: { value: '2026-11-25' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    // from «متأخرة» to «القادمة»: the row is drawn anew there
    await waitFor(() => expect(document.querySelector('#due-next')?.closest('section')?.querySelector('[data-due="m-late"]')).not.toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(document.querySelector('[data-due="m-late"]') as HTMLElement).getByRole('button', { name: 'نقل الموعد: مراجعة الميزانية' }),
      ),
    );
  });

  it('a late task moved to a coming day leaves the list: the focus goes on to the next row', async () => {
    const FIRST = serverTask({ n: 1, title: 'إرسال التقرير', due_day: '2026-11-05', goal_ref: 'G-00000008' });
    const SECOND = serverTask({ n: 2, title: 'تجديد الاشتراك', due_day: '2026-11-06', goal_ref: 'G-00000008' });
    await open('/goals?view=due', { tasks: [FIRST, SECOND], habits: [] });
    const section = await screen.findByRole('region', { name: /^مهام متأخرة/ });
    fireEvent.click(within(section).getByRole('button', { name: 'نقل الموعد: إرسال التقرير' }));
    const dialog = await screen.findByRole('dialog', { name: 'نقل الموعد' });
    fireEvent.input(within(dialog).getByLabelText('الموعد الجديد'), { target: { value: '2026-11-20' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(within(section).queryByText('إرسال التقرير')).toBeNull());
    await waitFor(() => expect(section.contains(document.activeElement)).toBe(true));
    expect(document.activeElement?.closest('li')?.textContent).toContain('تجديد الاشتراك');
  });

  it('when the tasks could not be read the report never says that nothing is due: it says so, with a retry', async () => {
    await open('/goals?view=due', { goals: { ...goals(), milestones: [] }, habits: [], tasksFail: true });
    expect(await screen.findByText('تعذّرت قراءة المهام أو العادات الآن.')).toBeTruthy();
    expect(document.querySelector('.due-none')).toBeNull();
    const reads = fetchMock.mock.calls.filter(([input]) => new URL((input as Request).url).pathname === '/v1/tasks').length;
    fireEvent.click(within(document.querySelector('.due') as HTMLElement).getByRole('button', { name: 'إعادة المحاولة' }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([input]) => new URL((input as Request).url).pathname === '/v1/tasks').length).toBeGreaterThan(reads),
    );
  });

  it('milestones listed but the tasks could not be read: the notice with a retry stands above the list', async () => {
    await open('/goals?view=due', { habits: [], tasksFail: true });
    const notice = (await screen.findByText('تعذّرت قراءة المهام أو العادات الآن.')).closest('.due-unread') as HTMLElement;
    const report = document.querySelector('.due') as HTMLElement;
    const firstSection = report.querySelector('section') as HTMLElement;
    expect(firstSection).toBeTruthy();
    // above the list: the notice comes before the first section of milestones
    expect(notice.compareDocumentPosition(firstSection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(notice).getByRole('button', { name: 'إعادة المحاولة' })).toBeTruthy();
    expect(document.querySelector('.due-none')).toBeNull();
    const reads = fetchMock.mock.calls.filter(([input]) => new URL((input as Request).url).pathname === '/v1/tasks').length;
    fireEvent.click(within(notice).getByRole('button', { name: 'إعادة المحاولة' }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([input]) => new URL((input as Request).url).pathname === '/v1/tasks').length).toBeGreaterThan(reads),
    );
  });

  it('with late tasks and no milestone the report does not say that nothing is due', async () => {
    const LATE = serverTask({ n: 1, title: 'إرسال التقرير', due_day: '2026-11-05', goal_ref: 'G-00000008' });
    await open('/goals?view=due', { goals: { ...goals(), milestones: [] }, tasks: [LATE] });
    await screen.findByRole('region', { name: /^مهام متأخرة/ });
    expect(document.querySelector('.due-none')).toBeNull();
  });

  describe('«تراجع» once the change was sent (the outbox flushed before the undo)', () => {
    /** The outbox is sent as the sync does it: the server takes the batch, and holds `now` as the task. */
    const sendAll = async (served: GoalTaskOut[], now: GoalTaskOut): Promise<void> => {
      served.splice(0, served.length, now);
      const accept = async (): Promise<Response> => json({ accepted: [], duplicates: [] });
      expect((await flush(100, accept)).sent).toBe(1);
      expect(await listPending()).toHaveLength(0);
    };
    const savedOf = async () => (await listPending()).map((e) => e.payload as Record<string, unknown>);
    // the page notices a sent change at its poll: short here, so the test does not wait two seconds for it
    const poll = pollTimeouts.pendingMs;
    beforeEach(() => {
      pollTimeouts.pendingMs = 20;
    });
    afterEach(() => {
      pollTimeouts.pendingMs = poll;
    });

    it('a move: the old day goes back over the task as the server holds it now (a later title stays)', async () => {
      const TASK = serverTask({ n: 1, title: 'إرسال التقرير', due_day: '2026-11-05', goal_ref: 'G-00000008' });
      const served = [TASK];
      await open('/goals?view=due', { tasks: served, habits: [] });
      const section = await screen.findByRole('region', { name: /^مهام متأخرة/ });
      fireEvent.click(within(section).getByRole('button', { name: 'نقل الموعد: إرسال التقرير' }));
      const dialog = await screen.findByRole('dialog', { name: 'نقل الموعد' });
      fireEvent.input(within(dialog).getByLabelText('الموعد الجديد'), { target: { value: '2026-11-07' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
      const undo = await screen.findByRole('button', { name: 'تراجع' });
      // sent, and renamed elsewhere since: the page reads the tasks again
      await sendAll(served, { ...TASK, due_day: '2026-11-07', title: 'عنوان أحدث' });
      await within(section).findByText('عنوان أحدث');
      fireEvent.click(undo);
      await waitFor(async () => expect(await savedOf()).toHaveLength(1));
      expect(await savedOf()).toEqual([expect.objectContaining({ task_id: TASK.id, title: 'عنوان أحدث', due_day: '2026-11-05' })]);
    });

    it('«إنجاز»: the tick is cleared over the task as it is now, while it is still done', async () => {
      const TASK = serverTask({ n: 1, title: 'إرسال التقرير', due_day: '2026-11-05', goal_ref: 'G-00000008' });
      const served = [TASK];
      await open('/goals?view=due', { tasks: served, habits: [] });
      const section = await screen.findByRole('region', { name: /^مهام متأخرة/ });
      fireEvent.click(within(section).getByRole('button', { name: 'إنجاز: إرسال التقرير' }));
      const undo = await screen.findByRole('button', { name: 'تراجع' });
      await sendAll(served, { ...TASK, done_at: '2026-11-10T09:00:00Z' });
      fireEvent.click(undo);
      await waitFor(async () => expect(await listPending()).toHaveLength(1));
      expect((await listPending())[0]).toMatchObject({ payload: expect.objectContaining({ task_id: TASK.id, done: false }) });
    });

    it('«إنجاز» opened again elsewhere since: nothing is written, and it says so', async () => {
      const TASK = serverTask({ n: 1, title: 'إرسال التقرير', due_day: '2026-11-05', goal_ref: 'G-00000008' });
      const served = [TASK];
      await open('/goals?view=due', { tasks: served, habits: [] });
      const section = await screen.findByRole('region', { name: /^مهام متأخرة/ });
      fireEvent.click(within(section).getByRole('button', { name: 'إنجاز: إرسال التقرير' }));
      const undo = await screen.findByRole('button', { name: 'تراجع' });
      // sent, then opened again on another device: the task is open on the server
      await sendAll(served, { ...TASK });
      // read again: the task is open, so it is back among the late ones
      const back = await screen.findByRole('region', { name: /^مهام متأخرة/ });
      await within(back).findByRole('button', { name: 'إنجاز: إرسال التقرير' });
      fireEvent.click(undo);
      await waitFor(() => expect(document.querySelector('.toast-message')?.textContent).toBe(`${CHANGED_SINCE}: إرسال التقرير`));
      expect(await listPending()).toHaveLength(0);
    });
  });

  it('the late tasks of a goal are rows too: done is queued, «تراجع» takes it back; a task of no goal or not late is not listed', async () => {
    const LATE = serverTask({ n: 1, title: 'إرسال التقرير', due_day: '2026-11-05', goal_ref: 'G-00000008' });
    const LOOSE = serverTask({ n: 2, title: 'مهمة بلا هدف', due_day: '2026-11-05' });
    const SOON = serverTask({ n: 3, title: 'مهمة قادمة', due_day: '2026-11-20', goal_ref: 'G-00000008' });
    await open('/goals?view=due', { tasks: [LATE, LOOSE, SOON] });
    const section = await screen.findByRole('region', { name: /^مهام متأخرة/ });
    expect(within(section).getAllByRole('listitem').map((li) => li.querySelector('.due-main')?.textContent)).toEqual([
      expect.stringContaining('إرسال التقرير'),
    ]);
    fireEvent.click(within(section).getByRole('button', { name: 'إنجاز: إرسال التقرير' }));
    await waitFor(async () => expect((await listPending()).length).toBe(1));
    fireEvent.click(await screen.findByRole('button', { name: 'تراجع' }));
    await waitFor(async () => expect(await listPending()).toHaveLength(0));
  });
});

describe('the goals table on a phone (V3-07, 3.7.3)', () => {
  it('each cell carries its column name, so a row can stand as a card; the table keeps its roles', async () => {
    await open('/goals?view=table&table=milestones');
    const table = document.querySelector('.goals-table .data-table') as HTMLElement;
    await waitFor(() => expect(table.querySelectorAll('tbody tr').length).toBeGreaterThan(0));
    const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent);
    const first = table.querySelector('tbody tr') as HTMLElement;
    expect([...first.querySelectorAll('td')].map((td) => td.getAttribute('data-label'))).toEqual(heads);
    expect(first.getAttribute('role')).toBe('row');
    expect(first.querySelector('td')?.getAttribute('role')).toBe('cell');
  });

  it('under 640px the rows are cards: the head is hidden from sight and each cell shows its column name', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../../src/pages/goals/goals.css'), 'utf8');
    const phone = css.split('@media (width < 640px)').slice(1).join('');
    expect(phone).toMatch(/\.goals-table \.data-table tr\s*\{[^}]*display:\s*grid/);
    expect(phone).toMatch(/\.goals-table \.data-table td::before\s*\{[^}]*content:\s*attr\(data-label\)/);
  });
});

describe('«الجارية» narrows every view (V3-07)', () => {
  const plan = () => {
    const base = goals();
    return { ...base, outcomes: base.outcomes.map((o, i) => (i === 0 ? { ...o, status: 'مكتمل' } : o)) };
  };

  it('the due view leaves out the milestones of a goal that is over', async () => {
    await open('/goals?view=due&active=1', { goals: plan() });
    expect(document.querySelector('[data-due="m-blood"]')).toBeNull();
    expect(document.querySelector('[data-due="m-late"]')).not.toBeNull();
  });

  it('without the filter they are listed', async () => {
    await open('/goals?view=due', { goals: plan() });
    expect(document.querySelector('[data-due="m-blood"]')).not.toBeNull();
  });

  it('the late tasks of a goal that is over leave the due view too; without the filter they stay', async () => {
    const OVER = serverTask({ n: 4, title: 'مهمة هدف منتهٍ', due_day: '2026-11-05', goal_ref: 'G-00000001' });
    const LIVE = serverTask({ n: 5, title: 'مهمة هدف جارٍ', due_day: '2026-11-05', goal_ref: 'G-00000008' });
    await open('/goals?view=due&active=1', { goals: plan(), tasks: [OVER, LIVE] });
    const section = await screen.findByRole('region', { name: /^مهام متأخرة/ });
    expect(within(section).queryByText('مهمة هدف منتهٍ')).toBeNull();
    expect(within(section).getByText('مهمة هدف جارٍ')).toBeTruthy();
    cleanup();
    await open('/goals?view=due', { goals: plan(), tasks: [OVER, LIVE] });
    const all = await screen.findByRole('region', { name: /^مهام متأخرة/ });
    expect(within(all).getByText('مهمة هدف منتهٍ')).toBeTruthy();
  });

  it('the table of milestones leaves them out too', async () => {
    await open('/goals?view=table&table=milestones&active=1', { goals: plan() });
    const view = document.querySelector('.goals-view') as HTMLElement;
    await waitFor(() => expect(within(view).getByText('مراجعة الميزانية')).toBeTruthy());
    expect(within(view).queryByText('فحص الدم السنوي')).toBeNull();
  });

  it('a late milestone on the roadmap wears the neutral late hue, not the old amber', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../../src/pages/goals/timeline/roadmap.css'), 'utf8');
    expect(css).not.toMatch(/--c-amber/);
    expect(css).toMatch(/\.rm-dot-late\s*\{[^}]*stroke:\s*var\(--late\)/);
  });

  it('a change of the roadmap\'s scale keeps the filter', async () => {
    await open('/goals?view=timeline&active=1', { goals: plan() });
    fireEvent.click(screen.getByRole('radio', { name: 'سنوي' }));
    await waitFor(() => expect(location.search).toContain('scale=year'));
    expect(location.search).toContain('active=1');
  });
});
