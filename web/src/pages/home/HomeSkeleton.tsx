import { Card } from '../../ui/Card';
import { Skeleton } from '../../ui/Skeleton';

/** Placeholders with the size of the board: the strip, today's tasks and the habits, so nothing moves when the
 *  data arrives. The same grid as the page, so the width is the page's. */
export function HomeSkeleton({ part }: { part?: 'habits' } = {}) {
  if (part === 'habits') {
    return (
      <>
        <Skeleton blockSize="var(--hit)" />
        <Skeleton blockSize="var(--hit)" />
        <Skeleton blockSize="var(--hit)" />
      </>
    );
  }
  return (
    <div class="home-board home-skeleton" data-compact="false">
      <div class="home-grid">
        <div class="home-cell home-card-indicators">
          <div class="card home-strip">
            <Skeleton blockSize="64px" />
          </div>
        </div>
        <div class="home-cell home-card-tasks">
          <Card>
            <Skeleton blockSize="var(--fs-num)" inlineSize="40%" />
            <Skeleton blockSize="var(--hit)" />
            <Skeleton blockSize="var(--hit)" />
            <Skeleton blockSize="var(--hit)" />
          </Card>
        </div>
        <div class="home-cell home-card-habits">
          <Card>
            <Skeleton blockSize="var(--fs-num)" inlineSize="40%" />
            <Skeleton blockSize="var(--hit)" />
            <Skeleton blockSize="var(--hit)" />
            <Skeleton blockSize="var(--hit)" />
            <Skeleton blockSize="var(--hit)" />
          </Card>
        </div>
      </div>
    </div>
  );
}
