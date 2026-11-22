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
  notion_edited_at: null,
  habits: [],
  habits_adherence_avg: null,
  milestones_total: 0,
  milestones_done: 0,
  tasks_total: 0,
  tasks_done: 0,
  indicator: null,
  pending: [],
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
