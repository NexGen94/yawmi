import { useEffect, useState } from 'preact/hooks';

import { Skeleton } from '../../ui/Skeleton';
import type { DayCardsProps } from './DayCards';
import type { DaySummaryProps } from './DaySummary';
import type { QuickAccessProps } from './QuickAccess';
import type { TasksCardProps } from './TasksCard';

/** Loads a card's code when the card is drawn. The cards that start off on the board (the day summary, the day
 *  entries and the quick access) and the tasks card (it brings the whole tasks module with it) are not part of the
 *  first load (the 80 KB budget): their chunk is asked for when the card is drawn, and a quiet block holds its place. */
function useChunk<T>(load: () => Promise<T>): T | null {
  const [chunk, setChunk] = useState<{ value: T } | null>(null);
  useEffect(() => {
    let live = true;
    void load().then((value) => {
      if (live) setChunk({ value });
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `load` is a fixed import() per card
  }, []);
  return chunk === null ? null : chunk.value;
}

/** The quiet block of a card whose code is on its way. */
function Placeholder({ size }: { size: string }) {
  return (
    <div data-lazy-card aria-busy="true">
      <Skeleton blockSize={size} />
    </div>
  );
}

export function LazyDaySummary(props: DaySummaryProps) {
  const mod = useChunk(() => import('./DaySummary'));
  return mod === null ? <Placeholder size="120px" /> : <mod.DaySummary {...props} />;
}

export function LazyDayCards(props: DayCardsProps) {
  const mod = useChunk(() => import('./DayCards'));
  return mod === null ? <Placeholder size="72px" /> : <mod.DayCards {...props} />;
}

export function LazyQuickAccess(props: QuickAccessProps) {
  const mod = useChunk(() => import('./QuickAccess'));
  return mod === null ? <Placeholder size="72px" /> : <mod.QuickAccess {...props} />;
}

export function LazyTasksCard(props: TasksCardProps) {
  const mod = useChunk(() => import('./TasksCard'));
  return mod === null ? <Placeholder size="160px" /> : <mod.TasksCard {...props} />;
}
