import type { HabitLogOut } from '../../data/pending';
import type { HabitOut } from '../../habits/types';
import { getWeekStart } from '../../lib/calendar';
import { Card } from '../../ui/Card';
import { weekNote } from './weekNote';

export interface WeekNoteCardProps {
  habits: readonly HabitOut[];
  logs: readonly HabitLogOut[];
  today: string;
}

/** «ملاحظة الأسبوع» (V3-08, prototype V3-00): this week's weakest time of the day and longest break, in plain words. */
export function WeekNoteCard({ habits, logs, today }: WeekNoteCardProps) {
  const lines = weekNote(habits, logs, today, getWeekStart());
  return (
    <Card title="ملاحظة الأسبوع" class="week-note">
      {lines.map((line) => (
        <p key={line} class="week-note-line">
          {line}
        </p>
      ))}
    </Card>
  );
}
