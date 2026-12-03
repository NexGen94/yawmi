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

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchOne<T>(fetchPage: (cursor?: string) => Promise<PageOf<T>>, cursor: string | undefined): Promise<PageOf<T>> {
  for (let retry = 0; ; retry += 1) {
    try {
      return await fetchPage(cursor);
    } catch (error) {
      // `Retry-After` is not read: `unwrap` keeps the status only
      if (error instanceof HttpError && error.status === 429 && retry < RETRIES_AFTER_429) {
        await wait(RETRY_AFTER_429_MS);
        continue;
      }
      throw error;
    }
  }
}

/** Every item of a paged list, in order. Throws after `maxPages` pages instead of looping for ever. */
export async function readAllPages<T>(fetchPage: (cursor?: string) => Promise<PageOf<T>>, maxPages = 1000): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page += 1) {
    const result = await fetchOne(fetchPage, cursor);
    items.push(...result.items);
    if (!result.next_cursor) return items;
    cursor = result.next_cursor;
  }
  throw new Error(`more than ${maxPages} pages`);
}
