// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { kvGet, scopeTicket } from '../../src/data/cache';
import { takeGraceNotice } from '../../src/pages/habits/achievements/grace-notice';
import type { AchievementsOut } from '../../src/pages/habits/achievements/data';
import { closeDb } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { freshDevice } from '../helpers/scope-fixtures';
import { USER_A, USER_B } from '../helpers/tokens';

// SEC-7 (V3-08 round 2): the grace notice is said for the read it came from. It is taken under the ticket of the
// query that read «إنجازاتي», not a fresh one: after a change of person a late read says nothing and marks nothing
// in the next person's store.

const OUT = {
  today: '2026-11-10',
  grace_per_month: 2,
  rest_weekday: 5,
  habits: [
    { code: 'read', title_ar: 'القراءة', unit: 'day', active: true, streak: 12, best: 12, grace_used: ['2026-11-09'], grace_left: 1, earned: [], upcoming: null },
  ],
  celebrate: null,
} as unknown as AchievementsOut;

beforeEach(() => {
  freshDevice();
});
afterEach(() => {
  closeDb();
  localStorage.clear();
  setCurrentUser(null);
  loadScope();
});

describe('the grace notice and the person it was read for', () => {
  it('says the use under the read\'s ticket while it holds', async () => {
    setCurrentUser(USER_A);
    expect(await takeGraceNotice(OUT, scopeTicket())).toBe('استُعمل يوم سماح لـ«القراءة»، والسلسلة محفوظة');
  });

  it('after a change of person, a read of the previous person says nothing and marks nothing', async () => {
    setCurrentUser(USER_A);
    const ticket = scopeTicket();
    setCurrentUser(USER_B);
    expect(await takeGraceNotice(OUT, ticket)).toBeNull();
    expect(await kvGet('grace-said')).toBeUndefined();
  });

  it('a read with no ticket says nothing (it never takes a fresh one in its place)', async () => {
    setCurrentUser(USER_A);
    expect(await takeGraceNotice(OUT, undefined)).toBeNull();
  });
});
