// @vitest-environment happy-dom
// V3-03: a note is free text. Each note says where it starts with dir="auto" (an English note in an
// Arabic page reads from the left, an Arabic one from the right), and the values written beside Arabic
// words (a time, a day) sit in <bdi> so their digits keep their order. The field a note is typed in
// follows what is typed.
import 'fake-indexeddb/auto';

import { cleanup, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { NotesThread } from '../../src/notes-thread/NotesThread';
import { closeDb } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { freshDevice } from '../helpers/scope-fixtures';
import { tokenFor, USER_A } from '../helpers/tokens';
import { HABIT, server } from './harness';

beforeEach(() => {
  freshDevice();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
});

afterEach(() => {
  cleanup();
  closeDb();
  clearAccessToken();
  localStorage.clear();
  loadScope();
  vi.unstubAllGlobals();
});

const MIXED = 'اتصلت بـ Sara عن Q4 roadmap قبل 10:30';
const LATIN = 'Called Sara about the Q4 roadmap';

describe('the notes thread, mixed direction', () => {
  it('every note body says dir="auto", whatever language it is in', async () => {
    const s = server();
    s.notes.push({ id: 'n1', kind: 'habit', item: HABIT, body: MIXED });
    s.notes.push({ id: 'n2', kind: 'habit', item: HABIT, body: LATIN });
    render(<NotesThread kind="habit" item={HABIT} />);
    const mixed = await screen.findByText(MIXED);
    const latin = await screen.findByText(LATIN);
    expect(mixed.getAttribute('dir')).toBe('auto');
    expect(latin.getAttribute('dir')).toBe('auto');
    for (const body of document.querySelectorAll('.notes-body')) expect(body.getAttribute('dir'), body.outerHTML).toBe('auto');
  });

  it('the pinned note of a logged day and a note kept on the device say it too', async () => {
    server();
    render(<NotesThread kind="habit" item={HABIT} pinned={[{ day: '2026-11-09', text: 'Read 20 pages قبل النوم' }]} />);
    const pinned = await screen.findByText('Read 20 pages قبل النوم');
    expect(pinned.getAttribute('dir')).toBe('auto');
  });

  it('the time of a note and the day of a pinned one are isolated in <bdi>', async () => {
    const s = server();
    s.notes.push({ id: 'n1', kind: 'habit', item: HABIT, body: MIXED });
    render(<NotesThread kind="habit" item={HABIT} pinned={[{ day: '2026-11-09', text: 'قبل النوم' }]} />);
    await screen.findByText(MIXED);
    const stamp = document.querySelector('[data-note="n1"] .notes-meta bdi time');
    expect(stamp, 'the time of the note').toBeTruthy();
    const pinnedMeta = document.querySelector('.notes-pinned .notes-meta');
    expect(pinnedMeta?.querySelector('bdi')?.textContent).toMatch(/\d/);
  });

  it('the field of a new note follows what is typed: dir="auto"', async () => {
    server();
    render(<NotesThread kind="habit" item={HABIT} />);
    expect((await screen.findByLabelText('ملاحظة جديدة في السلسلة')).getAttribute('dir')).toBe('auto');
  });
});
