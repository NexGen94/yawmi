// The AI settings of the person: the consent (`/v1/ai/consent`) and the visible memory
// (`/v1/ai/memory`). Reading keeps a saved copy like every page; every change is a settings call:
// it needs the network and is never queued (design 13.1, ruling 22).

import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

import { api } from '../api/client';
import type { components } from '../api/schema';
import { unwrap } from '../api/unwrap';
import { consentChanged } from '../ai/consent-events';
import { aiError, callAi, unwrapAi } from '../ai/useAi';
import { mayAct, type ScopeTicket, scopeFetch, scopeTicket, ticketHolds } from '../data/cache';
import { useQuery } from '../data/query';
import { OFFLINE_NOTE } from '../lib/notes';

export type ConsentOut = components['schemas']['ConsentOut'];
export type MemoryItem = components['schemas']['MemoryItem'];
export type MemoryList = components['schemas']['MemoryList'];

const FAILED = 'تعذّر الحفظ؛ يمكن المحاولة ثانية';

/** Why a change of the memory did not happen: the words of the server when it gave some. */
function reason(result: { kind: string; message?: string }): string {
  if (result.kind === 'offline') return OFFLINE_NOTE;
  return result.message ?? FAILED;
}

/**
 * Where a change is made (SEC-5 round 6): in the scope the page's reading belongs to, else the one in force
 * now. A page that outlived its person (held, or the person changed in this tab while it stood) changes
 * nothing for the next person: `null`, and the caller says the change did not happen. Otherwise the
 * ticket, to check again when the answer comes, and the `fetch` that ties the request to that person: a
 * refresh that brings another person's token sends nothing.
 */
function begin(read: ScopeTicket | undefined): { ticket: ScopeTicket; fetch: ReturnType<typeof scopeFetch> } | null {
  const ticket = read ?? scopeTicket();
  if (!ticketHolds(ticket) || !mayAct()) return null;
  return { ticket, fetch: scopeFetch() };
}

export interface UseConsent {
  data: ConsentOut | undefined;
  state: 'loading' | 'ready' | 'error' | 'offline';
  reload(): void;
  /** PUT the consent for the current provider; the message of a refusal, or null when it stands. */
  grant(personalText: boolean): Promise<string | null>;
  /** DELETE: the consent is withdrawn (the row stays on the server). */
  withdraw(): Promise<string | null>;
}

export function useConsent(): UseConsent {
  const query = useQuery<ConsentOut>('ai/consent', () => api.GET('/v1/ai/consent').then(unwrap));
  const [saved, setSaved] = useState<{ value: ConsentOut; base: ConsentOut | undefined } | undefined>(undefined);
  // What a change returned stands over the reading it was made on; a newer reading replaces it. Kept
  // with its reading (not reset by an effect) so a change cannot be wiped by a late effect.
  const data = saved !== undefined && saved.base === query.data ? saved.value : query.data;
  const reload = query.reload;

  const grant = useCallback(
    async (personalText: boolean): Promise<string | null> => {
      if (data === undefined) return FAILED;
      const scope = begin(query.ticket);
      if (scope === null) return FAILED;
      let mismatch = false;
      const result = await callAi(() =>
        api.PUT('/v1/ai/consent', { body: { provider: data.provider, personal_text: personalText }, fetch: scope.fetch }).then((r) => {
          mismatch = r.response.status === 409;
          return unwrapAi(r);
        }),
      );
      if (!ticketHolds(scope.ticket)) return FAILED;
      if (result.kind !== 'ok') {
        // 409 provider_mismatch: the provider changed on the server; read it again so the name follows.
        if (mismatch) reload();
        return reason(result);
      }
      setSaved({ value: result.value, base: query.data });
      consentChanged(result.value);
      return null;
    },
    [data, reload, query.data, query.ticket],
  );

  const withdraw = useCallback(async (): Promise<string | null> => {
    const scope = begin(query.ticket);
    if (scope === null) return FAILED;
    const result = await callAi(() => api.DELETE('/v1/ai/consent', { fetch: scope.fetch }).then(unwrapAi));
    if (!ticketHolds(scope.ticket)) return FAILED;
    if (result.kind !== 'ok') return reason(result);
    setSaved({ value: result.value, base: query.data });
    consentChanged(result.value);
    return null;
  }, [query.data, query.ticket]);

  return { data, state: query.state, reload: query.reload, grant, withdraw };
}

export interface UseMemory {
  items: MemoryItem[];
  /** Whether «رسالتي» and «رؤيتي» go with every request. */
  attached: { mission: boolean; vision: boolean };
  state: 'loading' | 'ready' | 'error' | 'offline';
  stale: boolean;
  loaded: boolean;
  reload(): void;
  /** Each returns the message of a refusal, or null when the server took it. */
  add(kind: 'rule' | 'note', text: string): Promise<string | null>;
  setActive(item: MemoryItem, active: boolean): Promise<string | null>;
  remove(item: MemoryItem): Promise<string | null>;
  reset(): Promise<string | null>;
}

export function useMemory(): UseMemory {
  const query = useQuery<MemoryList>('ai/memory', () => api.GET('/v1/ai/memory').then(unwrap));
  const [list, setList] = useState<MemoryList | undefined>(undefined);
  // A newer reading replaces what the changes made over the old one.
  useEffect(() => setList(query.data), [query.data]);
  // The scope the reading belongs to, read by the changes below when they start (a change never takes the
  // place of a person who left: see `begin`).
  const read = useRef(query.ticket);
  read.current = query.ticket;

  const add = useCallback(async (kind: 'rule' | 'note', text: string): Promise<string | null> => {
    const scope = begin(read.current);
    if (scope === null) return FAILED;
    const result = await callAi(() => api.POST('/v1/ai/memory', { body: { kind, text }, fetch: scope.fetch }).then(unwrapAi));
    if (!ticketHolds(scope.ticket)) return FAILED;
    if (result.kind !== 'ok') return reason(result);
    setList((l) => (l === undefined ? l : { ...l, items: [...l.items, result.value] }));
    return null;
  }, []);

  const setActive = useCallback(async (item: MemoryItem, active: boolean): Promise<string | null> => {
    const scope = begin(read.current);
    if (scope === null) return FAILED;
    const result = await callAi(() =>
      api
        .PATCH('/v1/ai/memory/{memory_id}', { params: { path: { memory_id: item.id } }, body: { active }, fetch: scope.fetch })
        .then(unwrapAi),
    );
    if (!ticketHolds(scope.ticket)) return FAILED;
    if (result.kind !== 'ok') return reason(result);
    setList((l) => (l === undefined ? l : { ...l, items: l.items.map((i) => (i.id === item.id ? result.value : i)) }));
    return null;
  }, []);

  const remove = useCallback(async (item: MemoryItem): Promise<string | null> => {
    const scope = begin(read.current);
    if (scope === null) return FAILED;
    const result = await callAi(async () => {
      const r = await api.DELETE('/v1/ai/memory/{memory_id}', { params: { path: { memory_id: item.id } }, fetch: scope.fetch });
      if (!r.response.ok) throw aiError(r);
    });
    if (!ticketHolds(scope.ticket)) return FAILED;
    if (result.kind !== 'ok') return reason(result);
    setList((l) => (l === undefined ? l : { ...l, items: l.items.filter((i) => i.id !== item.id) }));
    return null;
  }, []);

  const reset = useCallback(async (): Promise<string | null> => {
    const scope = begin(read.current);
    if (scope === null) return FAILED;
    const result = await callAi(async () => {
      const r = await api.DELETE('/v1/ai/memory', { fetch: scope.fetch });
      if (!r.response.ok) throw aiError(r);
    });
    if (!ticketHolds(scope.ticket)) return FAILED;
    if (result.kind !== 'ok') return reason(result);
    setList((l) => (l === undefined ? l : { ...l, items: [] }));
    return null;
  }, []);

  return {
    items: list?.items ?? [],
    attached: list?.attached ?? { mission: false, vision: false },
    state: query.state,
    stale: query.stale,
    loaded: list !== undefined,
    reload: query.reload,
    add,
    setActive,
    remove,
    reset,
  };
}
