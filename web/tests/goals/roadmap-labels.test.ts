import { describe, expect, it } from 'vitest';

import { buildRoadmap, type Scale, SCALES } from '../../src/goals/timeline';
import { goals } from '../helpers/goals-fixtures';

// The axis labels of the roadmap never run into each other (V3-07, round 2): on every scale, at the phone's width and
// at the desk's, two labels of one row stand at least a label's width apart. The width of a label is taken on the
// high side (7px a character at the axis's small type, plus the 4px inset): the e2e measures the drawn boxes.

const TODAY = '2026-11-10';
const wide = (label: string): number => [...label].length * 7 + 4;

describe('roadmap labels', () => {
  for (const { value: scale } of SCALES as readonly { value: Scale }[]) {
    for (const width of [390, 1440]) {
      it(`the ${scale} scale at ${width}px: the unit labels and the context labels each stand apart`, () => {
        const map = buildRoadmap(goals(), TODAY, scale, width);
        for (const row of [map.minor, map.major]) {
          for (let i = 1; i < row.length; i++) {
            const before = row[i - 1]!;
            const gap = row[i]!.at - before.at;
            // a day label is centred in its day; every other one starts at its tick
            const need = scale === 'day' && row === map.minor ? (wide(before.label) + wide(row[i]!.label)) / 2 : wide(before.label);
            expect(gap, `${before.label} → ${row[i]!.label}`).toBeGreaterThanOrEqual(need);
          }
        }
      });
    }
  }
});
