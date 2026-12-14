// @vitest-environment happy-dom
import { render, screen } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';

import { Field } from '../../src/ui/Field';

describe('date field echo', () => {
  it('the Gregorian echo describes the field', () => {
    render(<Field label="من" type="date" value="2026-11-03" onInput={() => {}} />);
    const input = screen.getByLabelText('من');
    const ids = (input.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
    const echo = document.querySelector('.field-echo');
    expect(echo).not.toBeNull();
    expect(ids).toContain(echo?.id);
    expect(echo?.textContent).toContain('نوفمبر');
  });

  it('an empty date has no echo to point at', () => {
    render(<Field label="إلى" type="date" value="" onInput={() => {}} />);
    expect(screen.getByLabelText('إلى').getAttribute('aria-describedby')).toBeNull();
  });
});
