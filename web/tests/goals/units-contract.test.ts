import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { TOTAL_UNITS } from '../../src/goals/basis';

// The server decides which KPIs are totals (`TOTAL_UNITS` in api/yawmi/domain/habits.py); the web
// repeats the set so the home page never says what the goal page denies. This test reads the
// server's source and fails when the two sets drift.
const SERVER = resolve(__dirname, '../../../api/yawmi/domain/habits.py');

function serverTotalUnits(): string[] {
  const source = readFileSync(SERVER, 'utf8');
  const match = /^TOTAL_UNITS: frozenset\[str\] = frozenset\(\{([^}]*)\}\)/m.exec(source);
  if (match === null) throw new Error('TOTAL_UNITS not found in habits.py');
  return [...(match[1] ?? '').matchAll(/"([^"]+)"/g)].map((m) => m[1] as string);
}

describe('the web and the server agree on which units are totals', () => {
  it('has the same set as api/yawmi/domain/habits.py', () => {
    const server = serverTotalUnits();
    expect(server.length).toBeGreaterThan(0);
    expect([...TOTAL_UNITS].sort()).toEqual([...server].sort());
  });
});
