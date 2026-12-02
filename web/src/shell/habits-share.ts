// A page that holds its own `useHabitsToday()` (home) hands it to the quick log while it is mounted, so a
// tap in the quick log goes through the page's own state: the row, the ring, the badge and the next
// step change at once, and a second tap on the page's row finds it done instead of queuing a second
// `habit_logged`. Two separate instances each keep their own overlay of the outbox and cannot tell each
// other; sharing the one avoids that without touching the hook. A page that does not share (the quick
// log opened over another page) leaves the quick log with a reading of its own, as before.

import { useEffect, useRef, useState } from 'preact/hooks';

import type { UseHabitsToday } from '../habits/useHabitsToday';

interface Shared {
  owner: object;
  habits: UseHabitsToday;
}

let current: Shared | null = null;
const listeners = new Set<() => void>();
const emit = (): void => {
  for (const listener of [...listeners]) listener();
};

/** Called by a page with the instance it renders from: the quick log reads it while the page is mounted. */
export function useShareHabits(habits: UseHabitsToday): void {
  const owner = useRef({});
  useEffect(() => {
    current = { owner: owner.current, habits };
    emit();
  });
  useEffect(
    () => () => {
      // Only the page that set it clears it: a page that mounted after this one may already hold it.
      if (current?.owner === owner.current) {
        current = null;
        emit();
      }
    },
    [],
  );
}

/** The habits a page shares, or null when none does. Follows the page. */
export function useSharedHabits(): UseHabitsToday | null {
  const [habits, set] = useState<UseHabitsToday | null>(() => current?.habits ?? null);
  useEffect(() => {
    const update = (): void => set(current?.habits ?? null);
    listeners.add(update);
    update();
    return () => {
      listeners.delete(update);
    };
  }, []);
  return habits;
}
