import { describe, expect, it } from 'vitest';

import { planSpan, timelineSpan } from '../../src/goals/span';

const cycle = (start_date: string, end_date: string) => ({ start_date, end_date });
const due = (due_date: string | null) => ({ due_date });

describe('planSpan: the days of a plan come from its own data', () => {
  it('starts on the first cycle and ends on the last day anything mentions', () => {
    const span = planSpan(
      {
        cycles: [cycle('2025-03-01', '2025-05-23'), cycle('2025-06-01', '2025-08-23')],
        milestones: [due('2025-07-01'), due(null)],
        outcomes: [{ target_date: '2035-01-15' }],
      },
      '2025-04-10',
    );
    expect(span).toEqual({ start: '2025-03-01', end: '2035-01-15' });
  });

  it('takes any year: a plan of 2040 is as good as one of 2026', () => {
    const span = planSpan({ cycles: [cycle('2040-01-01', '2040-03-31')], milestones: [] }, '2040-02-01');
    expect(span).toEqual({ start: '2040-01-01', end: '2040-03-31' });
  });

  it('with no cycle starts today, as the server does (plan_start), and ends on the last dated day', () => {
    expect(planSpan({ cycles: [], milestones: [due('2031-05-05'), due('2030-02-02')] }, '2030-06-01')).toEqual({
      start: '2030-06-01',
      end: '2031-05-05',
    });
    expect(planSpan({ cycles: [], milestones: [] }, '2030-06-01')).toEqual({ start: '2030-06-01', end: '2030-06-01' });
  });

  it('timelineSpan also reaches back to any earlier dated day, so the chart shows every milestone', () => {
    const source = { cycles: [], milestones: [due('2031-05-05'), due('2030-02-02')] };
    expect(timelineSpan(source, '2030-06-01')).toEqual({ start: '2030-02-02', end: '2031-05-05' });
    expect(timelineSpan({ cycles: [cycle('2030-03-01', '2030-05-23')], milestones: [due('2030-01-01')] }, '2030-04-01')).toEqual({
      start: '2030-01-01',
      end: '2030-05-23',
    });
  });

  it('never ends before it starts', () => {
    const span = planSpan({ cycles: [cycle('2030-06-10', '2030-06-01')], milestones: [] }, '2030-06-05');
    expect(span.end >= span.start).toBe(true);
  });

  it('ignores a value that is not a real day', () => {
    const span = planSpan({ cycles: [cycle('2030-02-30', '2030-13-01')], milestones: [due('2030-04-04')] }, '2030-03-03');
    expect(span).toEqual({ start: '2030-03-03', end: '2030-04-04' });
  });
});
