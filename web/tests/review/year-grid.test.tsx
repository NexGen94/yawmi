// @vitest-environment happy-dom
import { fireEvent, render, screen, within } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';

import { YearGrid } from '../../src/charts/YearGrid';
import { resetCalendar, setCalendar } from '../../src/lib/calendar';

const cell = (container: Element, day: string): SVGRectElement => {
  const found = container.querySelector<SVGRectElement>(`[data-day="${day}"]`);
  if (found === null) throw new Error(`no cell for ${day}`);
  return found;
};

describe('YearGrid', () => {
  it('has a cell for every day of the year: 365, and 366 in a leap year', () => {
    const a = render(<YearGrid year={2026} days={[]} label="المزاج في 2026: لا بيانات بعد" />);
    expect(a.container.querySelectorAll('.year-svg [data-day]')).toHaveLength(365);
    a.unmount();
    const b = render(<YearGrid year={2028} days={[]} label="س" />);
    expect(b.container.querySelectorAll('.year-svg [data-day]')).toHaveLength(366);
  });

  it('is an image named by its label', () => {
    render(<YearGrid year={2026} days={[{ day: '2026-11-01', score: 4 }]} label="المزاج في 2026: يوم مسجّل" />);
    expect(screen.getByRole('img', { name: 'المزاج في 2026: يوم مسجّل' })).toBeTruthy();
  });

  it('lays the weeks out from the right edge, Sunday on top (Thursday 1 January 2026 is the fifth row)', () => {
    const { container } = render(<YearGrid year={2026} days={[]} label="س" />);
    const x = (day: string): number => Number(cell(container, day).getAttribute('x'));
    const y = (day: string): number => Number(cell(container, day).getAttribute('y'));
    // the first week is at the right, so a later week has a smaller x
    expect(x('2026-01-01')).toBeGreaterThan(x('2026-01-04'));
    expect(x('2026-01-04')).toBeGreaterThan(x('2026-01-11'));
    // the days of one week share a column; Sunday 4 January is the top of the next one
    expect(x('2026-01-04')).toBe(x('2026-01-10'));
    expect(y('2026-01-04')).toBe(0);
    expect(y('2026-01-01')).toBe(4 * 15);
    expect(y('2026-01-10')).toBe(6 * 15);
    // the cells fit the box they are drawn in
    const box = container.querySelector('svg')?.getAttribute('viewBox')?.split(' ').map(Number) ?? [];
    expect(Math.min(...[...container.querySelectorAll('.year-svg [data-day]')].map((c) => Number(c.getAttribute('x'))))).toBeGreaterThanOrEqual(0);
    expect(box[2]).toBe(53 * 15 - 3);
    expect(box[3]).toBe(7 * 15 - 3);
  });

  // W4: the week of the grid is the week of the person (their week start), not Sunday for all.
  // Thursday 1 January 2026 is the fifth row of a Sunday week, the fourth of a Monday week and the
  // sixth of a Saturday week; the first day of a week is on top, and starts a new column.
  it.each([
    ['sun', 4, '2026-01-04', '2026-01-03'],
    ['mon', 3, '2026-01-05', '2026-01-04'],
    ['sat', 5, '2026-01-03', '2026-01-02'],
  ] as const)('with a %s week start, 1 January is row %i and %s starts the next column', (weekStart, row, nextWeek, lastDay) => {
    const { container } = render(<YearGrid year={2026} days={[]} label="س" weekStart={weekStart} />);
    const x = (day: string): number => Number(cell(container, day).getAttribute('x'));
    const y = (day: string): number => Number(cell(container, day).getAttribute('y'));
    expect(y('2026-01-01')).toBe(row * 15);
    // the first day of a week is on top of its column, a column to the left of the week before
    expect(y(nextWeek)).toBe(0);
    expect(x(nextWeek)).toBeLessThan(x(lastDay));
    // the last day of the week before is at the bottom of the first column, with 1 January
    expect(y(lastDay)).toBe(6 * 15);
    expect(x(lastDay)).toBe(x('2026-01-01'));
  });

  it('every one of the 53 columns of a year has at most seven days, whatever the week start', () => {
    for (const weekStart of ['sat', 'sun', 'mon'] as const) {
      const { container, unmount } = render(<YearGrid year={2026} days={[]} label="س" weekStart={weekStart} />);
      const box = container.querySelector('svg')?.getAttribute('viewBox')?.split(' ').map(Number) ?? [];
      expect(box[2]).toBe(53 * 15 - 3);
      unmount();
    }
  });

  it('without a prop it follows the week start in force in lib/calendar', () => {
    setCalendar({ weekStart: 'mon' });
    try {
      const { container } = render(<YearGrid year={2026} days={[]} label="س" />);
      expect(Number(cell(container, '2026-01-01').getAttribute('y'))).toBe(3 * 15);
    } finally {
      resetCalendar();
    }
  });

  it('shades only the days with a mood, by grade, and gives each its word in a title', () => {
    const { container } = render(
      <YearGrid
        year={2026}
        days={[
          { day: '2026-11-01', score: 1 },
          { day: '2026-11-02', score: 5 },
        ]}
        label="س"
      />,
    );
    expect(container.querySelectorAll('[data-score]')).toHaveLength(2);
    expect(cell(container, '2026-11-01').getAttribute('class')).toContain('year-grade-1');
    expect(cell(container, '2026-11-02').getAttribute('class')).toContain('year-grade-5');
    expect(cell(container, '2026-11-03').getAttribute('data-score')).toBeNull();
    expect(cell(container, '2026-11-02').textContent).toContain('2 نوفمبر: 5');
  });

  it('a score outside 1 to 5 is drawn at the nearest grade', () => {
    const { container } = render(<YearGrid year={2026} days={[{ day: '2026-02-01', score: 9 }, { day: '2026-02-02', score: 0 }]} label="س" />);
    expect(cell(container, '2026-02-01').getAttribute('class')).toContain('year-grade-5');
    expect(cell(container, '2026-02-02').getAttribute('class')).toContain('year-grade-1');
  });

  it('the key names the five grades and the empty cell', () => {
    render(<YearGrid year={2026} days={[]} label="س" />);
    const key = screen.getByRole('list', { name: 'مفتاح درجات المزاج' });
    expect(within(key).getAllByRole('listitem')).toHaveLength(5);
    expect(screen.getByText('الخانة الفارغة يوم بلا تسجيل للمزاج')).toBeTruthy();
  });

  // Task 24: the value of a day was only in the title of a cell (a hover), out of reach of a
  // keyboard and a finger.
  describe('the value of a day, without a hover', () => {
    const days = [
      { day: '2026-11-01', score: 2 },
      { day: '2026-11-02', score: 5 },
    ];

    it('a tap on a day with a mood says its day and its grade in a line under the grid', () => {
      const { container } = render(<YearGrid year={2026} days={days} label="س" />);
      const readout = screen.getByRole('status');
      expect(readout.textContent).toBe('');
      fireEvent.click(cell(container, '2026-11-02'));
      expect(readout.textContent).toContain('2 نوفمبر');
      expect(readout.textContent).toContain('5');
      fireEvent.click(cell(container, '2026-11-01'));
      expect(readout.textContent).toContain('1 نوفمبر');
      expect(readout.textContent).toContain('2');
    });

    it('a tap on an empty day says there is no mood for it', () => {
      const { container } = render(<YearGrid year={2026} days={days} label="س" />);
      fireEvent.click(cell(container, '2026-11-03'));
      expect(screen.getByRole('status').textContent).toContain('3 نوفمبر');
      expect(screen.getByRole('status').textContent).toContain('بلا تسجيل');
    });

    it('the days with a mood are also a list in a disclosure, newest first, reachable by keyboard', () => {
      render(<YearGrid year={2026} days={days} label="س" />);
      const summary = screen.getByText('أيام المزاج المسجّلة');
      expect(summary.closest('summary')).not.toBeNull();
      const list = screen.getByRole('list', { name: 'أيام المزاج المسجّلة' });
      const items = within(list).getAllByRole('listitem').map((li) => li.textContent ?? '');
      expect(items).toHaveLength(2);
      expect(items[0]).toContain('2 نوفمبر');
      expect(items[0]).toContain('5');
      expect(items[1]).toContain('1 نوفمبر');
      expect(items[1]).toContain('2');
    });

    it('with no mood there is no list to open', () => {
      render(<YearGrid year={2026} days={[]} label="س" />);
      expect(screen.queryByText('أيام المزاج المسجّلة')).toBeNull();
    });
  });
});
