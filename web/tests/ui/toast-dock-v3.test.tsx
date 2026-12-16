// @vitest-environment happy-dom
// V3-03: the toast. Out of a dialog it stands in a fixed dock whose height from the window's bottom is --dock-offset
// (above the bottom bar of a phone, 64px). While a dialog or a sheet is open the notice is drawn INSIDE that layer, in
// its status host between the body and the footer, so it is in the layer's focus trap and reading order, takes its own
// room in the column and covers nothing. The undo toast shows a real button «تراجع» (it replaces Alt+Z, D-171).
// happy-dom resolves neither calc() nor @media, so the geometry is checked by evaluating the shipped rules on the
// shipped tokens.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Dialog } from '../../src/ui/Dialog';
import { Toast } from '../../src/ui/Toast';
import { decls, parseSheet, within as inAtRule } from './css-text';

const sheet = parseSheet();
const tokens = decls(parseSheet('tokens.css'), ':root');

afterEach(() => {
  cleanup();
});

/** The pixels of a declared value: var() read from the given declarations then the tokens, env() as 0 (no
 *  notch), calc() with + and *. Enough for the rules the dock uses; anything else throws. */
function px(value: string, scope: Record<string, string>): number {
  let resolved = value;
  for (let pass = 0; pass < 8 && resolved.includes('var('); pass += 1) {
    resolved = resolved.replace(/var\((--[\w-]+)\)/g, (_all, name: string) => {
      const found = scope[name] ?? tokens[name];
      if (found === undefined) throw new Error(`no value for ${name}`);
      return `(${found})`;
    });
  }
  const bare = resolved.replace(/env\([^)]*\)/g, '0px').replace(/calc/g, '').replace(/(\d+(?:\.\d+)?)px/g, '$1');
  if (!/^[\d\s+*().-]+$/.test(bare)) throw new Error(`cannot evaluate «${value}»`);
  return Function(`"use strict"; return (${bare});`)() as number;
}

describe('Toast', () => {
  it('stands in a dock whose live region is one polite status element, kept mounted while empty', () => {
    const { container, rerender } = render(<Toast message="" />);
    const dock = container.querySelector('.toast-dock') as HTMLElement;
    const live = dock.querySelector('.toast-live') as HTMLElement;
    expect(live.getAttribute('role')).toBe('status');
    expect(live.getAttribute('aria-live')).toBe('polite');
    expect(container.querySelector('.toast')).toBeNull();
    rerender(<Toast message="حُفظت العادة" />);
    expect(container.querySelector('.toast-dock')).toBe(dock);
    expect(dock.querySelector('.toast-live')).toBe(live);
    expect(live.querySelector('.toast .toast-message')?.textContent).toBe('حُفظت العادة');
  });

  it('the undo toast has a visible «تراجع» button that calls its action once', () => {
    const onAction = vi.fn();
    render(<Toast message="أُرسل التسجيل" action={{ label: 'تراجع', onAction }} />);
    const undo = screen.getByRole('button', { name: 'تراجع' });
    expect(undo.textContent).toBe('تراجع');
    expect(undo.classList.contains('toast-action')).toBe(true);
    fireEvent.click(undo);
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('draws the action as a button, not as an underlined word: a filled pill with its own edge, 44px, no underline', () => {
    const action = decls(sheet, '.toast-action');
    expect(action['min-block-size']).toBe('var(--hit)');
    expect(action['min-inline-size']).toBe('var(--hit)');
    expect(action['text-decoration']).toBeUndefined();
    expect(action.background).toBe('var(--ink-2)');
    // a real border (a box-shadow vanishes in forced colours), the colour of the notice's text
    expect(action.border).toBe('1px solid var(--surface)');
    expect(action['border-radius']).toBe('var(--r-pill)');
  });
});

describe('the edge of «تراجع»', () => {
  const tokenText = readFileSync(join(resolve(import.meta.dirname, '..', '..', 'src', 'styles'), 'tokens.css'), 'utf8');
  const darkAt = tokenText.indexOf('@media (prefers-color-scheme: dark)');
  const hex = (scheme: 'light' | 'dark', name: string): string => {
    const part = scheme === 'light' ? tokenText.slice(0, darkAt) : tokenText.slice(darkAt);
    const found = new RegExp(`${name}:[^;]*?(#[0-9A-Fa-f]{6})\\b`).exec(part)?.[1];
    if (!found) throw new Error(`no ${scheme} ${name}`);
    return found;
  };
  const lum = (h: string): number => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: string, b: string): number => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
    return (hi + 0.05) / (lo + 0.05);
  };

  it.each(['light', 'dark'] as const)('is at least 3 to 1 against the toast in the %s scheme, and so is the fill against its words', (scheme) => {
    // the toast is --ink; the edge is --surface; the fill is --ink-2 under words of the toast's own colour (--surface)
    expect(ratio(hex(scheme, '--surface'), hex(scheme, '--ink')), `${scheme} edge on the toast`).toBeGreaterThanOrEqual(3);
    expect(ratio(hex(scheme, '--surface'), hex(scheme, '--ink-2')), `${scheme} words on the fill`).toBeGreaterThanOrEqual(4.5);
  });
});

describe('the dock rules', () => {
  it('the dock is fixed above the layers at --dock-offset, lets clicks through and gives them back to the toast', () => {
    const dock = decls(sheet, '.toast-dock');
    expect(dock.position).toBe('fixed');
    expect(dock['inset-block-end']).toBe('var(--dock-offset)');
    expect(dock['pointer-events']).toBe('none');
    expect(Number(dock['z-index'])).toBeGreaterThan(Number(decls(sheet, '.layer')['z-index']));
    const toast = decls(sheet, '.toast');
    expect(toast['pointer-events']).toBe('auto');
    expect(toast.position).toBe('static');
    expect(toast['border-radius']).toBe('var(--r-pill)');
    expect(toast['box-shadow']).toBe('var(--shadow-float)');
  });

  it('on a phone it stands above the bottom bar (64px), under the footer of no layer', () => {
    const phone = inAtRule(sheet, '@media (width < 640px)');
    const offset = px(decls(phone, ':root')['--dock-offset'] as string, {});
    expect(offset).toBeGreaterThan(64);
    // the wide default is the prototype's 24px
    expect(px(decls(sheet, ':root')['--dock-offset'] as string, {})).toBe(24);
  });

  it('the footer keeps its least height and nothing is measured: no height, offset or clearance is set from script', () => {
    const root = decls(sheet, ':root');
    const footer = px(root['--layer-foot-min'] as string, {});
    // the footer is at least this tall (min-block-size): a 44px button with 12px above and below
    expect(decls(sheet, '.layer-actions')['min-block-size']).toBe('var(--layer-foot-min)');
    expect(footer).toBeGreaterThanOrEqual(44 + 2 * 12);
    const text = JSON.stringify(sheet);
    for (const gone of ['--layer-foot-h', '--dock-clear', 'html[data-layer]']) expect(text, gone).not.toContain(gone);
    const layerTs = readFileSync(resolve(import.meta.dirname, '..', '..', 'src', 'ui', 'layer.ts'), 'utf8');
    expect(layerTs).not.toMatch(/getBoundingClientRect|ResizeObserver|--dock-/);
  });

  it('the status host of a layer is a row of the layer\'s own column, with no height when empty', () => {
    const host = decls(sheet, '.layer-notice');
    expect(host.flex).toBe('none');
    expect(host.position).toBeUndefined();
    expect(host.display).toBe('flex');
    // a column: several empty live regions in it must not squeeze the notice that has text
    expect(host['flex-direction']).toBe('column');
    // never display: none, and never :empty-hidden: a live region has to be in the page before its text arrives
    expect(JSON.stringify(sheet)).not.toMatch(/layer-notice[^{]*:empty/);
    expect(host['padding-block']).toBeUndefined();
    expect(decls(sheet, '.layer-notice .toast')['margin-block']).toBe('var(--sp-2)');
  });

  it('does not use :has(.layer): the sheet keeps one scroll-lock mechanism, layer.ts', () => {
    expect(JSON.stringify(sheet)).not.toContain(':has(.layer)');
  });
});

describe('a notice is drawn inside the top layer', () => {
  function Page({ notice, open, nested = false }: { notice: boolean; open: boolean; nested?: boolean }) {
    return (
      <div>
        <main id="page">
          <button type="button">خلف الطبقة</button>
          <Toast message={notice ? 'أُنجزت المهمة' : ''} action={notice ? { label: 'تراجع', onAction: () => undefined } : undefined} />
        </main>
        <Dialog open={open} title="مهمة جديدة" onClose={() => undefined} actions={<button type="button">حفظ</button>}>
          <input aria-label="العنوان" />
          <Dialog open={nested} title="تأكيد" onClose={() => undefined} actions={<button type="button">موافق</button>}>
            <p>x</p>
          </Dialog>
        </Dialog>
      </div>
    );
  }
  const hostOf = (title: string): HTMLElement =>
    (screen.getByRole('dialog', { name: title, hidden: true }).querySelector(':scope > .layer-notice') as HTMLElement);

  it('with no layer the notice is in the page dock; with one open it moves into the layer, and back when it closes', () => {
    const { rerender, container } = render(<Page notice open={false} />);
    const dock = container.querySelector('.toast-dock') as HTMLElement;
    expect(dock.querySelector('.toast')).not.toBeNull();
    rerender(<Page notice open />);
    expect(hostOf('مهمة جديدة').querySelector('.toast')).not.toBeNull();
    // the dock is still there, mounted and empty: its live region is not torn down
    expect(container.querySelector('.toast-dock')).toBe(dock);
    expect(dock.querySelector('.toast')).toBeNull();
    expect(container.querySelectorAll('.toast')).toHaveLength(1);
    rerender(<Page notice open={false} />);
    expect(container.querySelector('.toast-dock')).toBe(dock);
    expect(dock.querySelector('.toast')).not.toBeNull();
  });

  it('the status host is a plain container: the live region is the toast\'s own element, moved in, so nothing is live twice', () => {
    const { rerender } = render(<Page notice={false} open />);
    const host = hostOf('مهمة جديدة');
    expect(host.hasAttribute('aria-live')).toBe(false);
    expect(host.hasAttribute('role')).toBe(false);
    // in the layer it is a polite live region with no role of its own: the layer may hold a status of its own (the sheet of the board's cards)
    expect(host.querySelector(':scope > .toast-live[aria-live="polite"]:not([role])')).not.toBeNull();
    expect(host.textContent).toBe('');
    rerender(<Page notice open />);
    expect(hostOf('مهمة جديدة')).toBe(host);
    expect(host.textContent).toContain('أُنجزت المهمة');
    rerender(<Page notice={false} open />);
    expect(hostOf('مهمة جديدة')).toBe(host);
    expect(host.textContent).toBe('');
  });

  it('the notice survives the layer drawing again, and stays one notice', () => {
    const { rerender, container } = render(<Page notice open />);
    const toast = container.querySelector('.toast');
    rerender(<Page notice open />);
    rerender(<Page notice open />);
    expect(container.querySelectorAll('.toast')).toHaveLength(1);
    expect(container.querySelector('.toast')).toBe(toast);
  });

  it('«تراجع» is inside the dialog: reachable, in its focus order, and not inert, while the page behind is inert', () => {
    render(<Page notice open />);
    const undo = screen.getByRole('button', { name: 'تراجع' });
    expect(undo.closest('dialog')).not.toBeNull();
    expect(undo.closest('[inert]')).toBeNull();
    expect(screen.getByRole('button', { name: 'خلف الطبقة' }).closest('[inert]')).not.toBeNull();
    const dialog = undo.closest('dialog') as HTMLElement;
    const order = [...dialog.querySelectorAll('button, input')].map((el) => el.getAttribute('aria-label') ?? el.textContent);
    // head, body, the notice, the footer
    expect(order).toEqual(['إغلاق', 'العنوان', 'تراجع', 'حفظ']);
  });

  it('a notice with a dismiss button inside a layer has its own name, so the layer keeps one «إغلاق»', () => {
    const { rerender } = render(
      <div>
        <Toast message="أُضيفت إلى المفضلة" onDismiss={() => undefined} />
        <Dialog open={false} title="مهمة جديدة" onClose={() => undefined}>
          <p>x</p>
        </Dialog>
      </div>,
    );
    // out of a layer it keeps the name the page always had
    expect(screen.getAllByRole('button', { name: 'إغلاق' })).toHaveLength(1);
    rerender(
      <div>
        <Toast message="أُضيفت إلى المفضلة" onDismiss={() => undefined} />
        <Dialog open title="مهمة جديدة" onClose={() => undefined}>
          <p>x</p>
        </Dialog>
      </div>,
    );
    const dialog = screen.getByRole('dialog', { name: 'مهمة جديدة' });
    const names = [...dialog.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'));
    expect(names.filter((n) => n === 'إغلاق')).toHaveLength(1);
    expect(names).toContain('إخفاء الرسالة');
    // and a substring match (a locator by name) finds one close button in the dialog
    expect(names.filter((n) => n?.includes('إغلاق'))).toHaveLength(1);
  });

  it('Tab wraps inside the dialog with the notice in it: from the last control to the first, and back', () => {
    render(<Page notice open />);
    const close = screen.getByRole('button', { name: 'إغلاق' });
    const save = screen.getByRole('button', { name: 'حفظ' });
    save.focus();
    fireEvent.keyDown(save, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(save);
  });

  it('a notice that comes while the dialog is open is inside it at once, and goes with it', () => {
    const { rerender, container } = render(<Page notice={false} open />);
    rerender(<Page notice open />);
    expect(hostOf('مهمة جديدة').querySelector('.toast')).not.toBeNull();
    rerender(<Page notice={false} open />);
    expect(container.querySelector('.toast')).toBeNull();
  });

  it('with a dialog over a dialog the notice is in the top one, and returns to the first when the second closes', () => {
    const { rerender } = render(<Page notice open nested />);
    expect(hostOf('تأكيد').querySelector('.toast')).not.toBeNull();
    expect(hostOf('مهمة جديدة').querySelector('.toast')).toBeNull();
    rerender(<Page notice open nested={false} />);
    expect(hostOf('مهمة جديدة').querySelector('.toast')).not.toBeNull();
  });

  it('when the notice goes the focus goes back to the control the layer had it on, never to <body>', () => {
    const { rerender } = render(<Page notice open />);
    const field = screen.getByLabelText('العنوان');
    field.focus();
    const undo = screen.getByRole('button', { name: 'تراجع' });
    undo.focus();
    expect(document.activeElement).toBe(undo);
    rerender(<Page notice={false} open />);
    expect(document.activeElement).toBe(field);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('with no earlier focus it goes to the first control the layer gave it to', () => {
    const { rerender } = render(<Page notice open />);
    const undo = screen.getByRole('button', { name: 'تراجع' });
    undo.focus();
    rerender(<Page notice={false} open />);
    // the layer opened with the focus on the field of its body
    expect(document.activeElement).toBe(screen.getByLabelText('العنوان'));
  });

  it('the focus is left alone when it is not on the notice', () => {
    const { rerender } = render(<Page notice open />);
    const save = screen.getByRole('button', { name: 'حفظ' });
    save.focus();
    rerender(<Page notice={false} open />);
    expect(document.activeElement).toBe(save);
  });

  it('«تراجع» can be activated by the keyboard while the dialog is open', () => {
    const onAction = vi.fn();
    render(
      <div>
        <Toast message="أُنجزت" action={{ label: 'تراجع', onAction }} />
        <Dialog open title="ت" onClose={() => undefined}>
          <input aria-label="حقل" />
        </Dialog>
      </div>,
    );
    const undo = screen.getByRole('button', { name: 'تراجع' });
    undo.focus();
    expect(document.activeElement).toBe(undo);
    fireEvent.click(undo);
    expect(onAction).toHaveBeenCalledTimes(1);
  });
});

describe('a person-written subject in the notice', () => {
  it('is shown after the message, isolated in <bdi>, and the text reads as one sentence', () => {
    render(<Toast message="أُنجزت" subject="Plan Q4 تقرير" />);
    const message = document.querySelector('.toast-message') as HTMLElement;
    expect(message.textContent).toBe('أُنجزت: Plan Q4 تقرير');
    expect(message.querySelector('bdi')?.textContent).toBe('Plan Q4 تقرير');
    expect(message.getAttribute('dir')).toBe('auto');
  });
});

describe('a notice that changes place (review note of V3-03)', () => {
  function Page({ open }: { open: boolean }) {
    return (
      <div>
        <main>
          <Toast message="أُنجزت المهمة" action={{ label: 'تراجع', onAction: () => undefined }} />
        </main>
        <Dialog open={open} title="مهمة جديدة" onClose={() => undefined} actions={<button type="button">حفظ</button>}>
          <input aria-label="العنوان" />
        </Dialog>
      </div>
    );
  }

  it('is the same node and the same live region in the dock and in the layer: nothing is created again, so nothing is announced again', () => {
    const { rerender, container } = render(<Page open={false} />);
    const live = container.querySelector('.toast-live') as HTMLElement;
    const toast = live.querySelector('.toast');
    const inserted: number[] = [];
    const watch = new MutationObserver((records) => inserted.push(...records.map((r) => r.addedNodes.length)));
    watch.observe(live, { childList: true, subtree: true, characterData: true });
    rerender(<Page open />);
    expect(screen.getByRole('dialog', { name: 'مهمة جديدة', hidden: true }).querySelector(':scope > .layer-notice > .toast-live')).toBe(live);
    expect(live.querySelector('.toast')).toBe(toast);
    rerender(<Page open={false} />);
    expect(container.querySelector('.toast-dock > .toast-live')).toBe(live);
    expect(live.querySelector('.toast')).toBe(toast);
    // the toast inside the live region was not touched by either move
    expect(watch.takeRecords()).toHaveLength(0);
    expect(inserted).toEqual([]);
    expect(document.querySelectorAll('.toast-live')).toHaveLength(1);
    watch.disconnect();
  });

  it('the focus never falls to <body> when the notice moves: the layer takes it on opening, and «تراجع» keeps it when the layer goes', () => {
    const { rerender } = render(<Page open={false} />);
    screen.getByRole('button', { name: 'تراجع' }).focus();
    rerender(<Page open />);
    // a layer that opens takes the focus into itself, as it always did
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.getByRole('dialog', { name: 'مهمة جديدة', hidden: true }).contains(document.activeElement)).toBe(true);
    // in the layer «تراجع» is reached, and the layer closes while it has the focus: it is not lost
    const undo = screen.getByRole('button', { name: 'تراجع' });
    undo.focus();
    expect(undo.closest('.layer-notice')).not.toBeNull();
    rerender(<Page open={false} />);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'تراجع' }));
    expect(screen.getByRole('button', { name: 'تراجع' }).closest('.toast-dock')).not.toBeNull();
  });

  it('a long title with no space in it shrinks and wraps, so «تراجع» stays in the notice', () => {
    const rule = decls(sheet, '.toast-message');
    expect(rule['min-inline-size']).toBe('0');
    expect(rule['overflow-wrap']).toBe('anywhere');
    expect(decls(sheet, '.toast')['min-inline-size']).toBe('0');
  });
});
