import type { components } from '../../api/schema';

type JournalEntryOut = components['schemas']['JournalEntryOut'];

export interface Priority {
  title: string;
  state: 'done' | 'open' | 'moved';
}

function titleOf(value: unknown): string | null {
  const title = (value as { title?: unknown } | null)?.title;
  return typeof title === 'string' && title.trim() !== '' ? title : null;
}

/** The priorities of the morning, with the state the evening gave them (open until it says more). */
export function prioritiesOf(morning: JournalEntryOut | undefined, evening: JournalEntryOut | undefined): Priority[] {
  const planned = morning?.answers.priorities;
  if (!Array.isArray(planned)) return [];
  const closed = Array.isArray(evening?.answers.priorities) ? (evening?.answers.priorities as unknown[]) : [];
  const states = new Map<string, Priority['state']>();
  for (const entry of closed) {
    const title = titleOf(entry);
    const state = (entry as { state?: unknown }).state;
    if (title !== null && (state === 'done' || state === 'open' || state === 'moved')) states.set(title, state);
  }
  return planned.flatMap((entry) => {
    const title = titleOf(entry);
    return title === null ? [] : [{ title, state: states.get(title) ?? 'open' }];
  });
}
