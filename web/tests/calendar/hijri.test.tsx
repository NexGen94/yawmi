// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider } from 'preact-iso';
import { afterEach, describe, expect, it } from 'vitest';

import { kvGet, kvSet } from '../../src/data/cache';
import { fmt } from '../../src/lib/format';
import CalendarPage from '../../src/pages/calendar';
import { getHijri, resetHijriMemory } from '../../src/settings/hijri';
import { closeDb } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { habit, useCalendarHarness } from '../helpers/calendar-fixtures';

// The Hijri (Umm al-Qura) date beside every Gregorian one, and the switch that hides it. The choice
// lives on this device (the kv store), like the digits setting; there is no server pref.

const server = useCalendarHarness();

const HIJRI_TEXT = /جمادى|هـ/;

function page(): ReturnType<typeof render> {
  return render(
    <LocationProvider>
      <CalendarPage />
    </LocationProvider>,
  );
}

async function openPage(search: string): Promise<ReturnType<typeof render>> {
  history.replaceState(null, '', `/calendar${search}`);
  const view = page();
  await screen.findByRole('heading', { level: 1, name: 'التقويم' });
  await screen.findByRole('switch', { name: 'الهجري بجانب الميلادي' });
  return view;
}

const hijriSwitch = (): HTMLElement => screen.getByRole('switch', { name: 'الهجري بجانب الميلادي' });

// Signing out does not reload the page, so one tab can serve two people in turn: the choice is theirs
// (their own database), and the next person must not inherit it (W12 fix round 1).
const PERSON_A = '0193a000-0000-7000-8000-00000000000a';
const PERSON_B = '0193a000-0000-7000-8000-00000000000b';
afterEach(() => {
  setCurrentUser(null);
  localStorage.clear();
  loadScope();
});

describe('the Hijri date', () => {
  it('is on for a fresh device, and shows in the header, the cells, the panel and the live sentence', async () => {
    server.items = [habit('2026-11-10', 'done')];
    await openPage('?view=month&day=2026-11-10');
    await screen.findByRole('grid');
    expect(hijriSwitch().getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('group', { name: 'التنقل في التقويم' }).textContent).toMatch(HIJRI_TEXT);
    const cell = screen.getAllByRole('gridcell').find((c) => c.getAttribute('data-day') === '2026-11-10');
    expect(cell?.querySelector('.cal-name')?.textContent).toContain(fmt.hijri('2026-11-10'));
    expect(screen.getByRole('heading', { level: 2, name: new RegExp(fmt.day('2026-11-10')) }).textContent).toContain(fmt.hijri('2026-11-10'));
    expect(document.querySelector('.cal-sel')?.textContent).toContain(fmt.hijri('2026-11-10'));
  });

  it('hijri_toggle_off_hides_and_persists', async () => {
    const first = await openPage('?view=month&day=2026-11-10');
    fireEvent.click(hijriSwitch());
    await waitFor(() => expect(hijriSwitch().getAttribute('aria-checked')).toBe('false'));
    expect(document.body.textContent ?? '').not.toMatch(HIJRI_TEXT);
    for (const cell of screen.getAllByRole('gridcell')) {
      expect(cell.querySelector('.cal-name')?.textContent ?? '').not.toMatch(HIJRI_TEXT);
      expect(cell.querySelector('.cal-hj')).toBeNull();
    }
    await waitFor(async () => expect(await kvGet('hijri')).toBe(false));

    // the device remembers: a new visit (the in-memory value forgotten, the saved one read back)
    // still has it off
    first.unmount();
    resetHijriMemory();
    expect(getHijri()).toBe(true);
    await openPage('?view=month&day=2026-11-10');
    await waitFor(() => expect(hijriSwitch().getAttribute('aria-checked')).toBe('false'));
    expect(document.body.textContent ?? '').not.toMatch(HIJRI_TEXT);
  });

  // W12 fix round 1 (SHOULD): the saved choice is read from the device after the first frame. A page that
  // drew the Hijri date at once and took it away a moment later would show it to someone who turned it off.
  it('never draws the Hijri date on a device that has it off: not in the first frame, not before the choice is read', async () => {
    await kvSet('hijri', false);
    resetHijriMemory();
    history.replaceState(null, '', '/calendar?view=month&day=2026-11-10');
    page();
    expect(document.body.textContent ?? '').not.toMatch(HIJRI_TEXT);
    // the switch is not on the page until the choice is known, and then it is already off
    const control = await screen.findByRole('switch', { name: 'الهجري بجانب الميلادي' });
    expect(control.getAttribute('aria-checked')).toBe('false');
    expect(document.body.textContent ?? '').not.toMatch(HIJRI_TEXT);
    await screen.findByRole('grid');
    expect(document.body.textContent ?? '').not.toMatch(HIJRI_TEXT);
  });

  it('is on again on a device that has nothing saved', async () => {
    await openPage('?view=week&day=2026-11-10');
    fireEvent.click(hijriSwitch());
    await waitFor(() => expect(hijriSwitch().getAttribute('aria-checked')).toBe('false'));
    await waitFor(async () => expect(await kvGet('hijri')).toBe(false));
    document.body.replaceChildren();
    closeDb();
    Object.assign(globalThis, { indexedDB: new IDBFactory() });
    resetHijriMemory();
    await openPage('?view=week&day=2026-11-10');
    expect(hijriSwitch().getAttribute('aria-checked')).toBe('true');
  });

  it('is gone from the agenda too when it is off, and back when it is on', async () => {
    server.items = [habit('2026-11-10', 'done')];
    await openPage('?view=agenda&day=2026-11-10');
    const headings = await screen.findAllByRole('heading', { level: 2 });
    expect(headings.length).toBeGreaterThanOrEqual(14);
    expect(headings.every((h) => HIJRI_TEXT.test(h.textContent ?? ''))).toBe(true);
    await act(async () => {
      fireEvent.click(hijriSwitch());
    });
    await waitFor(() => expect(screen.getAllByRole('heading', { level: 2 }).some((h) => HIJRI_TEXT.test(h.textContent ?? ''))).toBe(false));
  });

  it('is per person: off for one, on for the next who signs in on the same tab, and off again for the first', async () => {
    setCurrentUser(PERSON_A);
    await openPage('?view=month&day=2026-11-10');
    fireEvent.click(hijriSwitch());
    await waitFor(() => expect(hijriSwitch().getAttribute('aria-checked')).toBe('false'));
    await waitFor(async () => expect(await kvGet('hijri')).toBe(false));

    setCurrentUser(PERSON_B);
    await waitFor(() => expect(hijriSwitch().getAttribute('aria-checked')).toBe('true'));
    expect(document.body.textContent ?? '').toMatch(HIJRI_TEXT);

    setCurrentUser(PERSON_A);
    await waitFor(() => expect(hijriSwitch().getAttribute('aria-checked')).toBe('false'));
    expect(document.body.textContent ?? '').not.toMatch(HIJRI_TEXT);
  });
});
