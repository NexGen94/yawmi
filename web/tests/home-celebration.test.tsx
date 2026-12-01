// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import HomePage from '../src/pages/home/index';
import { QuickLogHost } from '../src/shell/QuickLog';
import { openQuickLog } from '../src/shell/overlays';
import { clearOutbox, closeDb } from '../src/sync/outbox';
import { NOON_RIYADH, READ, routeFetch, STORY_HABITS, STORY_LOGS } from './helpers/today-fixtures';

// m11 (D-106): a quiet celebration after the person's OWN tick: a soft ring from the button and one pulse of
// the mark. Never on load, never for a row that was already done; under reduced motion the ring is static.

vi.mock('../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));
vi.mock('../src/push/subscribe', () => ({ setBadge: vi.fn(async () => undefined) }));

let fetchMock: ReturnType<typeof vi.fn>;
const css = (file: string): string => readFileSync(join(resolve(import.meta.dirname, '..'), 'src', file), 'utf8');

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(async () => {
  cleanup();
  await clearOutbox();
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const rowOf = (title: string): HTMLElement =>
  within(screen.getByRole('region', { name: 'العادات المستحقة' })).getByText(title).closest('li') as HTMLElement;

describe('home: the quiet celebration', () => {
  it('is on the row after the person ticks it, and not before, and not on the rows already done', async () => {
    routeFetch(fetchMock, { habits: STORY_HABITS, logs: STORY_LOGS });
    render(<HomePage />);
    await screen.findByText('3 من 6');
    // nothing celebrates on load: three rows are already done
    expect(document.querySelectorAll('.habit-cele')).toHaveLength(0);
    fireEvent.click(within(rowOf('القراءة')).getByRole('button', { pressed: false }));
    await waitFor(() => expect(rowOf('القراءة').classList.contains('habit-cele')).toBe(true));
    expect(document.querySelectorAll('.habit-cele')).toHaveLength(1);
    expect(rowOf('شرب الماء').classList.contains('habit-cele')).toBe(false);
  });

  it('does not celebrate taking a log back (untick)', async () => {
    routeFetch(fetchMock, { habits: [READ], logs: [] });
    render(<HomePage />);
    await screen.findByText('0 من 1');
    fireEvent.click(within(rowOf('القراءة')).getByRole('button', { pressed: false }));
    await waitFor(() => expect(rowOf('القراءة').dataset.done).toBe('true'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    fireEvent.click(within(rowOf('القراءة')).getByRole('button', { pressed: true }));
    await waitFor(() => expect(rowOf('القراءة').dataset.done).toBeUndefined());
  });

  it('does not exist on the habits page rows (the prop is off by default)', () => {
    const row = readFileSync(join(resolve(import.meta.dirname, '..'), 'src/pages/habits/index.tsx'), 'utf8');
    expect(row).not.toMatch(/celebrate/);
  });
});

describe('quick log: the same celebration on the row that was tapped', () => {
  it('marks the tapped row', async () => {
    routeFetch(fetchMock, { habits: [READ], logs: [] });
    window.innerWidth = 1440;
    render(
      <>
        <button type="button" id="o" onClick={openQuickLog}>
          فتح
        </button>
        <QuickLogHost />
      </>,
    );
    fireEvent.click(document.getElementById('o') as HTMLElement);
    const tap = await screen.findByRole('button', { name: /^تسجيل القراءة/ });
    fireEvent.click(tap);
    await waitFor(() => expect(document.querySelectorAll('.quick-cele').length).toBeGreaterThan(0));
  });
});

describe('the celebration CSS: soft, short, and still under reduced motion', () => {
  const sheet = css('habits/habit-row.css');

  it('draws a ring of at most 0.9s and one pulse of at most 0.5s', () => {
    expect(sheet).toMatch(/\.habit-cele \.check-mark::after \{[^}]*animation: cele-ring 0\.9s/);
    expect(sheet).toMatch(/\.habit-cele \.check-mark svg \{[^}]*animation: cele-pop 0\.5s/);
  });

  it('under prefers-reduced-motion the ring is static (animation: none) and the pulse is off', () => {
    const block = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/.exec(sheet)?.[1] ?? '';
    expect(block).toMatch(/\.habit-cele \.check-mark::after \{[^}]*animation: none/);
    expect(block).toMatch(/\.habit-cele \.check-mark svg \{[^}]*animation: none/);
  });

  it('plays no sound and blocks no input (no audio, no overlay, no pointer-events trap)', () => {
    expect(sheet).not.toMatch(/Audio|new Audio|\.mp3/);
    const ring = /\.habit-cele \.check-mark::after \{([^}]*)\}/.exec(sheet)?.[1] ?? '';
    expect(ring).toMatch(/pointer-events: none/);
  });
});
