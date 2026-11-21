import { describe, expect, it } from 'vitest';

import { canUndo, STATUS_WORDS, valueText } from '../../src/pages/goals/EditLog';
import { change } from '../helpers/goal-detail-fixtures';

describe('valueText of the edit log (Task 24)', () => {
  it('writes a day as a date in words, not as «2026-11-12»', () => {
    expect(valueText('2026-11-12')).toBe('الخميس، 12 نوفمبر 2026');
  });

  it('keeps the other values as they were', () => {
    expect(valueText(true)).toBe('منجزة');
    expect(valueText(false)).toBe('مفتوحة');
    expect(valueText('دليل')).toBe('دليل');
    expect(valueText(null)).toBe('—');
    expect(valueText('')).toBe('—');
  });

  it('writes the values only a local change has: a number and a list', () => {
    expect(valueText(3)).toBe('3');
    expect(valueText(['O1', 'O7'])).toBe('O1، O7');
    expect(valueText([])).toBe('—');
  });
});

describe('the log by goals_source', () => {
  it('mirror: the six states of a goal edit keep their words', () => {
    expect(STATUS_WORDS.pending).toBe('معلّق');
    expect(STATUS_WORDS.applied).toBe('طُبّق على Notion');
    expect(STATUS_WORDS.cancelled).toBe('ملغى');
  });

  it('local: a change the server marks undoable can be undone', () => {
    expect(canUndo(change(1, { undoable: true }))).toBe(true);
  });

  it('local: a change the server marks not undoable cannot (a creation, an undone one, one a newer change replaced)', () => {
    expect(canUndo(change(1, { undoable: false }))).toBe(false);
    expect(canUndo(change(1, { undone_at: '2026-11-10T09:00:00Z', undoable: false }))).toBe(false);
  });

  it('local: only the server flag decides, never the text of the note', () => {
    const creationNote = '2026-11-10 · يومي: إنشاء المحطة، العنوان «محطة»';
    expect(canUndo(change(1, { field: 'title', old_value: null, note: creationNote, undoable: true }))).toBe(true);
    expect(canUndo(change(1, { note: '2026-11-10 · يومي: الموعد من «أ» إلى «ب»', undoable: false }))).toBe(false);
  });
});
