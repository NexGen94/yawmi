import { useEffect, useState } from 'preact/hooks';

import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Skeleton } from '../../ui/Skeleton';
import type { HomeCardId } from '../../home/layout';
import type { DomainCardsProps } from '../../goals/DomainCards';
import type { EmptyStartProps } from '../../habits/EmptyStart';
import type { DayCardsProps } from './DayCards';
import type { GoalsCardProps, PlanCardProps } from './DayPlanCards';
import type { DaySummaryProps } from './DaySummary';
import type { QuickAccessProps } from './QuickAccess';

/** The cards that start off on the board (the day summary, the day entries, the quick access), the install card (it
 *  comes after a first tick) and the sheet of «تخصيص الرئيسية» are not part of the first load (the 80 KB budget): their
 *  chunk is asked for when the page mounts, so that it is there by the time the card is drawn, and a card that is
 *  drawn before it keeps its heading with a quiet block under it. The always-visible cards (the tasks, the habits, the
 *  strip, the mission) are NOT lazy: they are the first screen. A chunk that cannot be fetched says so on its card,
 *  with a retry; a failed fetch is forgotten, so the retry asks again. */
export interface Chunk<T> {
  /** Starts (or joins) the fetch. */
  start(): Promise<T>;
  /** The module when it has already arrived. */
  peek(): T | undefined;
}

export function chunkOf<T>(load: () => Promise<T>): Chunk<T> {
  let value: T | undefined;
  let pending: Promise<T> | null = null;
  return {
    start() {
      pending ??= load().then(
        (module) => {
          value = module;
          return module;
        },
        (error: unknown) => {
          pending = null;
          throw error;
        },
      );
      return pending;
    },
    peek: () => value,
  };
}

const summaryChunk = chunkOf(() => import('./DaySummary'));
const entriesChunk = chunkOf(() => import('./DayCards'));
const quickChunk = chunkOf(() => import('./QuickAccess'));
const installChunk = chunkOf(() => import('./InstallCard'));
const domainsChunk = chunkOf(() => import('./DomainsCard'));
const emptyChunk = chunkOf(() => import('./EmptyStartCard'));
const planChunk = chunkOf(() => import('./DayPlanCards'));
export const sheetChunk = chunkOf(() => import('./CustomizeSheet'));

/** Asks for the chunks of the cards that are on the board, once the page mounts (a failure is left for the card to
 *  show when it is drawn). */
export function preloadHomeCards(visible: readonly HomeCardId[]): void {
  const asked: Chunk<unknown>[] = [installChunk];
  if (visible.includes('summary')) asked.push(summaryChunk);
  if (visible.includes('entries')) asked.push(entriesChunk);
  if (visible.includes('quick')) asked.push(quickChunk);
  if (visible.includes('domains')) asked.push(domainsChunk);
  if (visible.includes('plan') || visible.includes('goals')) asked.push(planChunk);
  for (const chunk of asked) chunk.start().catch(() => undefined);
}

export type ChunkState<T> = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; module: T };

/** The state of a chunk for a component: ready at once when it has arrived, `failed` when the fetch was refused, and
 *  `retry` asks again. With `enabled` false nothing is asked for yet. */
export function useChunk<T>(chunk: Chunk<T>, enabled = true): { state: ChunkState<T>; retry(): void } {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ChunkState<T>>(() => {
    const module = chunk.peek();
    return module === undefined ? { status: 'loading' } : { status: 'ready', module };
  });
  useEffect(() => {
    if (!enabled || state.status === 'ready') return undefined;
    let live = true;
    chunk.start().then(
      (module) => live && setState({ status: 'ready', module }),
      () => live && setState({ status: 'failed' }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new attempt is the only reason to ask again
  }, [attempt, enabled]);
  return {
    state,
    retry() {
      setState({ status: 'loading' });
      setAttempt((n) => n + 1);
    },
  };
}

/** The card while its code is on its way: its heading stays, and a block sized like the real card holds the place. */
function Placeholder({ title, size, cls }: { title: string; size: string; cls: string }) {
  return (
    <div data-lazy-card>
      <Card title={title} class={cls}>
        <Skeleton blockSize={size} />
      </Card>
    </div>
  );
}

/** The card whose code did not arrive: the heading, a line that says so, and a retry. */
function Failed({ title, cls, onRetry }: { title: string; cls: string; onRetry(): void }) {
  return (
    <Card title={title} class={cls}>
      <p role="alert">تعذّر تحميل هذه البطاقة. إعادة المحاولة تحمّلها من جديد.</p>
      <Button onClick={onRetry}>إعادة المحاولة</Button>
    </Card>
  );
}

export function LazyDaySummary(props: DaySummaryProps) {
  const { state, retry } = useChunk(summaryChunk);
  if (state.status === 'ready') return <state.module.DaySummary {...props} />;
  return state.status === 'failed' ? (
    <Failed title="ملخص اليوم" cls="day-summary" onRetry={retry} />
  ) : (
    <Placeholder title="ملخص اليوم" cls="day-summary" size="148px" />
  );
}

export function LazyDayCards(props: DayCardsProps) {
  const { state, retry } = useChunk(entriesChunk);
  if (state.status === 'ready') return <state.module.DayCards {...props} />;
  return state.status === 'failed' ? (
    <Failed title="إدخالات اليوم" cls="day-entries" onRetry={retry} />
  ) : (
    <Placeholder title="إدخالات اليوم" cls="day-entries" size="96px" />
  );
}

export function LazyQuickAccess(props: QuickAccessProps) {
  const { state, retry } = useChunk(quickChunk);
  if (state.status === 'ready') return <state.module.QuickAccess {...props} />;
  return state.status === 'failed' ? (
    <Failed title="وصول سريع" cls="quick-access" onRetry={retry} />
  ) : (
    <Placeholder title="وصول سريع" cls="quick-access" size="72px" />
  );
}

/** The install card is offered after a first tick, not on the first paint: it draws nothing until its code is here
 *  (and nothing if it never comes: it is a nudge, and the page does not depend on it). */
export function LazyInstallCard() {
  const { state } = useChunk(installChunk);
  return state.status === 'ready' ? <state.module.InstallCard /> : null;
}

export function LazyDomainCards(props: DomainCardsProps) {
  const { state, retry } = useChunk(domainsChunk);
  if (state.status === 'ready') return <state.module.DomainCards {...props} />;
  if (state.status === 'failed') {
    return (
      <>
        <p role="alert">تعذّر تحميل المجالات.</p>
        <Button onClick={retry}>إعادة المحاولة</Button>
      </>
    );
  }
  return <Skeleton blockSize="120px" />;
}

/** The start of an account with no habit: its template list comes as a chunk (an account with habits never asks). */
export function LazyEmptyStart(props: EmptyStartProps) {
  const { state, retry } = useChunk(emptyChunk);
  if (state.status === 'ready') return <state.module.EmptyStart {...props} />;
  if (state.status === 'failed') {
    return (
      <>
        <p role="alert">تعذّر تحميل البداية.</p>
        <Button onClick={retry}>إعادة المحاولة</Button>
      </>
    );
  }
  return <Skeleton blockSize="160px" />;
}

export function LazyPlanCard(props: PlanCardProps) {
  const chunk = useChunk(planChunk);
  if (chunk.state.status === 'failed') return <Failed title="خطة اليوم" cls="home-plan" onRetry={chunk.retry} />;
  if (chunk.state.status === 'loading') return <Placeholder title="خطة اليوم" size="120px" cls="home-plan" />;
  const { PlanCard } = chunk.state.module;
  return <PlanCard {...props} />;
}

export function LazyGoalsCard(props: GoalsCardProps) {
  const chunk = useChunk(planChunk);
  if (chunk.state.status === 'failed') return <Failed title="أهدافي الجارية" cls="home-goals" onRetry={chunk.retry} />;
  if (chunk.state.status === 'loading') return <Placeholder title="أهدافي الجارية" size="120px" cls="home-goals" />;
  const { GoalsCard } = chunk.state.module;
  return <GoalsCard {...props} />;
}
