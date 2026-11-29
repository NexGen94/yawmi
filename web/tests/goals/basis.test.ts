import { describe, expect, it } from 'vitest';

import { isTotal, isYearlyTotal, paceBasis } from '../../src/goals/basis';
import { outcome } from '../helpers/goals-fixtures';

const kpi = (unit: string, frequency: string, target: number | null = 12) => ({
  code: 'any_code',
  name: 'مؤشر',
  unit,
  direction: 'up',
  frequency,
  target,
  latest: null,
});

describe('a KPI is a total by what it counts, never by its code (as the server decides)', () => {
  it('counts finished things as a total', () => {
    for (const unit of ['كتاب', 'مشروع', 'ورشة', ' كتاب ']) expect(isTotal({ unit })).toBe(true);
    for (const unit of ['مرة', 'جلسة', 'دقيقة', '%', '']) expect(isTotal({ unit })).toBe(false);
  });

  it('runs a total over the year unless its frequency is the cycle', () => {
    expect(isYearlyTotal({ unit: 'كتاب', frequency: 'monthly' })).toBe(true);
    expect(isYearlyTotal({ unit: 'كتاب', frequency: 'year' })).toBe(true);
    expect(isYearlyTotal({ unit: 'مشروع', frequency: 'cycle' })).toBe(false);
    expect(isYearlyTotal({ unit: 'مرة', frequency: 'monthly' })).toBe(false);
  });
});

describe('paceBasis starts every line where the plan of the user starts', () => {
  it('a total of the cycle runs from the plan start given to the due day', () => {
    const o = outcome('G-0a1b2c3d', { target_date: '2036-06-30', kpis: [kpi('مشروع', 'cycle', 5)] });
    const basis = paceBasis(o, '2034-03-10', '2033-09-01');
    expect(basis).toMatchObject({ kind: 'kpi', start: '2033-09-01', due: '2036-06-30', target: 5 });
  });

  it('a yearly total runs from 1 January of the year (or the plan start, if later) to 31 December', () => {
    const o = outcome('G-0a1b2c3d', { target_date: '2036-06-30', kpis: [kpi('كتاب', 'monthly', 12)] });
    expect(paceBasis(o, '2034-03-10', '2033-09-01')).toMatchObject({ start: '2034-01-01', due: '2034-12-31' });
    expect(paceBasis(o, '2034-03-10', '2034-02-01')).toMatchObject({ start: '2034-02-01', due: '2034-12-31' });
  });

  it('with no total, the milestones are the basis and the line starts at the plan start', () => {
    const o = outcome('G-0a1b2c3d', { target_date: '2036-06-30', kpis: [kpi('مرة', 'weekly', 3)] });
    expect(paceBasis(o, '2034-03-10', '2033-09-01')).toMatchObject({ kind: 'milestones', start: '2033-09-01' });
  });
});
