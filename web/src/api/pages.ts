// Reads a paged list to its end: follows `next_cursor` until the server stops sending one.
//
// The four lists the server pages (tasks, a goal's tasks, focus sessions, breath sessions) answer
// at most 2,000 rows at a time and say where the next page starts. The pages here send no `limit`,
// so the server's default applies and a lower server maximum can never turn a read into a 422.
// What a screen shows does not change: it still gets every row, as one array.

import { HttpError } from './unwrap';

export interface PageOf<T> {
  items: T[];
  next_cursor?: string | null;
}

/** A page that gets 429 is asked for again after this long (the API allows 60 a minute). */
export const RETRY_AFTER_429_MS = 2000;
/** How many times one page is asked for again after a 429, before the read fails. */
export const RETRIES_AFTER_429 = 3;

const wait = (ms: number, signal: AbortSignal | undefined): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    function stop(): void {
      clearTimeout(timer);
      resolve();
    }
    signal?.addEventListener('abort', stop, { once: true });
  });

/** Throws the reason the signal aborted with, so a read that was left stops asking for pages. */
function stopIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw signal.reason ?? new DOMException('the read was cancelled', 'AbortError');
}

type FetchPage<T> = (cursor?: string, signal?: AbortSignal) => Promise<PageOf<T>>;

async function fetchOne<T>(fetchPage: FetchPage<T>, cursor: string | undefined, signal: AbortSignal | undefined): Promise<PageOf<T>> {
  for (let retry = 0; ; retry += 1) {
    stopIfAborted(signal);
    try {
      return await fetchPage(cursor, signal);
    } catch (error) {
      // `Retry-After` is not read: `unwrap` keeps the status only
      if (error instanceof HttpError && error.status === 429 && retry < RETRIES_AFTER_429) {
        await wait(RETRY_AFTER_429_MS, signal);
        continue;
      }
      throw error;
    }
  }
}

/**
 * Every item of a paged list, in order. Throws after `maxPages` pages instead of looping for ever.
 * With a `signal` (the one `useQuery` hands its fetcher), a read that is cancelled, or that outlives
 * a sign-out or a change of person, asks for no further page and does not wait out a 429: the old
 * person's cursor never goes out under the next person's token.
 */
export async function readAllPages<T>(fetchPage: FetchPage<T>, maxPages = 1000, signal?: AbortSignal): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page += 1) {
    const result = await fetchOne(fetchPage, cursor, signal);
    items.push(...result.items);
    if (!result.next_cursor) return items;
    cursor = result.next_cursor;
  }
  throw new Error(`more than ${maxPages} pages`);
}
