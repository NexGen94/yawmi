// @vitest-environment happy-dom
// R-handover M-6: what the server refused was told only on /day. The shell's notice tells it on
// every page, says the words are still on this device, and sends them again on request.
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { h } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SyncAlert } from '../src/shell/SyncAlert';
import { closeDb, enqueue, flush, pending, quarantined } from '../src/sync/outbox';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  closeDb();
  vi.unstubAllGlobals();
});

const refuseFirst = () =>
  json({ detail: 'x', errors: [{ loc: ['body', 'events', 0, 'payload'], msg: 'bad', type: 'value_error' }] }, 422);

describe('SyncAlert', () => {
  it('says nothing while nothing is held', async () => {
    render(h(SyncAlert, { onDayPage: false }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText(/رفضها الخادم/)).toBeNull();
  });

  it('appears when a flush sets an event apart, on any page, and «إعادة الإرسال» sends it again', async () => {
    render(h(SyncAlert, { onDayPage: false }));
    await enqueue('habit_logged', { habit_code: 'h1', status: 'done' });
    fetchMock.mockResolvedValueOnce(refuseFirst());
    await flush();
    expect(await quarantined()).toBe(1);

    expect(await screen.findByText(/تسجيلات رفضها الخادم: 1\. هي محفوظة على هذا الجهاز ولم تُحذف\./)).toBeTruthy();

    fetchMock.mockResolvedValueOnce(json({ accepted: 1, duplicates: 0 }));
    fireEvent.click(screen.getByRole('button', { name: 'إعادة الإرسال' }));
    await waitFor(() => expect(screen.queryByText(/رفضها الخادم/)).toBeNull());
    expect(await quarantined()).toBe(0);
    expect(await pending()).toBe(0);
  });

  it('on /day leaves out what the day forms saved: their own line tells it, so a refusal shows once', async () => {
    render(h(SyncAlert, { onDayPage: true }));
    await enqueue('journal_saved', { day: '2026-11-22', part: 'evening' });
    fetchMock.mockResolvedValueOnce(refuseFirst());
    await flush();
    expect(await quarantined()).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.queryByText(/رفضها الخادم/)).toBeNull();

    // a habit refused is not told on /day: the shell still says so
    await enqueue('habit_logged', { habit_code: 'h1', status: 'done' });
    fetchMock.mockResolvedValueOnce(refuseFirst());
    await flush();
    expect(await screen.findByText(/تسجيلات رفضها الخادم: 1\./)).toBeTruthy();
  });

  it('tells a refused batch (neither 200 nor 422), and clears once a flush gets through', async () => {
    render(h(SyncAlert, { onDayPage: false }));
    await enqueue('habit_logged', { habit_code: 'h1', status: 'done' });
    fetchMock.mockResolvedValueOnce(json({ detail: 'x' }, 500));
    await flush().catch(() => undefined);
    expect(await screen.findByText(/تعذّر إرسال التسجيلات/)).toBeTruthy();
    expect(await pending()).toBe(1);

    fetchMock.mockResolvedValueOnce(json({ accepted: 1, duplicates: 0 }));
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    await waitFor(() => expect(screen.queryByText(/تعذّر إرسال التسجيلات/)).toBeNull());
    expect(await pending()).toBe(0);
  });
});
