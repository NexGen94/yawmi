// @vitest-environment happy-dom
import { render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { describe, expect, it } from 'vitest';

import CalendarPage from '../../src/pages/calendar';
import { summarize } from '../../src/pages/calendar/model';
import { daySentence, statusWord } from '../../src/pages/calendar/words';
import { item, TODAY, useCalendarHarness } from '../helpers/calendar-fixtures';

// One word for one thing: a past open task is «متأخرة» in the live sentence, in the panel's row and in the
// agenda; a task of today or later is «مستحقة» in all of them (W12 fix round 1).

const server = useCalendarHarness();

const PAST = '2026-11-08';
const task = (day: string, title: string, status: 'open' | 'done' = 'open') => item({ kind: 'task', day, title, status });

describe('the word for an open task', () => {
  it('is «متأخرة» for a past day in the sentence and in the row, and «مستحقة» from today on', () => {
    const past = task(PAST, 'تقرير');
    expect(daySentence(summarize(PAST, [past], TODAY))).toBe('مهمة متأخرة');
    expect(statusWord(past, TODAY)).toBe('متأخرة');
    const now = task(TODAY, 'فاتورة');
    expect(daySentence(summarize(TODAY, [now], TODAY))).toBe('مهمة مستحقة');
    expect(statusWord(now, TODAY)).toBe('مستحقة');
  });

  it('agrees with the plural and the dual', () => {
    const two = [task(PAST, 'أ'), task(PAST, 'ب')];
    expect(daySentence(summarize(PAST, two, TODAY))).toBe('مهمتان متأخرتان');
    const three = [task(PAST, 'أ'), task(PAST, 'ب'), task(PAST, 'ج')];
    expect(daySentence(summarize(PAST, three, TODAY))).toBe('3 مهام متأخرة');
  });

  it('is the same on the page: the live sentence and the day panel say «متأخرة» for 8 Nov, not «مستحقة»', async () => {
    server.items = [task(PAST, 'تقرير')];
    history.replaceState(null, '', `/calendar?view=month&day=${PAST}`);
    render(
      <LocationProvider>
        <CalendarPage />
      </LocationProvider>,
    );
    await screen.findByRole('table');
    await waitFor(() => expect(document.querySelector('.cal-sel')?.textContent ?? '').toContain('مهمة'));
    const sentence = document.querySelector('.cal-sel')?.textContent ?? '';
    expect(sentence).toContain('متأخرة');
    expect(sentence).not.toContain('مستحقة');
    // the day panel's row (the month cell names the task too since the V3-06 review)
    const row = within(document.querySelector('.cal-panel') as HTMLElement).getByText('تقرير').closest('.cal-li');
    expect(row?.querySelector('.cal-li-s')?.textContent).toContain('متأخرة');
  });
});

describe('the «اليوم» button', () => {
  // It moves to today: an action, not a toggle. It must not claim to be pressed; on today it says so by
  // `aria-current` and a hidden «(معروض)», besides the visible check.
  async function open(search: string): Promise<HTMLElement> {
    history.replaceState(null, '', `/calendar${search}`);
    render(
      <LocationProvider>
        <CalendarPage />
      </LocationProvider>,
    );
    await screen.findByRole('table');
    return screen.getByRole('button', { name: /^اليوم/ });
  }

  it('is no toggle: no aria-pressed, on today or away from it', async () => {
    const away = await open('?view=month&day=2026-11-20');
    expect(away.hasAttribute('aria-pressed')).toBe(false);
    expect(away.hasAttribute('aria-current')).toBe(false);
    expect(away.textContent).toBe('اليوم');
  });

  it('on today it is aria-current="date", has the check and says «معروض» to a screen reader', async () => {
    const here = await open('?view=month');
    expect(here.hasAttribute('aria-pressed')).toBe(false);
    expect(here.getAttribute('aria-current')).toBe('date');
    expect(here.querySelector('.chip-check')).not.toBeNull();
    expect(here.getAttribute('aria-label') ?? here.textContent).toMatch(/اليوم.*معروض/);
    expect(here.querySelector('.visually-hidden')?.textContent).toContain('معروض');
  });
});
