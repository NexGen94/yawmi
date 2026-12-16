import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

import { RefreshError } from '../api/auth';
import { isAbortOrTimeout } from '../lib/timeout';
import { flushSettled } from '../sync/triggers';
import { mayAct, readCache, type ScopeTicket, scopeTicket, ticketHolds, writeCache } from './cache';

export type QueryState = 'loading' | 'ready' | 'error' | 'offline';

export interface QueryResult<T> {
  data: T | undefined;
  state: QueryState;
  stale: boolean;
  /** When the data last shown was read: the moment of the last successful reading, or when the saved copy was
   *  saved. It stays through a failed refresh (so a page can say «آخر نسخة 14:05» over the copy it keeps), never
   *  becomes the time of the failure, and is dropped with the data when the key or the person changes. */
  cachedAt?: string;
  /** The scope `data` was read under. Optional so a `QueryResult` built by hand still type-checks;
   *  a holder that finds none keeps nothing of it (it never takes a fresh ticket in its place). */
  ticket?: ScopeTicket;
  reload(): void;
}

/** No answer to show: the connection, a timeout, or a token refresh that failed for a passing reason
 *  (R-handover M-5). The saved copy stays on screen in each case. */
function isNetworkError(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  if (error instanceof RefreshError) return true;
  if (isAbortOrTimeout(error)) return true;
  if (typeof error === 'object' && error !== null && 'status' in error && (error as { status: unknown }).status === 0) {
    return true;
  }
  return false;
}

/**
 * How long a reading may take before the page gives up on it and shows its saved copy, as when the
 * connection is down (R-handover M-6: a reading that never answered left the page on «loading»).
 * Mutable for tests only.
 */
export const queryTimeouts = { ms: 20_000 };

/** `fetcher`, bounded by `queryTimeouts.ms`. The signal aborts at the bound or when `cancel` fires,
 *  for a fetcher that passes it on; the bound holds for one that does not. */
function bounded<T>(fetcher: (signal: AbortSignal) => Promise<T>, cancel: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const stop = (): void => controller.abort(cancel.reason);
  cancel.addEventListener('abort', stop, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new DOMException('the reading took too long', 'TimeoutError');
      controller.abort(error);
      reject(error);
    }, queryTimeouts.ms);
  });
  return Promise.race([fetcher(controller.signal), timeout]).finally(() => {
    clearTimeout(timer);
    cancel.removeEventListener('abort', stop);
  });
}

export interface QueryOptions {
  /** Keep a saved copy of the answer, and show it offline (default true). Off for answers that depend on
   *  what the person typed: a copy for each search would pile up on the device, and the copy of another
   *  search is no answer to this one. Read for the key of the moment: it must not change without the key. */
  cache?: boolean;
  /** On a failed reading that is not the connection (an HTTP error), keep the last good answer, or on a fresh visit the
   *  saved copy, instead of showing nothing: `state` is `error` and `stale` is true, `cachedAt` is the time of the data
   *  kept. Off by default: most pages show the failure alone (default false). */
  keepOnError?: boolean;
}

/** Reads `fetcher` for `key`, with the saved copy as the answer offline. `fetcher` gets an
 *  `AbortSignal` it may pass to the request: it aborts at the timeout and when the page moves on. */
export function useQuery<T>(key: string, fetcher: (signal: AbortSignal) => Promise<T>, options: QueryOptions = {}): QueryResult<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const [state, setState] = useState<QueryState>('loading');
  const [stale, setStale] = useState<boolean>(false);
  const [cachedAt, setCachedAt] = useState<string | undefined>(undefined);
  // The key the timestamp belongs to: a reading under another key starts without one.
  const stampKey = useRef(key);
  const [ticket, setTicket] = useState<ScopeTicket | undefined>(undefined);
  const [nonce, setNonce] = useState(0);

  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const cacheRef = useRef(options.cache !== false);
  cacheRef.current = options.cache !== false;
  const keepRef = useRef(options.keepOnError === true);
  keepRef.current = options.keepOnError === true;
  // The data held and the key it was read for: a failure keeps it only for the same key.
  const heldRef = useRef<{ key: string; has: boolean }>({ key, has: false });
  const stateRef = useRef(state);
  stateRef.current = state;

  const reload = useCallback(() => {
    setNonce((n) => n + 1);
  }, []);

  // The connection is back: a page that shows its saved copy asks the server again, so the badge
  // «نسخة محفوظة · بلا اتصال» clears without a reload. So does a page whose first request is still
  // out: it went out offline, and when it fails it would put the saved copy over a live page (the
  // reload cancels it). One place for every page.
  // It asks only once the outbox flush that the connection also started has ended: read earlier, the
  // server's copy would not yet hold what this device logged offline, and the page would flicker
  // back to before the sync (R-handover M-6).
  useEffect(() => {
    let alive = true;
    const onOnline = (): void => {
      void flushSettled().then(() => {
        if (alive && (stateRef.current === 'offline' || stateRef.current === 'loading')) reload();
      });
    };
    window.addEventListener('online', onOnline);
    return () => {
      alive = false;
      window.removeEventListener('online', onOnline);
    };
  }, [reload]);

  useEffect(() => {
    let cancelled = false;
    const cancel = new AbortController();
    setState('loading');
    if (stampKey.current !== key) {
      stampKey.current = key;
      setCachedAt(undefined);
    }

    async function execute() {
      // The scope this reading is for (security review of PR 75, S2; SEC-5): an answer that arrives
      // after the person changed, or the session ended, is neither shown nor saved into the next
      // scope's database. Taken before the first `await`.
      const ticket = scopeTicket();
      try {
        const result = await bounded(fetcherRef.current, cancel.signal);
        if (cancelled || !ticketHolds(ticket)) return;
        heldRef.current = { key, has: true };
        setData(result);
        setTicket(ticket);
        setCachedAt(new Date().toISOString());
        setState('ready');
        setStale(false);
        if (cacheRef.current && mayAct()) void writeCache(key, result, ticket).catch(() => {});
      } catch (error: unknown) {
        if (cancelled) return;
        if (isNetworkError(error)) {
          let cached: { value: T; savedAt: string } | undefined;
          try {
            cached = cacheRef.current ? await readCache<T>(key) : undefined;
          } catch {
            cached = undefined;
          }
          if (cancelled || !ticketHolds(ticket)) return;
          if (cached !== undefined) {
            heldRef.current = { key, has: true };
            setData(cached.value);
            setTicket(ticket);
            setCachedAt(cached.savedAt);
            setState('offline');
            setStale(true);
          } else {
            heldRef.current = { key, has: false };
            setData(undefined);
            setTicket(undefined);
            setCachedAt(undefined);
            setState('offline');
            setStale(false);
          }
        } else if (keepRef.current) {
          // A server failure: the last good answer stays (its time with it); with none, the saved copy of a fresh visit.
          let kept = heldRef.current.has && heldRef.current.key === key;
          let cached: { value: T; savedAt: string } | undefined;
          if (!kept) {
            try {
              cached = cacheRef.current ? await readCache<T>(key) : undefined;
            } catch {
              cached = undefined;
            }
          }
          if (cancelled || !ticketHolds(ticket)) return;
          if (cached !== undefined) {
            heldRef.current = { key, has: true };
            setData(cached.value);
            setTicket(ticket);
            setCachedAt(cached.savedAt);
            kept = true;
          }
          if (!kept) {
            heldRef.current = { key, has: false };
            setData(undefined);
            setTicket(undefined);
            setCachedAt(undefined);
          }
          setState('error');
          setStale(kept);
        } else {
          heldRef.current = { key, has: false };
          setData(undefined);
          setTicket(undefined);
          setState('error');
          setStale(false);
        }
      }
    }

    void execute();

    return () => {
      cancelled = true;
      cancel.abort();
    };
  }, [key, nonce]);

  return { data, state, stale, cachedAt, ticket, reload };
}
