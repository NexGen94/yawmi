// The server's indicators for one habit (`GET /v1/habits/{code}/progress`): strength, the last periods,
// the total. One fetcher and one query key for the board and the detail page, so the strength a row
// says is the number the detail ring shows, and the copy saved for one serves the other offline.

import { api } from '../api/client';
import type { components } from '../api/schema';
import { HttpError, unwrap } from '../api/unwrap';
import type { Day } from '../domain/types';

export type ProgressOut = components['schemas']['ProgressOut'];

export const progressQueryKey = (code: string, day: Day): string => `habit-progress:${code}:${day}`;

/** The habit's indicators; a habit the server does not know answers 404, which is «no such habit»
 *  (`null`), not an error. */
export async function fetchHabitProgress(code: string, signal?: AbortSignal): Promise<ProgressOut | null> {
  try {
    return unwrap(await api.GET('/v1/habits/{code}/progress', { params: { path: { code } }, signal }));
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return null;
    throw error;
  }
}
