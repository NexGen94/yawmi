// What the address says about the page: `?scope=today|upcoming|nodate|done`, `?goal=<ref>|free`,
// `?group=goal`, and the form (`?new=1`, `?task=<id>`). Anything else is ignored, never an error.

import type { Scope } from './types';

const SCOPES: readonly Scope[] = ['today', 'upcoming', 'nodate', 'done'];

/** The scope the address names; a missing or invalid one is `today`. */
export function parseScope(value: string | undefined): Scope {
  return SCOPES.find((s) => s === value) ?? 'today';
}
