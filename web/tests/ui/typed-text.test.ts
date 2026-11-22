import { describe, expect, it } from 'vitest';

import { caretAfter, entered, shape } from '../../src/ui/typed-text';

// R-handover B-2: the iPhone numeric keypad has digits only, no «-» and no «:». The field puts the
// separators in as the digits come, and still takes them when they are typed or pasted.
describe('shape: a date as it is typed', () => {
  it.each([
    ['', ''],
    ['2', '2'],
    ['2026', '2026'],
    ['20261', '2026-1'],
    ['202612', '2026-12'],
    ['2026120', '2026-12-0'],
    ['20261208', '2026-12-08'],
  ])('digits only: «%s» shows «%s»', (typed, shown) => {
    expect(shape('date', typed)).toBe(shown);
  });

  it('adds no separator before the next digit, so a backspace is never undone', () => {
    // «2026-1» less its last character is «2026-»: kept as typed, and one more backspace is «2026».
    expect(shape('date', '2026-')).toBe('2026-');
    expect(shape('date', '2026')).toBe('2026');
    expect(shape('date', '2026-12-')).toBe('2026-12-');
  });

  it('takes the separators when they are typed', () => {
    expect(shape('date', '2026-12-08')).toBe('2026-12-08');
    expect(shape('date', '2026-1-5')).toBe('2026-1-5');
  });

  it('takes a pasted value in any common form, and drops what is not a digit or a separator', () => {
    expect(shape('date', ' 2026-12-08 ')).toBe('2026-12-08');
    expect(shape('date', '2026/12/08')).toBe('2026-12-08');
    expect(shape('date', '2026.12.08')).toBe('2026-12-08');
    expect(shape('date', '20261208')).toBe('2026-12-08');
    expect(shape('date', 'abc')).toBe('');
    expect(shape('date', '2026x12')).toBe('2026-12');
  });

  it('stops at eight digits', () => {
    expect(shape('date', '202612089')).toBe('2026-12-08');
    expect(shape('date', '2026-12-08-1')).toBe('2026-12-08');
  });

  it('does not guess: an impossible month stays as typed, for the check to refuse', () => {
    expect(shape('date', '202613')).toBe('2026-13');
    expect(shape('date', '2026-13-01')).toBe('2026-13-01');
    expect(entered('date', shape('date', '2026-13-01'))).toBe('');
  });

  it('keeps the Arabic-Indic and the Persian digits as they were typed', () => {
    expect(shape('date', '٢٠٢٦١٢٠٨')).toBe('٢٠٢٦-١٢-٠٨');
    expect(shape('date', '۲۰۲۶۱۲')).toBe('۲۰۲۶-۱۲');
  });
});

describe('shape: a time as it is typed', () => {
  it.each([
    ['', ''],
    ['0', '0'],
    ['08', '08'],
    ['083', '08:3'],
    ['0830', '08:30'],
    ['2359', '23:59'],
  ])('digits only: «%s» shows «%s»', (typed, shown) => {
    expect(shape('time', typed)).toBe(shown);
  });

  it('does not guess: «830» is not read as 08:30, and «2500» stays an impossible hour', () => {
    expect(shape('time', '830')).toBe('83:0');
    expect(shape('time', '2500')).toBe('25:00');
    expect(entered('time', '25:00')).toBe('');
  });

  it('takes a typed or pasted colon, and stops at four digits', () => {
    expect(shape('time', '8:05')).toBe('8:05');
    expect(shape('time', '08:')).toBe('08:');
    expect(shape('time', '08.30')).toBe('08:30');
    expect(shape('time', '08:30 م')).toBe('08:30');
    expect(shape('time', '083015')).toBe('08:30');
    expect(shape('time', '٠٨٣٠')).toBe('٠٨:٣٠');
  });
});

describe('caretAfter: where the caret goes once the text is shaped', () => {
  it('stays after the same digits when a separator is put in before them', () => {
    // «20261|» shown as «2026-1|».
    expect(caretAfter('date', '20261', 5)).toBe(6);
  });

  it('stays in place for an edit in the middle', () => {
    // «2026-|2-08» (the «1» of the month deleted): the caret stays after the hyphen.
    expect(caretAfter('date', '2026-2-08', 5)).toBe(5);
  });

  it('moves past the colon put in before the minutes', () => {
    expect(caretAfter('time', '083', 3)).toBe(4);
  });
});

describe('entered: the value the page is told', () => {
  it('a time once it is one', () => {
    expect(['2', '20:', '8:05', '٢٠:٣٠', '24:00', '12:60', 'abc', '08:30'].map((t) => entered('time', t))).toEqual([
      '',
      '',
      '08:05',
      '20:30',
      '',
      '',
      '',
      '08:30',
    ]);
  });

  it('a date once it is a real day; a month or a day of one digit counts when the hyphens were typed', () => {
    expect(
      ['2026', '2026-12', '2026-12-08', '٢٠٢٦-١٢-٠٩', '2026-02-30', '2026-13-01', '2026-1-5', '2026-12-0'].map((t) =>
        entered('date', t),
      ),
    ).toEqual(['', '', '2026-12-08', '2026-12-09', '', '', '2026-01-05', '']);
  });
});
