// @vitest-environment happy-dom
// SEC-7 (the habit editor): a goal's draft (`POST /v1/goals/{ref}/to-habit`) fills the form when its reply
// comes, from the link of a goal page (`?goal=`) or from a pick in «من هدف». A change of person in this tab
// while the draft is out (a pairing, a confirmed switch: no `held`) must not put A's draft into B's form.
import 'fake-indexeddb/auto';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider, Route, Router } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import type { components } from '../../src/api/schema';
import HabitEditorPage from '../../src/pages/habits/editor';
import { closeDb } from '../../src/sync/outbox';
import { setCurrentUser } from '../../src/sync/scope';
import { becomeB, freshDevice } from '../helpers/scope-fixtures';
import { DAY, NOON_RIYADH } from '../helpers/today-fixtures';
import { tokenFor, USER_A } from '../helpers/tokens';

type Draft = components['schemas']['HabitDraft'];
type Overview = components['schemas']['OverviewOut'];

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const OVERVIEW: Overview = {
  outcomes: [
    {
      code: 'G-00000007',
      title: 'إتقان الإنجليزية',
      track: 'مهني',
      target_date: '2027-12-31',
      status: 'جارٍ',
      milestones_total: 4,
      milestones_done: 1,
      completion: 0.25,
      habits: [],
      next_milestone: { page_id: 'ms-7', title: 'اختبار المستوى', due_date: '2026-12-20', cycle_no: 2 },
    },
  ],
  cards: [],
};

const DRAFT: Draft = {
  title_ar: 'مسودة الشخص الأول',
  goal_ref: 'ms-7',
  outcome: 'G-00000007',
  ac_ref: null,
  kind: 'duration',
  unit: 'min',
  target_per_period: 120,
  period: 'week',
  schedule_kind: 'every_day',
  weekday_mask: null,
  every_n: null,
  anchor_day: null,
  anchor: 'free',
  start_day: DAY,
  end_day: null,
  polarity: 'build',
  identity_text: null,
  reminders: [],
};

let hold: { release: (res: Response) => void } | null;
let drafts: number;
/** The editor's reads, and the draft; `held` keeps the draft's reply until the test releases it. */
function serve(held: boolean): void {
  hold = null;
  drafts = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const { pathname } = new URL(request.url);
      if (pathname === '/v1/overview') return json(OVERVIEW);
      if (pathname === '/v1/habits') return json([]);
      if (pathname === '/v1/habit-logs') return json({ logs: [] });
      if (pathname === '/v1/indicators') return json({ items: [] });
      if (pathname === '/v1/goals/ms-7/to-habit') {
        drafts += 1;
        if (held && drafts === 1) return new Promise<Response>((resolve) => (hold = { release: resolve }));
        return json(DRAFT);
      }
      return json({ detail: 'not found' }, 404);
    }),
  );
}

beforeEach(() => {
  freshDevice();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
});
afterEach(() => {
  cleanup();
  clearAccessToken();
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

function mount(path: string): void {
  history.replaceState(null, '', path);
  render(
    <LocationProvider>
      <Router>
        <Route path="/habits/new" component={HabitEditorPage} />
        <Route default component={() => <p>غير موجود</p>} />
      </Router>
    </LocationProvider>,
  );
}
const title = (): string => (screen.getByLabelText('العنوان') as HTMLInputElement).value;
const goalButton = (): Promise<HTMLElement> => screen.findByRole('button', { name: /G-00000007.*اختبار المستوى/ });
/** The form as it opens: a yes/no habit with no title, linked to no goal. */
function untouched(): void {
  expect(title()).toBe('');
  expect(screen.getByRole('radio', { name: 'نعم أو لا' }).getAttribute('aria-checked')).toBe('true');
  expect(screen.queryByText(/يخدم/)).toBeNull();
}
/** Lets the held draft be reached, switches to B, then answers it with A's draft. */
async function switchWhileDrafting(): Promise<void> {
  await vi.waitFor(() => expect(hold).not.toBeNull());
  becomeB();
  hold?.release(json(DRAFT));
  // the reply, had it been taken, would have filled the form by now
  await new Promise((resolve) => setTimeout(resolve, 50));
}

describe('a goal draft whose person changes while it is out', () => {
  it('the link of a goal page: A’s draft does not fill the form after a switch in this tab', async () => {
    serve(true);
    mount('/habits/new?goal=ms-7');
    await screen.findByRole('heading', { level: 1, name: 'عادة جديدة' });
    await switchWhileDrafting();

    untouched();
  });

  it('a pick in «من هدف»: A’s draft does not fill the form after a switch in this tab', async () => {
    serve(true);
    mount('/habits/new');
    await screen.findByRole('heading', { level: 1, name: 'عادة جديدة' });
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'المصدر' })).getByRole('radio', { name: 'من هدف' }));
    fireEvent.click(await goalButton());
    await switchWhileDrafting();

    untouched();
  });

  it('control: with A in force the same draft fills the form, from the link and from a pick', async () => {
    serve(false);
    mount('/habits/new?goal=ms-7');
    await screen.findByRole('heading', { level: 1, name: 'عادة جديدة' });
    await waitFor(() => expect(title()).toBe(DRAFT.title_ar));
    expect(screen.getByRole('radio', { name: 'مدة' }).getAttribute('aria-checked')).toBe('true');
    cleanup();

    mount('/habits/new');
    await screen.findByRole('heading', { level: 1, name: 'عادة جديدة' });
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'المصدر' })).getByRole('radio', { name: 'من هدف' }));
    fireEvent.click(await goalButton());
    await waitFor(() => expect(title()).toBe(DRAFT.title_ar));
  });
});
