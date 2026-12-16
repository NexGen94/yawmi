// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { describe, expect, it, vi } from 'vitest';

import { item, useCalendarHarness } from '../helpers/calendar-fixtures';

// A task saved from «جديد» while a send is out, after that send's last (empty) read of the queue and
// before it settled: flush() then returns the send already out, which does not carry the task. The page
// flushes a second time before it asks the calendar again (V2-P10). The fetch mock cannot reach that
// window, since no request goes out on the empty read, so `flush` is stood in for here.

const hooks = vi.hoisted(() => ({ flush: null as null | (() => Promise<unknown>) }));

vi.mock('../../src/sync/outbox', async (original) => {
  const real = await original<typeof import('../../src/sync/outbox')>();
  return { ...real, flush: vi.fn((...args: Parameters<typeof real.flush>) => (hooks.flush ? hooks.flush() : real.flush(...args))) };
});

const { default: CalendarPage } = await import('../../src/pages/calendar');
const { NEW_WORDS } = await import('../../src/pages/calendar/NewSheet');

const server = useCalendarHarness();

describe('«جديد»: a task saved as a send already out settles', () => {
  it('is drawn: the page sends again before it asks the calendar', async () => {
    let calls = 0;
    hooks.flush = async () => {
      calls += 1;
      // the first answer is the send already out, which read the queue before the task was in it
      if (calls >= 2) server.items = [item({ kind: 'task', day: '2026-11-12', title: 'شراء هدية', source: 'gift' })];
      return { sent: calls >= 2 ? 1 : 0, offline: false, quarantined: 0 };
    };
    history.replaceState(null, '', '/calendar?view=week&day=2026-11-12&new=task');
    render(
      <LocationProvider>
        <CalendarPage />
      </LocationProvider>,
    );
    const box = await screen.findByRole('dialog', { name: NEW_WORDS.title });
    fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'شراء هدية' } });
    fireEvent.click(within(box).getByRole('button', { name: 'حفظ المهمة' }));
    await waitFor(() => expect((document.querySelector('[data-day="2026-11-12"]') as HTMLElement).textContent).toContain('شراء هدية'));
    hooks.flush = null;
  });
});
