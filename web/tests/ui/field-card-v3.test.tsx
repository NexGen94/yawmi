// @vitest-environment happy-dom
// V3-03: Field and Card at the prototype's radii, borders, spacing and focus ring (D-172). The input has
// the control border (3 to 1 on its ground, tested in contrast.test.ts), the row radius, and a ring on
// focus; the card is solid, with the card radius and a hairline. Free text follows what is typed.
import { cleanup, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';

import { Card } from '../../src/ui/Card';
import { Field } from '../../src/ui/Field';
import { decls, parseSheet } from './css-text';

const sheet = parseSheet();
const noop = (): void => undefined;

afterEach(cleanup);

describe('Field', () => {
  it('an input has the control border, the row radius, the solid surface and a 44px height', () => {
    const input = decls(sheet, '.field-input');
    expect(input.border).toBe('1px solid var(--border-control)');
    expect(input['border-radius']).toBe('var(--r-row)');
    expect(input.background).toBe('var(--surface)');
    expect(input['min-block-size']).toBe('var(--hit)');
    expect(input['padding-inline']).toBe('var(--sp-4)');
    expect(input['backdrop-filter']).toBeUndefined();
  });

  it('on focus the border takes the ring colour and a soft halo, never a bare outline-less field', () => {
    const focus = decls(sheet, '.field-input:focus');
    expect(focus['border-color']).toBe('var(--ring)');
    expect(focus['box-shadow']).toBe('0 0 0 3px var(--accent-soft)');
  });

  it('an invalid field is marked in the error ink, with the words under it', () => {
    expect(decls(sheet, ".field-input[aria-invalid='true']")['border-color']).toBe('var(--err-ink)');
    expect(decls(sheet, '.field-error').color).toBe('var(--err-ink)');
    expect(decls(sheet, '.field-label').color).toBe('var(--ink-2)');
    expect(decls(sheet, '.field-hint, .field-count')?.color).toBe('var(--ink-3)');
  });

  it('free text follows what is typed: a text field and a note field say dir="auto"', () => {
    render(
      <>
        <Field label="العنوان" value="" onInput={noop} />
        <Field label="ملاحظة" value="" onInput={noop} multiline />
      </>,
    );
    expect(screen.getByLabelText('العنوان').getAttribute('dir')).toBe('auto');
    expect(screen.getByLabelText('ملاحظة').getAttribute('dir')).toBe('auto');
  });

  it('a number, a date, a time and an address stay left to right: they are not free text', () => {
    render(
      <>
        <Field label="رقم" type="number" value="" onInput={noop} />
        <Field label="تاريخ" type="date" value="" onInput={noop} />
        <Field label="وقت" type="time" value="" onInput={noop} />
        <Field label="بريد" type="email" value="" onInput={noop} />
      </>,
    );
    expect(screen.getByLabelText('رقم').getAttribute('dir')).toBeNull();
    for (const label of ['تاريخ', 'وقت', 'بريد']) expect(screen.getByLabelText(label).getAttribute('dir'), label).toBe('ltr');
  });
});

describe('Card', () => {
  it('is solid: the surface, a hairline, the card radius and the card shadow, 18px over 16px of padding', () => {
    const card = decls(sheet, '.card');
    expect(card.background).toBe('var(--surface)');
    expect(card.border).toBe('1px solid var(--hair)');
    expect(card['border-radius']).toBe('var(--r-card)');
    expect(card['box-shadow']).toBe('var(--shadow)');
    expect(card['padding-block']).toBe('18px 16px');
    expect(card['padding-inline']).toBe('var(--sp-5)');
    expect(card['backdrop-filter']).toBeUndefined();
  });

  it('with a title it is a region named by its heading', () => {
    render(<Card title="الملخص">x</Card>);
    expect(screen.getByRole('region', { name: 'الملخص' })).toBeTruthy();
  });
});
