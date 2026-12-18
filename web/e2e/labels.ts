// Which drawn labels run into each other (e2e/goals-timeline.spec.ts, the roadmap's axis). Pure, so a unit test
// proves it finds exactly the pairs that comparing every pair finds (tests/e2e-labels.test.ts).

/** A label's box as drawn, in viewport px, with its class (its row of the axis) and its text for the message. */
export interface LabelBox {
  row: string;
  text: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Two boxes run into each other when they overlap by more than half a pixel across and down. */
function meet(a: LabelBox, b: LabelBox): boolean {
  return a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
}

/** Every pair of `boxes` that run into each other. A day scale draws some 2300 labels, so not every pair is compared:
 *  sorted by their left edge, a box can only meet the boxes that start before it ends (`b.left < a.right - 0.5`), and
 *  the walk along each box stops at the first that starts later. Same pairs as the full comparison, in a few ms. */
export function collisions(boxes: readonly LabelBox[]): [LabelBox, LabelBox][] {
  const sorted = [...boxes].sort((a, b) => a.left - b.left);
  const out: [LabelBox, LabelBox][] = [];
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i]!;
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j]!;
      if (b.left >= a.right - 0.5) break;
      if (meet(a, b)) out.push([a, b]);
    }
  }
  return out;
}
