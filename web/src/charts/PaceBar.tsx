import { x } from './rtl';
import { ratio } from './scale';

export interface PaceBarProps {
  /** The share done, 0 to 1: it fills the bar from the inline start. */
  done: number;
  /** The share of the time gone, 0 to 1: a mark stands there, so the fill is read against it. */
  elapsed: number;
  /** The accessible name, the whole sentence (the numbers are in it). */
  label: string;
}

const HEIGHT = 8;
/** The mark stands a little above and below the track, so it is seen over the fill too. */
const MARK = 14;

/** The point `share` percent along the track from the inline start (the right edge in RTL), as a percentage of the
 *  width: `x` mirrors it, so share 0 lands on the right edge (x = 100%) and share 100 on the left (x = 0%), and a
 *  fill drawn from there with width `share` ends at the start. */
const fromStart = (share: number): number => x(share - 0.5, 100, 100);

/** Progress against time: a thin bar filled with the share done and a mark at the share of the time gone (the right
 *  in RTL is the start: positions go through `x`). Ahead when the fill passes the mark, behind when it falls short. */
export function PaceBar({ done, elapsed, label }: PaceBarProps) {
  const filled = (ratio(done) ?? 0) * 100;
  const gone = (ratio(elapsed) ?? 0) * 100;
  const mark = `${fromStart(gone)}%`;
  const top = (MARK - HEIGHT) / 2;
  return (
    <svg class="chart bar pace-bar" role="img" aria-label={label} width="100%" height={MARK} focusable="false">
      <rect class="bar-track" x="0" y={top} width="100%" height={HEIGHT} rx={HEIGHT / 2} />
      <rect class="bar-fill" x={`${fromStart(filled)}%`} y={top} width={`${filled}%`} height={HEIGHT} rx={HEIGHT / 2} />
      <line class="pace-mark" x1={mark} x2={mark} y1="0" y2={MARK} />
    </svg>
  );
}
