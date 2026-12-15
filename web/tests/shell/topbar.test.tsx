// @vitest-environment happy-dom
// V3-02 (D-171, D-172): the top bar of a wide screen (breadcrumbs, a visible search, «جديد», «سؤال», the save
// state) and the phone capsule's search sheet. No key opens any of them.
import 'fake-indexeddb/auto';

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fmt } from '../../src/lib/format';
import { Breadcrumbs } from '../../src/shell/Breadcrumbs';
import { SaveStatus, ConnectionStatus } from '../../src/shell/ConnectionStatus';
import { matches, normalize, split } from '../../src/shell/search-text';
import { searchGroups } from '../../src/shell/SearchResults';
import { TopBar } from '../../src/shell/TopBar';

const mocks = vi.hoisted(() => ({ waiting: 0 }));
vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  pending: () => Promise.resolve(mocks.waiting),
}));

import { openQuickLog, onQuickLogOpen } from '../../src/shell/overlays';
import { onAskOpen } from '../../src/ask/controller';
import { closeDb } from '../../src/sync/outbox';

const setWidth = (width: number): void => {
  window.innerWidth = width;
  window.dispatchEvent(new Event('resize'));
};

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  mocks.waiting = 0;
  history.replaceState(null, '', '/habits');
  setWidth(1440);
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
});

afterEach(() => {
  cleanup();
  closeDb();
  vi.unstubAllGlobals();
});

describe('the reading of a title and a query', () => {
  it('ignores marks, tatweel and the forms of alef, ya and ta marbuta, and reads Arabic-Indic digits', () => {
    expect(normalize('اقْرَأ')).toBe(normalize('اقرا'));
    expect(matches('مراجعة الأسبوع', 'الاسبوع')).toBe(true);
    expect(matches('هدف ٣', '3')).toBe(true);
    expect(matches('مكتبة', 'مكتبه')).toBe(true);
    expect(matches('Read', 'rEAD')).toBe(true);
  });

  it('matches nothing for an empty query, and cuts a title around its match', () => {
    expect(matches('القراءة', '')).toBe(false);
    expect(matches('القراءة', '   ')).toBe(false);
    expect(split('القراءة', 'قراء')).toEqual(['ال', 'قراء', 'ة']);
    expect(split('القراءة', 'مشي')).toBeNull();
  });
});

describe('what the search finds', () => {
  it('groups the tasks, habits and goals that hold the query, and drops archived tasks', () => {
    const groups = searchGroups('قراءة', {
      tasks: [
        { id: 't1', title: 'قراءة الفصل', done: false, archived: false },
        { id: 't2', title: 'قراءة قديمة', done: true, archived: true },
      ],
      habits: [{ code: 'H-1', title: 'القراءة اليومية' }],
      goals: [{ ref: 'G 2', title: 'ختم القراءة' }],
    });
    expect(groups.map((g) => g.id)).toEqual(['tasks', 'habits', 'goals']);
    expect(groups[0]?.hits.map((h) => h.href)).toEqual(['/tasks?task=t1']);
    expect(groups[1]?.hits.map((h) => h.href)).toEqual(['/habits/H-1']);
    expect(groups[2]?.hits.map((h) => h.href)).toEqual(['/goals/G%202']);
  });

  it('finds an upcoming appointment by its title, with its day, and leads to that day in the agenda', () => {
    const groups = searchGroups('طبيب', {
      tasks: [],
      habits: [],
      goals: [],
      appointments: [
        { id: 'a1', title: 'موعد الطبيب', day: '2026-12-20' },
        { id: 'a2', title: 'اجتماع', day: '2026-12-21' },
      ],
    });
    expect(groups.map((g) => g.id)).toEqual(['appointments']);
    expect(groups[0]?.title).toBe('المواعيد');
    expect(groups[0]?.hits.map((h) => [h.title, h.href, h.meta])).toEqual([['موعد الطبيب', '/calendar?view=agenda&day=2026-12-20', `موعد · ${fmt.dayShort('2026-12-20')}`]]);
  });

  it('finds the pages by name', () => {
    const groups = searchGroups('العادات', { tasks: [], habits: [], goals: [] });
    expect(groups.map((g) => g.id)).toEqual(['pages']);
    expect(groups[0]?.hits.map((h) => h.href)).toContain('/habits');
  });
});

describe('the breadcrumbs', () => {
  it('say يومي › the section › the page, with the page itself current and not a link', () => {
    render(<Breadcrumbs path="/habits" />);
    const nav = screen.getByRole('navigation', { name: 'المسار' });
    const items = within(nav).getAllByRole('listitem');
    expect(items.length).toBeGreaterThanOrEqual(2);
    const current = nav.querySelector('[aria-current="page"]') as HTMLElement;
    expect(current.textContent).toBe('العادات');
    expect(current.tagName).not.toBe('A');
    expect(within(nav).getAllByRole('link').length).toBe(items.length - 1);
  });

  it('name each link with its place, so the side panel link of the same word is not the same name; the visible word stays in the name', () => {
    render(<Breadcrumbs path="/habits" />);
    const nav = screen.getByRole('navigation', { name: 'المسار' });
    for (const link of within(nav).getAllByRole('link')) {
      const visible = (link.textContent ?? '').trim();
      expect(link.getAttribute('aria-label'), visible).toBe(`${visible} (في المسار)`);
      expect(link.getAttribute('aria-label')?.startsWith(visible)).toBe(true);
    }
  });

  it('draw an empty frame for a path that is no page', () => {
    const { container } = render(<Breadcrumbs path="/no/such/page" />);
    expect(container.querySelector('nav')).toBeNull();
    expect(container.querySelector('.crumbs')).not.toBeNull();
  });
});

describe('the top bar of a wide screen', () => {
  it('holds the breadcrumbs, a visible search, the save state, «جديد» and «سؤال», and no theme control', () => {
    render(<TopBar narrow={false} ask path="/habits" />);
    const header = screen.getByRole('banner');
    expect(within(header).getByRole('navigation', { name: 'المسار' })).toBeTruthy();
    // a search box allows no aria-expanded (axe: aria-allowed-attr)
    expect(within(header).getByRole('searchbox').hasAttribute('aria-expanded')).toBe(false);
    // closed: no aria-controls to an id that is not in the page
    expect(within(header).getByRole('searchbox').hasAttribute('aria-controls')).toBe(false);
    expect(header.querySelector('.tb-sync')?.textContent).toContain('محفوظ');
    expect(within(header).getByRole('button', { name: 'جديد' })).toBeTruthy();
    expect(within(header).getByRole('button', { name: 'سؤال' })).toBeTruthy();
    expect(header.querySelector('.theme-toggle, .theme-option')).toBeNull();
  });

  it('«سؤال» opens the assistant', () => {
    let asked = 0;
    const stop = onAskOpen(() => {
      asked += 1;
    });
    render(<TopBar narrow={false} ask path="/habits" />);
    fireEvent.click(screen.getByRole('button', { name: 'سؤال' }));
    expect(asked).toBe(1);
    stop();
  });

  it('«جديد» lists a task, an appointment and logging a habit; Escape closes it and gives the focus back', async () => {
    render(<TopBar narrow={false} ask path="/habits" />);
    const button = screen.getByRole('button', { name: 'جديد' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const menu = screen.getByRole('menu');
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['مهمة', 'موعد', 'تسجيل عادة']);
    expect(items[0]?.getAttribute('href')).toBe('/tasks?new=1');
    expect(items[1]?.getAttribute('href')).toBe('/calendar?new=event');
    await waitFor(() => expect(document.activeElement).toBe(items[0]));
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('«تسجيل عادة» in the menu opens the quick log from the «جديد» button', () => {
    let opened = 0;
    const stop = onQuickLogOpen(() => {
      opened += 1;
    });
    render(<TopBar narrow={false} ask path="/habits" />);
    fireEvent.click(screen.getByRole('button', { name: 'جديد' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'تسجيل عادة' }));
    expect(opened).toBe(1);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'جديد' }));
    stop();
    expect(typeof openQuickLog).toBe('function');
  });

  it('a search finds the pages by name from the lazily loaded results, Escape closes the list and keeps the focus in the field', async () => {
    render(<TopBar narrow={false} ask path="/habits" />);
    const field = screen.getByRole('searchbox') as HTMLInputElement;
    field.focus();
    fireEvent.input(field, { target: { value: 'المراجعة' } });
    const list = await screen.findByRole('region', { name: 'نتائج البحث' });
    const link = await within(list).findByRole('link', { name: /المراجعة/ });
    expect(link.getAttribute('href')).toBe('/review');
    // aria-controls names a list that is in the page (axe: aria-valid-attr-value)
    const controlled = field.getAttribute('aria-controls');
    expect(controlled).not.toBeNull();
    expect(document.getElementById(controlled as string)).toBe(list);
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'نتائج البحث' })).toBeNull();
    expect(document.activeElement).toBe(field);
  });

  it('says so when nothing is found', async () => {
    render(<TopBar narrow={false} ask path="/habits" />);
    fireEvent.input(screen.getByRole('searchbox'), { target: { value: 'zzzzqqq' } });
    const list = await screen.findByRole('region', { name: 'نتائج البحث' });
    await waitFor(() => expect(list.textContent).toContain('لا نتائج'));
  });
});

describe('the phone capsule search', () => {
  it('opens a sheet from its button; Escape closes it and returns the focus to the button', async () => {
    setWidth(390);
    render(<TopBar narrow ask path="/habits" />);
    const button = screen.getByRole('button', { name: 'فتح البحث' });
    button.focus();
    fireEvent.click(button);
    const sheet = await screen.findByRole('dialog', { name: 'بحث' });
    expect(within(sheet).getByRole('searchbox')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(button);
  });
});

describe('what is saved, and what waits', () => {
  it('says «محفوظ» with nothing waiting, and how many wait to be sent otherwise', async () => {
    mocks.waiting = 3;
    render(<SaveStatus />);
    await waitFor(() => expect(screen.getByText(/بانتظار الإرسال/).textContent).toMatch(/3|٣/));
  });

  it('says «بلا اتصال» offline, with the count that waits', async () => {
    mocks.waiting = 2;
    render(<SaveStatus />);
    await act(async () => {
      fireEvent(window, new Event('offline'));
    });
    await waitFor(() => {
      const text = document.querySelector('.tb-sync')?.textContent ?? '';
      expect(text).toContain('بلا اتصال');
      expect(text).toContain('بانتظار الإرسال');
    });
    expect(document.querySelector('.tb-sync')?.getAttribute('data-state')).toBe('offline');
  });

  it('offline on a desktop or a rail the top bar also says what it means, in a sentence under it (the sidebar one is hidden on the rail)', async () => {
    render(<TopBar narrow={false} ask path="/habits" />);
    expect(document.querySelector('.offline-strip')).toBeNull();
    await act(async () => {
      fireEvent(window, new Event('offline'));
    });
    await waitFor(() => expect(document.querySelector('.offline-strip')?.textContent).toBe('تُحفظ التسجيلات على الجهاز وتُرسل عند عودة الاتصال.'));
    await act(async () => {
      fireEvent(window, new Event('online'));
    });
    await waitFor(() => expect(document.querySelector('.offline-strip')).toBeNull());
  });

  it('the phone capsule shows a compact number when something waits, and nothing when nothing does; the sentence stays in the live region', async () => {
    mocks.waiting = 0;
    const { container } = render(<TopBar narrow ask path="/habits" />);
    await waitFor(() => expect(container.querySelector('.phone-capsule .connection')).not.toBeNull());
    expect(container.querySelector('.connection-badge')).toBeNull();
    cleanup();
    mocks.waiting = 12;
    const second = render(<TopBar narrow ask path="/habits" />);
    await waitFor(() => expect(second.container.querySelector('.phone-capsule .connection-badge')?.textContent).toMatch(/^(12|١٢)$/));
    expect(second.container.querySelector('.connection-badge')?.getAttribute('aria-hidden')).toBe('true');
    expect(second.container.querySelector('.phone-capsule .connection')?.textContent).toMatch(/بانتظار الإرسال/);
  });

  it('the connection state of the foot and the capsule carries the count too', async () => {
    mocks.waiting = 4;
    render(<ConnectionStatus />);
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/بانتظار الإرسال/));
  });
});
