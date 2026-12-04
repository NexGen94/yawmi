import { fmt } from '../../lib/format';
import type { Mark as MarkKind } from './model';

/** One mark: a shape, never a colour alone (the legend and every list name it in words as well). */
export function Mark({ mark }: { mark: MarkKind }) {
  return <i class={`cal-m cal-m-${mark}`} aria-hidden="true" />;
}

/** How many marks a cell draws before «+N» (the rest are in the day panel and in the cell's name). */
export const MAX_MARKS = 3;

/** The marks of a day in a cell: up to three, then «+N» for the others. In the week view each mark
 *  carries how many items it stands for. Hidden from screen readers: the cell's name says the count. */
export function CellMarks({ marks, counts }: { marks: readonly { mark: MarkKind; n: number }[]; counts?: boolean }) {
  const shown = marks.slice(0, MAX_MARKS);
  const more = marks.length - shown.length;
  return (
    <span class={counts ? 'cal-marks cal-marks-counted' : 'cal-marks'} aria-hidden="true">
      {shown.map(({ mark, n }) => (
        <span key={mark} class="cal-mk">
          <Mark mark={mark} />
          {counts && <b class="cal-n">{fmt.num(n)}</b>}
        </span>
      ))}
      {more > 0 && <span class="cal-more">+{fmt.num(more)}</span>}
    </span>
  );
}
