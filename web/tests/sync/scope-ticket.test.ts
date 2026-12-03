// @vitest-environment happy-dom
// SEC-5, M1 and M2: the scope ticket. Work that came back from an awaited request carries the scope it
// was started for, and writes nothing once that scope ended or changed.
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { scopeTicket, ticketHolds, writeCache } from '../../src/data/cache';
import { closeDb } from '../../src/sync/outbox';
import {
  currentUser,
  endScope,
  followTokenUser,
  loadScope,
  mayAct,
  scopeHeld,
  setCurrentUser,
  startScope,
  syncScope,
} from '../../src/sync/scope';
import { cachedValue, databaseNames } from '../helpers/idb-named';
import { USER_A, USER_B } from '../helpers/tokens';

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
});
afterEach(() => {
  closeDb();
  localStorage.clear();
  loadScope();
});

describe('a ticket', () => {
  it('holds while nothing changes', () => {
    setCurrentUser(USER_A);
    const ticket = scopeTicket();
    expect(ticketHolds(ticket)).toBe(true);
    expect(ticketHolds(ticket)).toBe(true);
  });

  it('holds on a browser from before accounts while nothing changes', () => {
    const ticket = scopeTicket();
    expect(ticket.db).toBe('yawmi');
    expect(ticketHolds(ticket)).toBe(true);
  });

  it('fails after another person is set', () => {
    setCurrentUser(USER_A);
    const ticket = scopeTicket();
    setCurrentUser(USER_B);
    expect(ticketHolds(ticket)).toBe(false);
  });

  it('fails after A, then B, then A again (the same database name is not the same scope)', () => {
    setCurrentUser(USER_A);
    const ticket = scopeTicket();
    setCurrentUser(USER_B);
    setCurrentUser(USER_A);
    expect(ticket.db).toBe(scopeTicket().db);
    expect(ticketHolds(ticket)).toBe(false);
  });

  it('fails after endScope() when someone was signed in', () => {
    setCurrentUser(USER_A);
    const ticket = scopeTicket();
    endScope();
    expect(currentUser()).toBeNull();
    expect(ticketHolds(ticket)).toBe(false);
  });

  it('fails after endScope() when nobody was named (a browser from before accounts)', () => {
    const ticket = scopeTicket();
    expect(currentUser()).toBeNull();
    endScope();
    expect(ticketHolds(ticket)).toBe(false);
  });

  it('fails when the stored person changes and no event was delivered (a stale tab)', () => {
    setCurrentUser(USER_A);
    const ticket = scopeTicket();
    localStorage.removeItem('yawmi.user');
    expect(ticketHolds(ticket)).toBe(false);
    expect(currentUser()).toBeNull();
  });

  it('fails when another person is stored and no event was delivered', () => {
    setCurrentUser(USER_A);
    const ticket = scopeTicket();
    localStorage.setItem('yawmi.user', USER_B);
    expect(ticketHolds(ticket)).toBe(false);
    expect(currentUser()).toBe(USER_B);
  });
});

describe('scopeHeld()', () => {
  it('is false at the start', () => {
    expect(scopeHeld()).toBe(false);
    setCurrentUser(USER_A);
    expect(scopeHeld()).toBe(false);
  });

  it('is true after endScope(), whether someone was signed in or not', () => {
    setCurrentUser(USER_A);
    endScope();
    expect(scopeHeld()).toBe(true);
    loadScope();
    expect(scopeHeld()).toBe(false);
    endScope();
    expect(scopeHeld()).toBe(true);
  });

  it('is true after another tab changed the person to someone else (noticed by any call)', () => {
    setCurrentUser(USER_A);
    localStorage.setItem('yawmi.user', USER_B);
    syncScope();
    expect(scopeHeld()).toBe(true);
  });

  it('is true after followTokenUser', () => {
    setCurrentUser(USER_A);
    followTokenUser(USER_B);
    expect(scopeHeld()).toBe(true);
  });

  it('ends with the next change of person', () => {
    setCurrentUser(USER_A);
    endScope();
    expect(scopeHeld()).toBe(true);
    setCurrentUser(USER_B);
    expect(scopeHeld()).toBe(false);
  });

  it('ends with startScope() and with loadScope()', () => {
    endScope();
    expect(scopeHeld()).toBe(true);
    startScope();
    expect(scopeHeld()).toBe(false);
    endScope();
    loadScope();
    expect(scopeHeld()).toBe(false);
  });
});

describe('writeCache with a ticket', () => {
  it('writes while the ticket holds', async () => {
    setCurrentUser(USER_A);
    expect(await writeCache('k', { v: 1 }, scopeTicket())).toBe(true);
    expect(await cachedValue(`yawmi-user-${USER_A}`, 'k')).toEqual({ v: 1 });
  });

  it('returns false and writes nothing with a stale ticket', async () => {
    setCurrentUser(USER_A);
    const ticket = scopeTicket();
    setCurrentUser(USER_B);
    expect(await writeCache('k', { v: 1 }, ticket)).toBe(false);
    expect(await cachedValue(`yawmi-user-${USER_B}`, 'k')).toBeUndefined();
    expect(await cachedValue(`yawmi-user-${USER_A}`, 'k')).toBeUndefined();
    expect(await databaseNames()).toEqual([]);
  });

  it('writes nothing when the scope changes while the database is still opening', async () => {
    setCurrentUser(USER_A);
    const ticket = scopeTicket();
    const written = writeCache('k', { v: 1 }, ticket);
    // `writeCache` has asked for A's database and is waiting for it; the person changes now.
    setCurrentUser(USER_B);
    expect(await written).toBe(false);
    expect(await cachedValue(`yawmi-user-${USER_A}`, 'k')).toBeUndefined();
    expect(await cachedValue(`yawmi-user-${USER_B}`, 'k')).toBeUndefined();
  });
});

describe('mayAct()', () => {
  it('is true for a signed-in person and for a browser from before accounts', () => {
    expect(mayAct()).toBe(true);
    setCurrentUser(USER_A);
    expect(mayAct()).toBe(true);
  });

  it('is false once the page is held: the session ended here, or another tab changed the person', () => {
    setCurrentUser(USER_A);
    endScope();
    expect(mayAct()).toBe(false);
    setCurrentUser(USER_A);
    expect(mayAct()).toBe(true);
    localStorage.setItem('yawmi.user', USER_B);
    expect(mayAct()).toBe(false);
  });

  it('is false while nobody is signed in on a browser that uses accounts, and follows the stored person', () => {
    setCurrentUser(USER_A);
    localStorage.removeItem('yawmi.user');
    expect(mayAct()).toBe(false);
    expect(currentUser()).toBeNull();
  });

  it('is true again when a session starts', () => {
    endScope();
    expect(mayAct()).toBe(false);
    startScope();
    expect(mayAct()).toBe(true);
  });
});
