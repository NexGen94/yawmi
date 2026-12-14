// The favorites (D-158 م6): up to ten goals, habits and tasks a person starred, newest first, listed in the
// side panel. Kept on this device the way the digits are (settings/digits.ts): the `kv` store of the
// person's own database under 'favorites', written for the scope that was in force when the star was
// pressed (`kvSetFor`), and gone from memory on every change of person (SEC-5). A star pressed goes to the
// person's other devices through the server, and a newer list from there is taken (V2-P8,
// settings/synced.ts). Dropping a gone item or following a rename is every device's own work: not sent.
// Another device may keep more (the server takes 50): this one shows and edits the first ten, and keeps the
// rest under 'favorites-more' so that its own write sends them back untouched.

import { useEffect, useState } from 'preact/hooks';

import { kvGet, kvSetFor, scopeTicket, ticketHolds } from './cache';
import { keepChange, keepCopy, onServerValue, readStamp, type ServerValue, stampOf } from '../settings/synced';
import { onPersonChange } from '../sync/scope';

export type FavKind = 'goal' | 'habit' | 'task';

export interface Favorite {
  kind: FavKind;
  /** The id the page is opened by: a goal's ref, a habit's code, a task's id. */
  ref: string;
  title: string;
}

const KEY = 'favorites';
const MORE = 'favorites-more';
/** The most this device shows and edits. */
export const MAX_FAVORITES = 10;
/** The most the server keeps (api/yawmi/prefs/synced.py), the ones shown included. */
const MAX_KEPT = 50;

let current: Favorite[] = [];
/** The ones past the first ten, as the server had them: never shown, sent back as they are. */
let more: Favorite[] = [];
/** The moment of the list in force (settings/synced.ts); null for none or one kept before the sync. */
let stamp: string | null = null;
let loaded = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

const KINDS: readonly string[] = ['goal', 'habit', 'task'];
const same = (a: Favorite, kind: FavKind, ref: string): boolean => a.kind === kind && a.ref === ref;

/** A saved value cleaned: only whole entries, no doubles, at most `max`. */
function clean(value: unknown, max = MAX_FAVORITES): Favorite[] {
  if (!Array.isArray(value)) return [];
  const out: Favorite[] = [];
  for (const item of value as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const { kind, ref, title } = item as Record<string, unknown>;
    if (typeof kind !== 'string' || !KINDS.includes(kind) || typeof ref !== 'string' || ref === '' || typeof title !== 'string' || title === '') continue;
    if (out.some((f) => same(f, kind as FavKind, ref))) continue;
    out.push({ kind: kind as FavKind, ref, title });
    if (out.length === max) break;
  }
  return out;
}

function publish(): void {
  for (const listener of [...listeners]) listener();
}

/** The favorites in force now. */
export function getFavorites(): Favorite[] {
  return current;
}

export function isFavorite(kind: FavKind, ref: string): boolean {
  return current.some((f) => same(f, kind, ref));
}

/**
 * Reads what this device keeps for the person in force and puts it in force, unless the person changed
 * meanwhile (the scope is taken before the first `await`). Once per person: a second call waits for the
 * first.
 */
export function restoreFavorites(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (loading !== null) return loading;
  const ticket = scopeTicket();
  const run: Promise<void> = (async () => {
    const [saved, savedMore, at] = await Promise.all([
      kvGet<unknown>(KEY).catch(() => undefined),
      kvGet<unknown>(MORE).catch(() => undefined),
      readStamp(KEY),
    ]);
    if (!ticketHolds(ticket)) return;
    // a star pressed while the read was out has its own, newer moment
    stamp ??= at;
    // a star pressed while the read was out is newer than what was saved: it stays on top
    const pressed = current;
    current = [...pressed, ...clean(saved).filter((s) => !pressed.some((p) => same(p, s.kind, s.ref)))].slice(0, MAX_FAVORITES);
    more = clean(savedMore, MAX_KEPT - MAX_FAVORITES).filter((m) => !current.some((c) => same(c, m.kind, m.ref)));
    loaded = true;
    publish();
  })().finally(() => {
    if (loading === run) loading = null;
  });
  loading = run;
  return run;
}

/** What the server keeps: the ref is its id (64 characters at most: a longer one, or an empty title, is not
 *  sent, since one refused value would hold back the whole batch), and a title is cut to the 120 characters it
 *  takes. */
const toServer = (list: Favorite[]): ServerValue<'favorites'> =>
  list
    .filter((f) => [...f.ref].length <= 64 && f.title !== '')
    .map((f) => ({ kind: f.kind, id: f.ref, title: [...f.title].slice(0, 120).join('') }));

/** The whole list put in force: the first ten shown, the rest kept. */
function split(all: Favorite[]): void {
  current = all.slice(0, MAX_FAVORITES);
  more = all.slice(MAX_FAVORITES, MAX_KEPT);
}

/** Adds the favorite on top, or removes it when it is one; the eleventh pushes the oldest shown out (gone, as
 *  it always was). Taking one off brings the first kept past ten into view, as taking the write back would;
 *  starring one of those moves it to the top. */
export function toggleFavorite(f: Favorite): void {
  const ticket = scopeTicket();
  const there = isFavorite(f.kind, f.ref);
  const rest = current.filter((x) => !same(x, f.kind, f.ref));
  const restMore = more.filter((x) => !same(x, f.kind, f.ref));
  if (there) split([...rest, ...restMore]);
  else {
    current = [{ kind: f.kind, ref: f.ref, title: f.title }, ...rest].slice(0, MAX_FAVORITES);
    more = restMore;
  }
  // the moment of the press: a list from the server older than it never replaces it
  stamp = stampOf(stamp);
  const at = stamp;
  publish();
  const write = (): void => {
    // The write goes to the scope the press was made in; a person changed since gets nothing of it.
    void kvSetFor(MORE, more, ticket).catch(() => undefined);
    keepChange(KEY, 'favorites', current, toServer([...current, ...more]), at, ticket);
  };
  if (loaded) {
    write();
    return;
  }
  // Before the saved list is known a write would replace it with the one star: the press shows at once, and
  // is written after the read has put it on top of what was saved.
  void restoreFavorites().then(() => {
    if (ticketHolds(ticket)) write();
  });
}

/**
 * Changes the list in force once it is known, and keeps the result: `change` gets the list and returns the
 * new one, or null for "nothing to change". The scope is taken at the call, so a person changed since
 * gets nothing of it.
 */
function amend(change: (list: Favorite[]) => Favorite[] | null): void {
  const ticket = scopeTicket();
  const run = (): void => {
    if (!ticketHolds(ticket)) return;
    const next = change([...current, ...more]);
    if (next === null) return;
    split(next);
    publish();
    void kvSetFor(KEY, current, ticket).catch(() => undefined);
    void kvSetFor(MORE, more, ticket).catch(() => undefined);
  };
  if (loaded) {
    run();
    return;
  }
  void restoreFavorites().then(run);
}

/**
 * A page that holds all the items of one kind tells what is still there: `live(ref)` is the item's title
 * now, or undefined when it no longer exists or is done or archived. Favorites of that kind that are not
 * live are dropped, and a title that changed is stored anew. A blank live title keeps the stored one.
 */
export function syncFavorites(kind: FavKind, live: (ref: string) => string | undefined): void {
  amend((list) => {
    let changed = false;
    const next: Favorite[] = [];
    for (const f of list) {
      if (f.kind !== kind) {
        next.push(f);
        continue;
      }
      const title = live(f.ref);
      if (title === undefined) {
        changed = true;
        continue;
      }
      if (title !== '' && title !== f.title) {
        changed = true;
        next.push({ ...f, title });
        continue;
      }
      next.push(f);
    }
    return changed ? next : null;
  });
}

/** A star on screen knows its item's title: the stored one follows a rename. Never adds a favorite. */
export function refreshFavoriteTitle(kind: FavKind, ref: string, title: string): void {
  if (title === '') return;
  amend((list) => {
    if (!list.some((f) => same(f, kind, ref) && f.title !== title)) return null;
    return list.map((f) => (same(f, kind, ref) ? { ...f, title } : f));
  });
}

/** `syncFavorites` for a page: runs when the page's items change, and not while they are not all known
 *  (`live` null: still loading, a saved copy, or an error). */
export function useSyncFavorites(kind: FavKind, live: ((ref: string) => string | undefined) | null): void {
  useEffect(() => {
    if (live !== null) syncFavorites(kind, live);
  }, [kind, live]);
}

// A newer list from another device: taken once this device's copy is known, the ids as refs, ten shown.
onServerValue('favorites', {
  newest: () => restoreFavorites().then(() => stamp),
  take(value, at, ticket) {
    const list = value as ServerValue<'favorites'>;
    split(clean(list.map((f) => ({ kind: f.kind, ref: f.id, title: f.title })), MAX_KEPT));
    stamp = at;
    void kvSetFor(MORE, more, ticket).catch(() => undefined);
    void keepCopy(KEY, current, at, ticket);
    publish();
  },
});

// What is in memory is one person's: it goes on every change of person, in every tab, and what the next
// person has is read for them (`restoreFavorites`), never carried over.
onPersonChange(() => {
  current = [];
  more = [];
  stamp = null;
  loaded = false;
  loading = null;
  publish();
});

/** The favorites in force; the component draws again when they change, and the read starts with the first
 *  component that asks. */
export function useFavorites(): Favorite[] {
  const [list, setList] = useState<Favorite[]>(current);
  useEffect(() => {
    const update = (): void => {
      setList(current);
      // after a change of person the next person's list is read for the components still on screen
      if (!loaded && loading === null) void restoreFavorites();
    };
    listeners.add(update);
    void restoreFavorites();
    update();
    return () => {
      listeners.delete(update);
    };
  }, []);
  return list;
}
