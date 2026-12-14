// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { onAskOpen } from '../src/ask/controller';
import { installShortcuts } from '../src/lib/keys';
import { resetSingleKeysMemory, setSingleKeys, SHORTCUT_GROUPS, SHORTCUTS, singleKeysOn } from '../src/lib/shortcuts';
import { ShortcutsSection } from '../src/pages/settings/ShortcutsSection';
import { openQuickLog, onQuickLogOpen, onShortcutsOpen, openShortcuts } from '../src/shell/overlays';
import { ShortcutsDialog } from '../src/shell/ShortcutsDialog';

const src = resolve(import.meta.dirname, '..', 'src');
const read = (path: string): string => readFileSync(join(src, path), 'utf8');

const go = (path: string): void => history.replaceState(null, '', path);
const setWidth = (width: number): void => {
  window.innerWidth = width;
  window.dispatchEvent(new Event('resize'));
};
/** `?` is Shift+Slash; on the Arabic layout the same key with Shift types «؟». Matched by code. */
const questionMark = (key: '?' | '؟' = '?', target: Element = document.body): void => {
  fireEvent.keyDown(target, { key, code: 'Slash', shiftKey: true });
};
const press = (code: string, key = '', target: Element = document.body): void => {
  fireEvent.keyDown(target, { key, code });
};

let dispose: () => void;
let asks = 0;
let logs = 0;
let stopAsk: () => void;
let stopLog: () => void;
let opens = 0;
let stopOpens: () => void;

beforeEach(() => {
  go('/');
  localStorage.clear();
  resetSingleKeysMemory();
  setWidth(1440);
  dispose = installShortcuts();
  asks = 0;
  logs = 0;
  opens = 0;
  stopOpens = onShortcutsOpen(() => {
    opens += 1;
  });
  stopAsk = onAskOpen(() => {
    asks += 1;
  });
  stopLog = onQuickLogOpen(() => {
    logs += 1;
  });
});

afterEach(() => {
  dispose();
  stopAsk();
  stopLog();
  stopOpens();
  cleanup();
  vi.restoreAllMocks();
  resetSingleKeysMemory();
});

const dialog = (): HTMLElement | null => screen.queryByRole('dialog', { name: 'الاختصارات' });
const shown = (): Promise<HTMLElement> => screen.findByRole('dialog', { name: 'الاختصارات' });

function Host() {
  return (
    <>
      <button type="button" id="opener">
        فتح
      </button>
      <ShortcutsDialog />
    </>
  );
}

describe('the shortcuts dialog: opening', () => {
  it('opens on ? (Shift+Slash) and on ؟ (the same key on the Arabic layout)', async () => {
    render(<Host />);
    questionMark('?');
    fireEvent.click(within(await shown()).getByRole('button', { name: 'إغلاق' }));
    expect(dialog()).toBeNull();
    questionMark('؟');
    await shown();
  });

  it('opens from the foot entry through openShortcuts()', async () => {
    render(<Host />);
    act(() => openShortcuts());
    // `shown()` waits for the dialog and throws when it never comes; the checks here say what is expected.
    const box = await shown();
    expect(box.isConnected).toBe(true);
    expect(opens).toBe(1);
  });

  it('does not open when ? is typed in a field', () => {
    render(
      <>
        <Host />
        <input aria-label="حقل" />
      </>,
    );
    questionMark('?', screen.getByLabelText('حقل'));
    expect(dialog()).toBeNull();
    expect(opens).toBe(0);
  });

  it('does not open on a signed-out page, nor under a modal layer', () => {
    go('/login');
    render(<Host />);
    questionMark();
    expect(dialog()).toBeNull();
    expect(opens).toBe(0);
    go('/');
    render(
      <div class="layer">
        <dialog open class="dialog" aria-label="آخر" />
      </div>,
    );
    questionMark();
    expect(dialog()).toBeNull();
    expect(opens).toBe(0);
  });

  it('Escape closes it and the focus returns to what opened it', async () => {
    render(<Host />);
    const opener = document.getElementById('opener') as HTMLElement;
    opener.focus();
    questionMark();
    await shown();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe('the shortcuts dialog: what it lists', () => {
  it('lists exactly the shortcuts of lib/shortcuts.ts, grouped «التنقل» and «الفعل»', async () => {
    render(<Host />);
    questionMark();
    const box = await shown();
    expect(within(box).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(
      SHORTCUT_GROUPS.map((g) => g.title),
    );
    expect(SHORTCUT_GROUPS.map((g) => g.title)).toEqual(['التنقل', 'الفعل']);
    const rows = [...box.querySelectorAll('li')].map((li) => li.querySelector('.sc-does')?.textContent);
    expect(rows).toEqual(SHORTCUTS.map((s) => s.does));
  });

  it('wraps each key in <bdi><kbd>, joins a sequence with «ثم», a chord by Latin order', async () => {
    render(<Host />);
    questionMark();
    const box = await shown();
    const keys = [...box.querySelectorAll('.sc-keys')];
    expect(keys).toHaveLength(SHORTCUTS.length);
    for (const el of keys) {
      for (const kbd of el.querySelectorAll('kbd')) expect(kbd.parentElement?.tagName).toBe('BDI');
    }
    const go = keys[SHORTCUTS.findIndex((s) => s.id === 'go-home')] as HTMLElement;
    expect(go.textContent).toBe('G ثم H');
    expect(go.getAttribute('dir')).toBeNull();
    const chord = keys[SHORTCUTS.findIndex((s) => s.id === 'ask-chord')] as HTMLElement;
    expect(chord.textContent).toBe('Ctrl+K');
    expect(chord.getAttribute('dir')).toBe('ltr');
  });

  it('is the same list the keyboard installs: keys.ts, the dialog and the settings read lib/shortcuts.ts', () => {
    expect(read('lib/keys.ts')).toMatch(/from '\.\/shortcuts'/);
    expect(read('shell/ShortcutsView.tsx')).toMatch(/from '\.\.\/lib\/shortcuts'/);
    expect(read('pages/settings/ShortcutsSection.tsx')).toMatch(/from '\.\.\/\.\.\/lib\/shortcuts'/);
    expect(read('shell/nav.ts')).toMatch(/from '\.\.\/lib\/shortcuts'/);
    // no second table of keys anywhere
    for (const file of ['shell/ShortcutsView.tsx', 'shell/ShortcutsDialog.tsx', 'pages/settings/ShortcutsSection.tsx', 'lib/keys.ts']) {
      expect(read(file)).not.toMatch(/does:\s*'/);
    }
  });

  it('the settings section renders the same rows', () => {
    render(<ShortcutsSection />);
    const rows = [...document.querySelectorAll('.shortcut dd')].map((dd) => dd.textContent);
    expect(rows).toEqual(SHORTCUTS.map((s) => s.does));
  });

  it('lists only what keys.ts installs: no Alt+Z, no command palette, nothing for routes that do not exist', () => {
    const all = SHORTCUTS.map((s) => s.keys.join(' '));
    expect(all).toEqual(['G H', 'G D', 'G A', 'G T', 'G O', 'G C', 'G W', 'N', 'Ctrl K', '/', '? ؟']);
    expect(SHORTCUTS.flatMap((s) => (s.href ? [s.href] : []))).toEqual(['/', '/day', '/habits', '/tasks', '/goals', '/calendar', '/week']);
  });
});

describe('N opens the quick log, from 640px', () => {
  it('opens it on a desk', () => {
    press('KeyN', 'n');
    expect(logs).toBe(1);
  });

  it('does nothing on a phone (the round + is there)', () => {
    setWidth(390);
    press('KeyN', 'n');
    expect(logs).toBe(0);
  });

  it('does nothing in a field', () => {
    render(<input aria-label="حقل" />);
    press('KeyN', 'n', screen.getByLabelText('حقل'));
    expect(logs).toBe(0);
  });
});

describe('«اختصارات الحرف الواحد» (WCAG 2.1.4)', () => {
  it('is on by default and stored on this device', () => {
    expect(singleKeysOn()).toBe(true);
    setSingleKeys(false);
    expect(localStorage.getItem('yawmi.single-keys')).toBe('0');
    expect(singleKeysOn()).toBe(false);
    setSingleKeys(true);
    expect(localStorage.getItem('yawmi.single-keys')).toBeNull();
  });

  it('off: ?, /, G H and N do nothing, and Ctrl+K still opens «سؤال»', () => {
    render(<Host />);
    setSingleKeys(false);
    questionMark();
    expect(dialog()).toBeNull();
    expect(opens).toBe(0);
    press('Slash', '/');
    expect(asks).toBe(0);
    press('KeyG', 'g');
    press('KeyA', 'a');
    expect(location.pathname).toBe('/');
    press('KeyN', 'n');
    expect(logs).toBe(0);
    fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
    expect(asks).toBe(1);
  });

  it('on again: the one-key shortcuts work', () => {
    setSingleKeys(false);
    setSingleKeys(true);
    press('Slash', '/');
    expect(asks).toBe(1);
  });

  it('storage that throws leaves the setting on, and the setter does not throw', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(singleKeysOn()).toBe(true);
    expect(() => setSingleKeys(false)).not.toThrow();
    // for this visit the choice holds in memory
    expect(singleKeysOn()).toBe(false);
  });

  it('is a switch in the settings section, named «اختصارات الحرف الواحد», that follows the setting', () => {
    render(<ShortcutsSection />);
    const toggle = screen.getByRole('switch', { name: 'اختصارات الحرف الواحد' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(singleKeysOn()).toBe(false);
  });

  it('the dialog marks the one-key rows «موقوف» while it is off', async () => {
    render(<Host />);
    act(() => openShortcuts());
    expect((await shown()).textContent).not.toContain('موقوف');
    cleanup();
    render(<Host />);
    act(() => setSingleKeys(false));
    act(() => openShortcuts());
    const box = await shown();
    expect(within(box).getAllByText('موقوف').length).toBe(SHORTCUTS.filter((s) => s.single).length);
  });
});

describe('the openers', () => {
  it('openShortcuts and openQuickLog notify their subscribers once', () => {
    let seen = 0;
    const stop = onShortcutsOpen(() => {
      seen += 1;
    });
    openShortcuts();
    stop();
    openShortcuts();
    expect(seen).toBe(1);
    openQuickLog();
    expect(logs).toBe(1);
  });
});
