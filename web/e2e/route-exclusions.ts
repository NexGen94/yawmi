/** Routes of `src/app.tsx` that the end-to-end sweep (`pages.spec.ts`) does not visit, each with the
 *  reason. The list is checked by `tests/route-coverage.test.ts`: a route in no case and not here
 *  fails the test, and an entry without a reason does too. Adding a route here needs the reason in
 *  words that a reviewer can accept; it is never a way to skip a page that can be reached. */
export interface RouteExclusion {
  /** The path as the router writes it (`/habits/:code`). */
  path: string;
  reason: string;
}

export const ROUTE_EXCLUSIONS: readonly RouteExclusion[] = [];
