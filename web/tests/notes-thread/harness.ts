// The stub server and the device helpers of the notes-thread tests (V2-P7). The server keeps the notes it
// takes; `state` makes it go down (every request fails as without a connection) or answer a create, an
// edit or a delete in a given way. Every request is recorded with its `Authorization` header.
import { vi } from 'vitest';

import { storedNotes } from '../../src/notes-thread/data';
import { keysNamed, readNamed } from '../helpers/idb-named';

export const HABIT = 'h_read';
/** A habit the server does not have: a note on it is refused as gone. */
export const MISSING = 'h_missing';
/** A task the server does not have yet. */
export const NEW_TASK = '0193a000-0000-7000-8000-0000000000aa';

export type Stored = { id: string; kind: string; item: string; body: string; edited_at?: string | null; editable_until?: string; refused?: string; tries?: number };
export interface Call {
  method: string;
  path: string;
  body: Record<string, unknown> | undefined;
  auth: string;
}

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

type Answer = (body: Record<string, unknown> | undefined, id?: string) => Response | undefined;

export const CREATED_AT = '2026-12-14T06:00:00+00:00';

export function server() {
  const notes: Stored[] = [];
  const calls: Call[] = [];
  const state: { down: boolean; events?: () => Response; get?: () => Response | undefined; post?: Answer; patch?: Answer; del?: Answer } = { down: false };
  const out = (n: Stored) => ({
    id: n.id,
    kind: n.kind,
    item: n.item,
    body: n.body,
    created_at: CREATED_AT,
    edited_at: n.edited_at ?? null,
    deleted_at: null,
    editable_until: n.editable_until ?? '2999-12-15T06:00:00+00:00',
  });
  const route = (method: string, path: string, body: Record<string, unknown> | undefined): Response => {
    // the outbox's own sync: the server is busy, so its events stay queued (this stub keeps no tasks), unless
    // `state.events` answers
    if (path === '/v1/events') return state.events?.() ?? json({ detail: 'busy' }, 503);
    if (path === '/v1/notes' && method === 'GET') return state.get?.() ?? json({ items: notes.map(out), next_cursor: null });
    if (path === '/v1/notes' && method === 'POST') {
      const custom = state.post?.(body);
      if (custom) return custom;
      const note = body as unknown as Stored;
      if (note.item === MISSING || note.item === NEW_TASK) return json({ detail: 'العنصر غير موجود' }, 404);
      const known = notes.find((n) => n.id === note.id);
      if (known) return json(out(known), 200);
      notes.push({ id: note.id, kind: note.kind, item: note.item, body: note.body });
      return json(out(note), 201);
    }
    const one = /^\/v1\/notes\/(.+)$/.exec(path);
    if (one) {
      const id = one[1] ?? '';
      const at = notes.findIndex((n) => n.id === id);
      const custom = (method === 'PATCH' ? state.patch : state.del)?.(body, id);
      if (custom) return custom;
      if (at < 0) return json({ detail: 'الملاحظة غير موجودة' }, 404);
      if (method === 'DELETE') {
        notes.splice(at, 1);
        return new Response(null, { status: 204 });
      }
      const note = notes[at] as Stored;
      note.body = String(body?.body ?? '');
      note.edited_at = '2026-12-14T07:00:00+00:00';
      return json(out(note));
    }
    return json({ detail: 'not found' }, 404);
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const url = new URL(request.url, 'http://localhost');
      const text = request.method === 'GET' ? '' : await request.clone().text();
      const body = text ? (JSON.parse(text) as Record<string, unknown>) : undefined;
      calls.push({ method: request.method, path: url.pathname, body, auth: request.headers.get('Authorization') ?? '' });
      if (state.down) throw new TypeError('offline');
      return route(request.method, url.pathname, body);
    }),
  );
  const of = (method: string, path: string): Call[] => calls.filter((c) => c.method === method && c.path === path);
  return { notes, calls, state, of };
}

/** The notes this device keeps for the person in force, oldest first. */
export function stored(): Promise<Stored[]> {
  return storedNotes() as Promise<Stored[]>;
}

/** The notes kept in one person's own database, whoever is signed in now. */
export async function storedIn(user: string): Promise<Stored[]> {
  const name = `yawmi-user-${user}`;
  const keys = (await keysNamed(name, 'kv')).filter((k) => String(k).startsWith('notes-pending:'));
  return Promise.all(keys.map(async (k) => (await readNamed(name, 'kv', k)) as Stored));
}
