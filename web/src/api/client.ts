// The typed API client: openapi-fetch over the generated `paths` (schema.d.ts, from
// openapi/openapi.json with `npm run gen:api`), sending through `authedFetch`, so every call
// carries the in-memory bearer token, shares one cookie refresh on a 401 and is replayed once.
// A dead session surfaces as a thrown `Unauthorized`, as with `authedFetch` itself.
//
// A write (any method but GET and HEAD) carries a person's own content, so it is tied to the person in
// force when it is sent (SEC-5 round 6): it goes out only while the page may act (`mayAct`: not held, and
// someone signed in on a browser that uses accounts) and only under a token that names that person, the
// first send and the replay after a refresh alike (`authedFetchAs`). A request that cannot go out that
// way answers `NOT_SENT_STATUS` at once, a reply every writer already turns into its failure text, so
// a page that holds the previous person's typed text never sends it under the next person's account. A
// writer that wants a tighter tie (the person at the start of a longer action) passes its own `fetch`
// (`scopeFetch`), which this default leaves alone.

import createClient, { type ClientOptions } from 'openapi-fetch';

import { currentUser, mayAct } from '../sync/scope';
import { authedFetch, authedFetchAs, UserChanged } from './auth';
import type { paths } from './schema';

/**
 * Empty, not `/v1`: every path in the generated schema already starts with `/v1/`
 * (`/v1/events`, `/v1/habits`, ...) and openapi-fetch joins `baseUrl + path`, so a `/v1` base
 * would request `/v1/v1/events`. Relative, so the browser resolves it against the page origin.
 */
export const API_BASE_URL = '';

/** The status of the reply a write gets when it was not sent for the person in force (a 503: not sent, try again). */
export const NOT_SENT_STATUS = 503;

const notSent = (): Response => new Response(null, { status: NOT_SENT_STATUS, headers: { 'X-Yawmi-Not-Sent': 'scope' } });

/** The default `fetch` of the client: reads go as they are, writes are tied to the person in force. */
export async function scopedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const method = (input instanceof Request ? input.method : (init?.method ?? 'GET')).toUpperCase();
  if (method === 'GET' || method === 'HEAD') return authedFetch(input, init);
  if (!mayAct()) return notSent();
  try {
    return await authedFetchAs(currentUser(), input, init);
  } catch (error: unknown) {
    if (error instanceof UserChanged) return notSent();
    throw error;
  }
}

export function createApi(options: Omit<ClientOptions, 'fetch'> = {}) {
  return createClient<paths>({ baseUrl: API_BASE_URL, ...options, fetch: scopedFetch });
}

export const api = createApi();
