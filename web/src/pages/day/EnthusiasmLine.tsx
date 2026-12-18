import { x } from '../../charts/rtl';
import { fmt } from '../../lib/format';
import { type Level, wordOf } from './enthusiasm';

export interface EnthusiasmLineProps {
  /** Thirty days, oldest first; null where no point was chosen. */
  values: readonly (Level | null)[];
  /** The ISO day of each value. */
  days: readonly string[];
}

const W = 1000;
const H = 160;
const PAD = 12;
const yOf = (v: Level): number => PAD + ((5 - v) / 4) * (H - 2 * PAD);

/** Where the grid line of a level sits, as a share of the height of the line (0 at the top), for an axis
 *  drawn beside it: the line keeps its proportions as it widens, so the share holds at every width. */
export const levelTop = (v: Level): number => (yOf(v) / H) * 100;

/** The enthusiasm of the last thirty days (V2-P5, 2ب): one 2px line on a fixed scale of 1 to 5, broken
 *  where no point was chosen (a gap is honest; joining across it would invent days). The oldest day sits
 *  at the inline start. Each point names its day and level on hover, and the sentence says the count. */
export function EnthusiasmLine({ values, days }: EnthusiasmLineProps) {
  const n = values.length;
  const points = values.map((v, i) => (v === null ? null : { v, i, px: x(i, n, W), py: yOf(v) }));
  const runs: string[] = [];
  let run: string[] = [];
  for (const p of points) {
    if (p === null) {
      if (run.length > 1) runs.push(run.join(' '));
      run = [];
    } else run.push(`${p.px},${p.py}`);
  }
  if (run.length > 1) runs.push(run.join(' '));
  const chosen = points.filter((p) => p !== null);
  const last = chosen.at(-1);
  const label =
    chosen.length === 0
      ? 'الحماس في آخر ثلاثين يوماً: لا نقاط بعد'
      : `الحماس في آخر ثلاثين يوماً: ${fmt.num(chosen.length)} من ${fmt.num(n)} يوماً، آخرها ${wordOf(last?.v ?? 3)}`;
  return (
    // Stretched to its box (log.css gives it a height), so on a phone it keeps its height and its axis figures
    // keep their room (GPT review r1). The points are zero-length round-capped lines: a stretch leaves them round.
    <svg class="chart log-line" role="img" aria-label={label} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" focusable="false">
      {[1, 2, 3, 4, 5].map((v) => (
        <line key={v} class="log-grid" x1="0" x2={W} y1={yOf(v as Level)} y2={yOf(v as Level)} />
      ))}
      {runs.map((r) => (
        <polyline key={r} class="spark-line" fill="none" points={r} />
      ))}
      {chosen.map((p) => (
        <line key={p.i} class="log-dot" x1={p.px} x2={p.px} y1={p.py} y2={p.py}>
          <title>{`${fmt.day(days[p.i] ?? '')}: ${wordOf(p.v)}`}</title>
        </line>
      ))}
    </svg>
  );
}
