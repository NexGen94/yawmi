// @vitest-environment happy-dom
// V2-P9: with the weekly review switched off in the settings, its card («طقس الأسبوع») leaves the week tab;
// the week's figures stay, and a line says where to switch it on again.
import 'fake-indexeddb/auto';

import { cleanup, render, screen } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '../../src/app';
import { resetCalendar } from '../../src/lib/calendar';
import { setDigits } from '../../src/lib/format';
import { closeDb } from '../../src/sync/outbox';
import { setCurrentUser } from '../../src/sync/scope';
import { consent, json, settings, stubServer } from '../helpers/ai-fixtures';
import { goals } from '../helpers/goals-fixtures';
import { habit } from '../helpers/today-fixtures';

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  setCurrentUser(null);
  resetCalendar();
  history.replaceState(null, '', '/review?tab=week');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-14T09:00:00Z'));
  setDigits('latn');
});

afterEach(() => {
  cleanup();
  closeDb();
  resetCalendar();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function serve(enabled: boolean) {
  stubServer({
    'GET /v1/settings': () => json(settings({ weekly_review_enabled: enabled })),
    'GET /v1/habits': () => json([habit('walk', 'المشي')]),
    'GET /v1/habit-logs': () => json({ logs: [] }),
    'GET /v1/journal': () => json({ entries: [] }),
    'GET /v1/mood': () => json({ logs: [] }),
    'GET /v1/reviews': () => json({ items: [] }),
    'GET /v1/goals': () => json(goals()),
    'GET /v1/ai/consent': () => json(consent({ granted: true })),
  });
}

describe('the weekly review switch on the week tab', () => {
  it('control: on, the ritual card is there', async () => {
    serve(true);
    render(<App />);
    expect(await screen.findByRole('region', { name: 'طقس الأسبوع' })).toBeTruthy();
  });

  it('off, the ritual card is gone, the figures stay, and a link leads to the setting', async () => {
    serve(false);
    render(<App />);
    await screen.findByRole('region', { name: 'هذا الأسبوع' });
    const link = await screen.findByRole('link', { name: 'تشغيلها من الإعدادات' });
    expect(link.getAttribute('href')).toBe('/settings?section=weekly-review');
    expect(screen.queryByRole('region', { name: 'طقس الأسبوع' })).toBeNull();
  });
});
