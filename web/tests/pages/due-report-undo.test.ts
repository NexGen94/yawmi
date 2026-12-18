import { describe, expect, it } from 'vitest';

import { moveBack } from '../../src/pages/goals/DueReport';
import type { TaskItem } from '../../src/tasks/types';

// «تراجع» of a late task moved to a new day, once the move was sent: only the day goes back, laid over the task as
// it is now, and only while the day is still the one this page set (V3-07, round 2).

const task = (over: Partial<TaskItem> = {}): TaskItem => ({
  id: '01900000-0000-7000-8000-000000000001',
  title: 'إرسال التقرير',
  due_day: '2026-11-20',
  goal_ref: 'G-00000008',
  note: null,
  due_time: null,
  alert_minutes: [],
  done: false,
  done_at: null,
  archived: false,
  position: 1,
  pending: false,
  pendingSave: false,
  ...over,
});

describe('moveBack', () => {
  it('puts the old day back over the task as it is now: a later title, note, done or archive stays', () => {
    const now = task({ title: 'عنوان أحدث', note: 'ملاحظة أحدث', done: true, archived: true });
    expect(moveBack(now, '2026-11-20', '2026-11-05')).toEqual({
      id: now.id,
      title: 'عنوان أحدث',
      due_day: '2026-11-05',
      goal_ref: 'G-00000008',
      note: 'ملاحظة أحدث',
      due_time: null,
      alert_minutes: [],
      done: true,
      archived: true,
    });
  });

  it('gives nothing when the day was changed since: that newer day is not overwritten', () => {
    expect(moveBack(task({ due_day: '2026-11-25' }), '2026-11-20', '2026-11-05')).toBeNull();
  });
});
