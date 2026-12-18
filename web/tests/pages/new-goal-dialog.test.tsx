// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MADE_BUT_NOT_SHOWN, NewGoalDialog } from '../../src/pages/goals/NewGoalDialog';

// R-handover m-18: the dialog closed before onCreated settled, so a failed refresh after the row was
// made showed nowhere (the dialog was gone), and the person saw a plan without the new row.

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const CARD = {
  page_id: 'c-new',
  title: 'بطاقة',
  status: null,
  outcome_codes: [],
  target_date: null,
  next_step: null,
  updated_at: null,
  habits: [],
  habits_adherence_avg: null,
  milestones_total: 0,
  milestones_done: 0,
  tasks_total: 0,
  tasks_done: 0,
  indicator: null,
};

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => json(CARD, 201)));
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function open(onCreated: () => Promise<void> | void) {
  const onClose = vi.fn();
  render(<NewGoalDialog kind="card" outcomes={[]} online onClose={onClose} onCreated={onCreated} />);
  fireEvent.input(screen.getByLabelText(/العنوان/), { target: { value: 'بطاقة' } });
  return { onClose, save: () => fireEvent.click(screen.getByRole('button', { name: 'حفظ' })) };
}

describe('NewGoalDialog: closing waits for the page to be updated (R-handover m-18)', () => {
  it('closes only after onCreated has settled', async () => {
    let settle!: () => void;
    const { onClose, save } = open(() => new Promise<void>((resolve) => (settle = resolve)));
    save();
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onClose).not.toHaveBeenCalled();
    settle();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('when onCreated rejects the dialog stays, says the row was made, and does not make it twice', async () => {
    const { onClose, save } = open(() => Promise.reject(new Error('refresh failed')));
    save();
    await screen.findByText(MADE_BUT_NOT_SHOWN);
    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: 'حفظ' }) as HTMLButtonElement).disabled).toBe(true);
    save();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('NewGoalDialog: a new big goal (V3-07, D-096)', () => {
  const sent = (): { url: string; method: string; body: unknown }[] =>
    (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map(([req]) => {
      const r = req as Request;
      return { url: new URL(r.url).pathname, method: r.method, body: undefined };
    });

  function openOutcome() {
    const onClose = vi.fn();
    const onCreated = vi.fn();
    render(<NewGoalDialog kind="outcome" outcomes={[]} online onClose={onClose} onCreated={onCreated} />);
    return { onClose, onCreated };
  }

  it('is titled «هدف كبير جديد» and asks a title, a target date and an optional domain, with no outcome to pick', () => {
    openOutcome();
    expect(screen.getByRole('dialog', { name: 'هدف كبير جديد' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: /العنوان/ })).toBeTruthy();
    expect(screen.getByLabelText(/الموعد المستهدف/)).toBeTruthy();
    const domain = screen.getByRole('combobox', { name: /المجال/ }) as HTMLSelectElement;
    expect([...domain.options].map((o) => o.value)).toEqual(['', 'career', 'health', 'mind', 'science']);
    expect(screen.queryByRole('combobox', { name: /المخرج/ })).toBeNull();
  });

  it('a target date is required for a big goal: without one nothing is sent', async () => {
    openOutcome();
    fireEvent.input(screen.getByRole('textbox', { name: /العنوان/ }), { target: { value: 'صحة أفضل' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    expect(await screen.findByText('الموعد المستهدف مطلوب.')).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('saving posts the title, the date and the domain to /v1/outcomes, then closes', async () => {
    let body: unknown;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (req: Request) => {
        body = await req.clone().json();
        return json({ code: 'G-0a1b2c3d', title: 'صحة أفضل' }, 201);
      }),
    );
    const { onClose, onCreated } = openOutcome();
    fireEvent.input(screen.getByRole('textbox', { name: /العنوان/ }), { target: { value: '  صحة أفضل ' } });
    fireEvent.input(screen.getByLabelText(/الموعد المستهدف/), { target: { value: '2027-06-30' } });
    fireEvent.change(screen.getByRole('combobox', { name: /المجال/ }), { target: { value: 'health' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onCreated).toHaveBeenCalledTimes(1);
    expect(sent().map((c) => [c.method, c.url])).toEqual([['POST', '/v1/outcomes']]);
    expect(body).toEqual({ title: 'صحة أفضل', target_date: '2027-06-30', domain: 'health' });
  });

  it('with no domain chosen the body has none', async () => {
    let body: unknown;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (req: Request) => {
        body = await req.clone().json();
        return json({ code: 'G-0a1b2c3d' }, 201);
      }),
    );
    const { onClose } = openOutcome();
    fireEvent.input(screen.getByRole('textbox', { name: /العنوان/ }), { target: { value: 'تعلّم' } });
    fireEvent.input(screen.getByLabelText(/الموعد المستهدف/), { target: { value: '2027-06-30' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(body).toEqual({ title: 'تعلّم', target_date: '2027-06-30' });
  });
});
