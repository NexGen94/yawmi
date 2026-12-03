import { describe, expect, it } from 'vitest';

import { fmt } from '../../src/lib/format';
import { canUndo, valueText } from '../../src/pages/goals/ChangeLog';
import { change } from '../helpers/goal-detail-fixtures';

describe('valueText of the change log (Task 24)', () => {
  it('writes a day as a date in words, not as «2026-11-12»', () => {
    // the day in words, with its Umm al-Qura date beside it (m15)
    expect(valueText('2026-11-12')).toBe(`الخميس، 12 نوفمبر 2026 (${fmt.hijri('2026-11-12')})`);
  });

  it('keeps the other values as they were', () => {
    expect(valueText(true)).toBe('منجزة');
    expect(valueText(false)).toBe('مفتوحة');
    expect(valueText('دليل')).toBe('دليل');
    expect(valueText(null)).toBe('—');
    expect(valueText('')).toBe('—');
  });

  it('writes the values only some changes have: a number and a list', () => {
    expect(valueText(3)).toBe('3');
    expect(valueText(['G-00000001', 'G-00000007'])).toBe('G-00000001، G-00000007');
    expect(valueText([])).toBe('—');
  });
});

describe('which changes the log offers to undo', () => {
  it('a change the server marks undoable can be undone', () => {
    expect(canUndo(change(1, { undoable: true }))).toBe(true);
  });

  it('a change the server marks not undoable cannot (a creation, an undone one, one a newer change replaced)', () => {
    expect(canUndo(change(1, { undoable: false }))).toBe(false);
    expect(canUndo(change(1, { undone_at: '2026-11-10T09:00:00Z', undoable: false }))).toBe(false);
  });

  it('only the server flag decides, never the text of the note', () => {
    const creationNote = '2026-11-10 · يومي: إنشاء المحطة، العنوان «محطة»';
    expect(canUndo(change(1, { field: 'title', old_value: null, note: creationNote, undoable: true }))).toBe(true);
    expect(canUndo(change(1, { note: '2026-11-10 · يومي: الموعد من «أ» إلى «ب»', undoable: false }))).toBe(false);
  });
});
