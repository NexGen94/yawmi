// @vitest-environment happy-dom
// V3-03 review, round 2: «هذا الأسبوع» does not draw tasks it could not read as if they were fresh. A fresh visit that gets
// HTTP 500 shows the copy saved on this device under the same dated banner as the tasks page, with «إعادة المحاولة».
import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { describe, expect, it, vi } from 'vitest';

import { scopeTicket, writeCache } from '../../src/data/cache';
import WeekPage from '../../src/pages/week';
import { TASKS_KEY } from '../../src/tasks/useTasks';
import { serverTask } from '../tasks/fixtures';
import { useWeekHarness } from './harness';

vi.mock('../../src/sync/outbox', async (original) => {
  const real = await original<typeof import('../../src/sync/outbox')>();
  return { ...real, scheduleFlush: vi.fn() };
});

const server = useWeekHarness();

async function open(): Promise<void> {
  history.replaceState(null, '', '/week');
  render(
    <LocationProvider>
      <WeekPage />
    </LocationProvider>,
  );
  await screen.findByRole('heading', { level: 1, name: 'هذا الأسبوع' });
}

describe('week: tasks read with HTTP 500', () => {
  it('with a saved copy: the copy stays under the dated banner, and Retry brings the answer without leaving the page dark', async () => {
    const SAVED = serverTask({ n: 3, title: 'شراء هدية', due_day: '2026-11-10' });
    await writeCache(TASKS_KEY, [SAVED], scopeTicket());
    server.mode.tasks = 'error';
    await open();
    const card = await screen.findByRole('region', { name: 'مهام الأسبوع' });
    const banner = await within(card).findByRole('alert');
    expect(banner.textContent).toContain('تعذّر التحديث');
    expect(banner.textContent).toContain('آخر نسخة');
    expect(within(card).getByText('شراء هدية')).toBeTruthy();
    // the strip counts what the copy holds: the day of the saved task does not say «no tasks»
    const strip = screen.getByRole('list', { name: 'أيام الأسبوع' });
    const day = within(strip).getAllByRole('listitem').find((li) => li.getAttribute('data-day') === '2026-11-10') as HTMLElement;
    expect(within(day).queryByText('لا مهام')).toBeNull();

    server.mode.tasks = 'ok';
    server.tasks = [serverTask({ n: 4, title: 'مهمة من الخادم', due_day: '2026-11-10' })];
    fireEvent.click(within(card).getByRole('button', { name: 'إعادة المحاولة' }));
    await waitFor(() => expect(within(card).queryByRole('alert')).toBeNull());
    expect(within(card).getByText('مهمة من الخادم')).toBeTruthy();
    expect(within(card).queryByText('شراء هدية')).toBeNull();
  });

  it('with no saved copy: the failure alone, with Retry, and nothing drawn as a task', async () => {
    server.mode.tasks = 'error';
    await open();
    expect(await screen.findByRole('button', { name: 'إعادة المحاولة' })).toBeTruthy();
    expect(screen.queryByText('آخر نسخة')).toBeNull();
  });
});
