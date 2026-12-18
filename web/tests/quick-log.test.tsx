// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openQuickLog } from '../src/shell/overlays';
import { Toast } from '../src/ui/Toast';
import { QuickLogHost } from '../src/shell/QuickLog';
import { clearOutbox, closeDb, listPending } from '../src/sync/outbox';
import { ENGLISH, FREE_1, habit, NOON_RIYADH, READ, routeFetch, SLEEP_1, STORY_LOGS, WAKE_1 } from './helpers/today-fixtures';

// A real tick starts a 5 s flush timer that would outlive the test.
vi.mock('../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

let fetchMock: ReturnType<typeof vi.fn>;
const setWidth = (width: number): void => {
  window.innerWidth = width;
  window.dispatchEvent(new Event('resize'));
};

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  vi.useFakeTimers({ toFake: ['Date'] });
  // 12:00 in Riyadh: «خلال اليوم» is the current group.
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

const NO_SUGAR = habit('no_sugar', 'بلا سكر', { polarity: 'abstain', anchor: 'free' });

async function openFrom(width: number, data: Parameters<typeof routeFetch>[1] = {}): Promise<HTMLElement> {
  setWidth(width);
  routeFetch(fetchMock, data);
  render(
    <>
      <button type="button" id="opener" onClick={openQuickLog}>
        فتح
      </button>
      <QuickLogHost />
    </>,
  );
  const opener = document.getElementById('opener') as HTMLElement;
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

const rowNames = (): string[] => screen.getAllByRole('button', { name: /^تسجيل / }).map((b) => b.textContent ?? '');

describe('quick log: what it lists', () => {
  it('lists only the habits still due today, build habits only, the current group first', async () => {
    await openFrom(1440, { habits: [WAKE_1, FREE_1, ENGLISH, READ, SLEEP_1, NO_SUGAR], logs: STORY_LOGS });
    await screen.findByRole('button', { name: /^تسجيل الإنجليزية/ });
    // wake_water and walk are done today; the abstain habit has no log button; «خلال اليوم» (12:00) first.
    expect(rowNames().map((n) => n.replace(/\s+/g, ' ').trim())).toEqual([
      expect.stringContaining('الإنجليزية'),
      expect.stringContaining('القراءة'),
      expect.stringContaining('إطفاء الشاشات'),
    ]);
    expect(screen.queryByText('المشي')).toBeNull();
    expect(screen.queryByText('بلا سكر')).toBeNull();
    const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(['خلال اليوم', 'قبل النوم']);
    expect(within(screen.getByRole('region', { name: 'تسجيل عادة' })).getAllByText('الآن')).toHaveLength(1);
  });

  it('puts «بعد الاستيقاظ» first at 08:00 with the morning not saved', async () => {
    vi.setSystemTime(new Date('2026-11-10T05:00:00Z'));
    await openFrom(1440, { habits: [WAKE_1, FREE_1, READ], logs: [] });
    await screen.findByRole('button', { name: /^تسجيل المشي/ });
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['بعد الاستيقاظ', 'خلال اليوم']);
  });

  it('says «لا عادات باقية اليوم.» when none is left', async () => {
    await openFrom(1440, { habits: [WAKE_1], logs: STORY_LOGS });
    expect(await screen.findByText('لا عادات باقية اليوم.')).toBeTruthy();
  });

  it('ends with «عادة جديدة» to /habits/new, and no «مهمة جديدة» (tasks come with W11)', async () => {
    await openFrom(1440, { habits: [WAKE_1], logs: STORY_LOGS });
    const add = await screen.findByRole('link', { name: 'عادة جديدة' });
    expect(add.getAttribute('href')).toBe('/habits/new');
    expect(screen.queryByText('مهمة جديدة')).toBeNull();
  });
});

describe('quick log: a tap logs once and can be taken back', () => {
  it('one tap queues one habit_logged event and shows «تراجع», which takes it back', async () => {
    await openFrom(1440, { habits: [READ], logs: [] });
    fireEvent.click(await screen.findByRole('button', { name: /^تسجيل القراءة/ }));
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    const [event] = await listPending();
    expect(event?.type).toBe('habit_logged');
    expect((event?.payload as { habit_code: string }).habit_code).toBe('read');
    const undo = await screen.findByRole('button', { name: 'تراجع' });
    fireEvent.click(undo);
    await waitFor(async () => expect(await listPending()).toHaveLength(0));
  });
});

describe('quick log: the sheet on a phone and the panel elsewhere', () => {
  it('on a phone it is a modal sheet; Escape closes it and the focus returns to the opener', async () => {
    const opener = await openFrom(390, { habits: [READ], logs: [] });
    const sheet = await screen.findByRole('dialog', { name: 'تسجيل عادة' });
    expect(sheet.classList.contains('quick-sheet')).toBe(true);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'تسجيل عادة' })).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('elsewhere it is a panel under the button, not a modal; Escape closes it and the focus returns', async () => {
    const opener = await openFrom(1440, { habits: [READ], logs: [] });
    const panel = await screen.findByRole('region', { name: 'تسجيل عادة' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(panel.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement ?? panel, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'تسجيل عادة' })).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('closes with its close button too', async () => {
    const opener = await openFrom(1440, { habits: [READ], logs: [] });
    await screen.findByRole('region', { name: 'تسجيل عادة' });
    fireEvent.click(screen.getByRole('button', { name: 'إغلاق' }));
    expect(screen.queryByRole('region', { name: 'تسجيل عادة' })).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe('quick log: the sheet holds the focus and closes on the backdrop (it replaces the «المزيد» sheet)', () => {
  it('Tab from the last control wraps to the first, Shift+Tab back', async () => {
    await openFrom(390, { habits: [READ], logs: [] });
    const sheet = await screen.findByRole('dialog', { name: 'تسجيل عادة' });
    await within(sheet).findByRole('button', { name: /^تسجيل القراءة/ });
    const first = within(sheet).getByRole('button', { name: 'إغلاق' });
    const last = within(sheet).getByRole('link', { name: 'عادة جديدة' });
    last.focus();
    const forward = new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true });
    last.dispatchEvent(forward);
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
    const back = new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    first.dispatchEvent(back);
    expect(back.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);
  });

  it('a press on the backdrop closes it and the focus goes back to the opener', async () => {
    const opener = await openFrom(390, { habits: [READ], logs: [] });
    await screen.findByRole('dialog', { name: 'تسجيل عادة' });
    fireEvent.click(document.querySelector('.layer-sheet [data-layer-backdrop]') as HTMLElement);
    expect(screen.queryByRole('dialog', { name: 'تسجيل عادة' })).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe('quick log: where the panel opens, and what a second open does', () => {
  const rect = (r: Partial<DOMRect>): (() => DOMRect) => () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, right: 0, bottom: 0, left: 0, toJSON: () => ({}), ...r }) as DOMRect;

  it('with the focus on the page body it opens under the first opener of the page («جديد»), not at an unset position', async () => {
    setWidth(1440);
    routeFetch(fetchMock, { habits: [READ], logs: [] });
    render(
      <>
        <aside class="sidebar" ref={(el) => {
          if (el) el.getBoundingClientRect = rect({ left: 1160, right: 1440, top: 0, bottom: 800 });
        }}>
          <button type="button" data-quick-log-opener="" ref={(el) => {
              if (el) el.getBoundingClientRect = rect({ left: 1170, right: 1430, top: 96, bottom: 140 });
            }}
          >
            جديد
          </button>
        </aside>
        <QuickLogHost />
      </>,
    );
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    openQuickLog();
    const panel = (await screen.findByRole('region', { name: 'تسجيل عادة' })) as HTMLElement;
    const rtl = getComputedStyle(document.documentElement).direction === 'rtl';
    // under the opener (its bottom edge at 140 plus 8), from its own start edge towards the page
    expect(panel.style.insetBlockStart).toBe('148px');
    expect(panel.style.insetInlineStart).toBe(`${rtl ? 1440 - 1430 : 1170}px`);
  });

  // V3-11: «جديد» of the top bar sits at the page's end edge (left in Arabic): a panel 352 px wide drawn from the
  // opener's start edge towards the page went 160 px out of the window at 1440. It stays 8 px inside it.
  it('an opener near the far edge of the window: the panel is moved back inside the window', async () => {
    setWidth(1440);
    routeFetch(fetchMock, { habits: [READ], logs: [] });
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('quick-pop') ? 352 : 0;
    });
    const rtl = getComputedStyle(document.documentElement).direction === 'rtl';
    render(
      <>
        <button type="button" data-quick-log-opener="" ref={(el) => {
            if (el) el.getBoundingClientRect = rect(rtl ? { left: 120, right: 205, top: 12, bottom: 44 } : { left: 1235, right: 1320, top: 12, bottom: 44 });
          }}
        >
          جديد
        </button>
        <QuickLogHost />
      </>,
    );
    (document.activeElement as HTMLElement | null)?.blur();
    openQuickLog();
    const panel = (await screen.findByRole('region', { name: 'تسجيل عادة' })) as HTMLElement;
    // 1440 - 352 - 8: its far edge 8 px from the window's edge
    expect(panel.style.insetInlineStart).toBe('1080px');
    width.mockRestore();
  });

  // The page keeps a gutter for its scrollbar (`scrollbar-gutter: stable`, 15 px on a desk): the fixed panel is
  // placed in the page's box, not in the whole window, and measured against the window it still went 7 px out.
  it('the page keeps a scrollbar gutter: the panel is placed in the page box, not the whole window', async () => {
    setWidth(1440);
    routeFetch(fetchMock, { habits: [READ], logs: [] });
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('quick-pop') ? 352 : 0;
    });
    const root = vi.spyOn(document.documentElement, 'getBoundingClientRect').mockImplementation(rect({ left: 0, right: 1425, width: 1425, bottom: 900 }));
    const rtl = getComputedStyle(document.documentElement).direction === 'rtl';
    render(
      <>
        <button type="button" data-quick-log-opener="" ref={(el) => {
            if (el) el.getBoundingClientRect = rect(rtl ? { left: 105, right: 190, top: 12, bottom: 44 } : { left: 1220, right: 1305, top: 12, bottom: 44 });
          }}
        >
          جديد
        </button>
        <QuickLogHost />
      </>,
    );
    (document.activeElement as HTMLElement | null)?.blur();
    openQuickLog();
    const panel = (await screen.findByRole('region', { name: 'تسجيل عادة' })) as HTMLElement;
    // 1425 - 352 - 8
    expect(panel.style.insetInlineStart).toBe('1065px');
    root.mockRestore();
    width.mockRestore();
  });

  it('a second open while it is open (a second tap) keeps the first opener: Escape returns the focus there', async () => {
    const opener = await openFrom(1440, { habits: [READ], logs: [] });
    const panel = await screen.findByRole('region', { name: 'تسجيل عادة' });
    expect(panel.contains(document.activeElement)).toBe(true);
    openQuickLog();
    fireEvent.keyDown(document.activeElement ?? panel, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'تسجيل عادة' })).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe('quick log: the opener is replaced while it is open (the shell changes layout under it)', () => {
  // The shell draws the side panel at 640px and up and the bottom bar under it, one at a time: a window
  // that crosses the line, a tablet turned, or a measuring tool that squeezes the viewport for a moment
  // removes the button that opened the quick log and draws a new one. The focus must land on that one.
  function Shell({ generation }: { generation: number }) {
    return (
      <>
        <button key={generation} type="button" id={`opener-${generation}`} data-quick-log-opener onClick={openQuickLog}>
          فتح
        </button>
        <QuickLogHost />
      </>
    );
  }
  const mount = (width: number) => {
    setWidth(width);
    routeFetch(fetchMock, { habits: [READ], logs: [] });
    const view = render(<Shell generation={1} />);
    const first = document.getElementById('opener-1') as HTMLElement;
    first.focus();
    fireEvent.click(first);
    return { view, first };
  };

  it('Escape hands the focus to the button that took the place of the old opener, not to the page body', async () => {
    const { view, first } = mount(1440);
    await screen.findByRole('region', { name: 'تسجيل عادة' });
    view.rerender(<Shell generation={2} />);
    expect(first.isConnected).toBe(false);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'تسجيل عادة' })).toBeNull();
    expect(document.activeElement).toBe(document.getElementById('opener-2'));
  });

  it('a panel that turns into the sheet and back (the window crosses 640px twice) still returns the focus', async () => {
    const { view } = mount(1440);
    await screen.findByRole('region', { name: 'تسجيل عادة' });
    setWidth(320);
    await screen.findByRole('dialog', { name: 'تسجيل عادة' });
    view.rerender(<Shell generation={2} />);
    setWidth(1440);
    await screen.findByRole('region', { name: 'تسجيل عادة' });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'تسجيل عادة' })).toBeNull();
    expect(document.activeElement).toBe(document.getElementById('opener-2'));
  });
});

describe('quick log: the row that was tapped stays for its ring', () => {
  it('is still there, dimmed and out of reach, half a second after the tap, then leaves', async () => {
    await openFrom(1440, { habits: [READ, ENGLISH], logs: [] });
    const tap = await screen.findByRole('button', { name: /^تسجيل القراءة/ });
    fireEvent.click(tap);
    await waitFor(async () => expect(await listPending()).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 500));
    const kept = screen.getByRole('button', { name: /^تسجيل القراءة/ });
    expect(kept.classList.contains('quick-cele')).toBe(true);
    expect(kept.getAttribute('aria-disabled')).toBe('true');
    // a second press on the kept row logs nothing more
    fireEvent.click(kept);
    expect(await listPending()).toHaveLength(1);
    await waitFor(() => expect(screen.queryByRole('button', { name: /^تسجيل القراءة/ })).toBeNull(), { timeout: 3000 });
    expect(screen.getByRole('button', { name: /^تسجيل الإنجليزية/ })).toBeTruthy();
  });
});

describe('quick log: where the focus is, on open and after a row leaves', () => {
  it('opened with the keyboard (N) the focus goes to the first habit, not to the close button', async () => {
    await openFrom(1440, { habits: [READ, ENGLISH], logs: [] });
    const first = await screen.findByRole('button', { name: /^تسجيل القراءة/ });
    await waitFor(() => expect(document.activeElement).toBe(first));
  });

  it('with no habit left the focus goes to «عادة جديدة»', async () => {
    await openFrom(1440, { habits: [WAKE_1], logs: STORY_LOGS });
    await screen.findByText('لا عادات باقية اليوم.');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('link', { name: 'عادة جديدة' })));
  });

  it('a row removed under the focus hands it to the next row, and the last one to «عادة جديدة» (never to the body)', async () => {
    await openFrom(1440, { habits: [READ, ENGLISH], logs: [] });
    const read = await screen.findByRole('button', { name: /^تسجيل القراءة/ });
    read.focus();
    fireEvent.click(read);
    await waitFor(() => expect(screen.queryByRole('button', { name: /^تسجيل القراءة/ })).toBeNull(), { timeout: 3000 });
    const english = screen.getByRole('button', { name: /^تسجيل الإنجليزية/ });
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(english);
    fireEvent.click(english);
    await waitFor(() => expect(screen.queryByRole('button', { name: /^تسجيل الإنجليزية/ })).toBeNull(), { timeout: 3000 });
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'عادة جديدة' }));
  });

  it('a row removed while the focus is elsewhere does not pull it away', async () => {
    await openFrom(1440, { habits: [READ, ENGLISH], logs: [] });
    const read = await screen.findByRole('button', { name: /^تسجيل القراءة/ });
    fireEvent.click(read);
    const add = screen.getByRole('link', { name: 'عادة جديدة' });
    add.focus();
    await waitFor(() => expect(screen.queryByRole('button', { name: /^تسجيل القراءة/ })).toBeNull(), { timeout: 3000 });
    expect(document.activeElement).toBe(add);
  });
});

describe('quick log: Escape belongs to the layer on top', () => {
  it('a panel under a modal (the page is inert) does not close on the Escape that closes the modal', async () => {
    await openFrom(1440, { habits: [READ], logs: [] });
    const panel = await screen.findByRole('region', { name: 'تسجيل عادة' });
    panel.setAttribute('inert', '');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'تسجيل عادة' })).not.toBeNull();
    panel.removeAttribute('inert');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'تسجيل عادة' })).toBeNull();
  });
});

describe('quick log: the tick circle is at the inline start, as on the home rows', () => {
  it('draws the mark before the title in the DOM, and the row lays them out in reading order', async () => {
    await openFrom(390, { habits: [READ], logs: [] });
    const row = (await screen.findByRole('button', { name: /^تسجيل القراءة/ })) as HTMLElement;
    expect(row.firstElementChild?.classList.contains('quick-mark')).toBe(true);
  });
});

describe('quick log: the sheet has a status host for the notices (review note of V3-03)', () => {
  it('a notice of the page stays reachable while the sheet is open, and the sheet\'s own has a name of its own', async () => {
    setWidth(390);
    routeFetch(fetchMock, { habits: [READ], logs: [] });
    const onUndo = vi.fn();
    render(
      <>
        <button type="button" id="opener" onClick={openQuickLog}>
          فتح
        </button>
        <main>
          <Toast message="أُنجزت المهمة" action={{ label: 'تراجع عن المهمة', onAction: onUndo }} />
        </main>
        <QuickLogHost />
      </>,
    );
    fireEvent.click(document.getElementById('opener') as HTMLElement);
    const sheet = await screen.findByRole('dialog', { name: 'تسجيل عادة' });
    expect(sheet.querySelector(':scope > .layer-notice')).not.toBeNull();
    // the page's notice moved into the sheet: it is not inert and a click reaches it
    const pageUndo = screen.getByRole('button', { name: 'تراجع عن المهمة' });
    expect(sheet.contains(pageUndo)).toBe(true);
    expect(pageUndo.closest('[inert]')).toBeNull();
    fireEvent.click(pageUndo);
    expect(onUndo).toHaveBeenCalledTimes(1);
    // the sheet's own notice: its dismiss does not share «إغلاق» with the sheet's close
    fireEvent.click(await screen.findByRole('button', { name: /^تسجيل القراءة/ }));
    await screen.findByRole('button', { name: 'تراجع' });
    expect(within(sheet).getAllByRole('button', { name: 'إغلاق' })).toHaveLength(1);
    expect(within(sheet).getByRole('button', { name: 'إخفاء الرسالة' })).toBeTruthy();
  });
});
