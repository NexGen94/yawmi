import { describe, expect, it } from 'vitest';

import { collisions, type LabelBox } from '../e2e/labels';

// The check that the roadmap's axis labels never run into each other (e2e/goals-timeline.spec.ts). The day scale
// draws some 2300 labels: comparing every pair, with an `expect` each, held the Playwright worker for about 14
// minutes in one synchronous loop (the test timeout cannot fire inside it), and CI's e2e shards timed out. The sweep
// compares a label only with the labels that start before it ends, and must find exactly the pairs the full
// comparison finds.

const box = (text: string, left: number, right: number, top = 0, bottom = 10): LabelBox => ({ row: 'r', text, left, right, top, bottom });

/** Every pair, the slow way, with the same rule: the boxes overlap by more than half a pixel on both axes. */
function everyPair(boxes: readonly LabelBox[]): string[] {
  const meet = (a: LabelBox, b: LabelBox): boolean =>
    a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
  const out: string[] = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (meet(boxes[i]!, boxes[j]!)) out.push(key(boxes[i]!, boxes[j]!));
  return out.sort();
}
const key = (a: LabelBox, b: LabelBox): string => [a.text, b.text].sort().join(' | ');
const found = (boxes: readonly LabelBox[]): string[] => collisions(boxes).map(([a, b]) => key(a, b)).sort();

describe('collisions', () => {
  it('finds two labels of one row that overlap, and not two that only touch or sit half a pixel into each other', () => {
    expect(found([box('a', 0, 20), box('b', 15, 40)])).toEqual(['a | b']);
    expect(found([box('a', 0, 20), box('b', 20, 40)])).toEqual([]);
    expect(found([box('a', 0, 20), box('b', 19.6, 40)])).toEqual([]);
  });

  it('does not count labels of different rows that share no height, and counts the label of today over any row', () => {
    expect(found([box('a', 0, 20, 0, 10), box('b', 5, 25, 12, 22)])).toEqual([]);
    expect(found([box('a', 0, 20, 0, 10), box('today', 10, 30, 5, 15)])).toEqual(['a | today']);
  });

  it('finds a long label that covers several short ones further along, in any order of the input', () => {
    const boxes = [box('c', 60, 70), box('long', 0, 100), box('a', 10, 20), box('b', 30, 40)];
    expect(found(boxes)).toEqual(['a | long', 'b | long', 'c | long']);
  });

  it('finds exactly what comparing every pair finds, on many labels of mixed sizes and rows', () => {
    let seed = 7;
    const rand = (): number => ((seed = (seed * 48271) % 2147483647) / 2147483647);
    const boxes: LabelBox[] = [];
    for (let i = 0; i < 600; i++) {
      const left = rand() * 3000;
      const top = Math.floor(rand() * 3) * 12 + rand() * 4;
      boxes.push(box(`l${i}`, left, left + 2 + rand() * 60, top, top + 10));
    }
    const slow = everyPair(boxes);
    expect(slow.length).toBeGreaterThan(0);
    expect(found(boxes)).toEqual(slow);
  });

  it('checks the 2300 labels of a day scale in well under a second', () => {
    const boxes = Array.from({ length: 2300 }, (_, i) => box(String(i), i * 20, i * 20 + 14));
    const started = performance.now();
    expect(collisions(boxes)).toEqual([]);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
