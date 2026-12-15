// @vitest-environment happy-dom
// V3-03: the toast dock. The toast stands in a fixed dock whose height from the window's bottom is
// --dock-offset: above the bottom bar of a phone (64px), and above the footer of a dialog or a sheet while
// one is open, so a notice never covers «حفظ» or «إلغاء». The undo toast shows a real button «تراجع»
// (it replaces Alt+Z, D-171). happy-dom resolves neither calc() nor @media, so the geometry is checked by
// evaluating the shipped rules on the shipped tokens.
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
  document.documentElement.removeAttribute('data-layer');
  document.documentElement.style.removeProperty('--dock-offset');
  document.documentElement.style.removeProperty('--dock-clear');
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
  it('stands in a dock that is a polite live region and stays mounted while empty', () => {
    const { container, rerender } = render(<Toast message="" />);
    const dock = container.querySelector('.toast-dock') as HTMLElement;
    expect(dock.getAttribute('role')).toBe('status');
    expect(dock.getAttribute('aria-live')).toBe('polite');
    expect(container.querySelector('.toast')).toBeNull();
    rerender(<Toast message="حُفظت العادة" />);
    expect(container.querySelector('.toast-dock')).toBe(dock);
    expect(dock.querySelector('.toast .toast-message')?.textContent).toBe('حُفظت العادة');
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

  it('while a dialog or a sheet is open the dock stands above its footer, at any width, and the footer never takes its size from a measurement', () => {
    const root = decls(sheet, ':root');
    const footer = px(root['--layer-foot-min'] as string, {});
    // the footer is at least this tall (min-block-size): a 44px button with 12px above and below
    expect(decls(sheet, '.layer-actions')['min-block-size']).toBe('var(--layer-foot-min)');
    expect(footer).toBeGreaterThanOrEqual(44 + 2 * 12);
    expect(JSON.stringify(sheet)).not.toContain('--layer-foot-h');
    const open = decls(sheet, 'html[data-layer]')['--dock-offset'] as string;
    // the fallback, for before layer.ts has measured: above the footer's least height, with a gap
    expect(px(open, root)).toBeGreaterThanOrEqual(footer + 12 + 8);
  });

  it('the rule for an open layer comes after the rule for the phone, so it wins at 390', () => {
    const at = (head: string): number => sheet.findIndex((node) => node.head === head);
    expect(at('html[data-layer]')).toBeGreaterThan(at('@media (width < 640px)'));
  });

  it('does not use :has(.layer): the sheet keeps one scroll-lock mechanism, layer.ts', () => {
    expect(JSON.stringify(sheet)).not.toContain(':has(.layer)');
  });
});

describe('layer.ts stands the dock above the real top edge of the footer', () => {
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
  const innerHeight = window.innerHeight;
  afterEach(() => {
    rect.mockReset();
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: innerHeight });
  });
  const box = (top: number, height: number): DOMRect => ({ top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
  const setWindow = (height: number): void => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
  };

  it('marks <html> while a layer is open and sets --dock-offset from the footer: a centred dialog far from the bottom, a sheet at it', () => {
    setWindow(900);
    // a centred dialog on a wide window: its footer's top edge is at 600, far from the bottom
    rect.mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('layer-actions') ? box(600, 69) : box(0, 0);
    });
    const { rerender } = render(
      <Dialog open title="ت" onClose={() => undefined} actions={<button type="button">حفظ</button>}>
        <p>x</p>
      </Dialog>,
    );
    expect(document.documentElement.hasAttribute('data-layer')).toBe(true);
    // 900 - 600 = 300 from the bottom to the footer's top, and a 16px gap
    expect(document.documentElement.style.getPropertyValue('--dock-offset')).toBe('316px');
    // a sheet on a phone: its footer starts at 775 of 844, so the dock is 85px up, not further
    setWindow(844);
    rect.mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('layer-actions') ? box(775, 69) : box(0, 0);
    });
    window.dispatchEvent(new Event('resize'));
    expect(document.documentElement.style.getPropertyValue('--dock-offset')).toBe('85px');
    rerender(
      <Dialog open={false} title="ت" onClose={() => undefined}>
        <p>x</p>
      </Dialog>,
    );
    expect(document.documentElement.hasAttribute('data-layer')).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--dock-offset')).toBe('');
  });

  it('with no layout (a 0px footer) it leaves the dock to the stylesheet', () => {
    rect.mockReturnValue(box(0, 0));
    render(
      <Dialog open title="ت" onClose={() => undefined} actions={<button type="button">حفظ</button>}>
        <p>x</p>
      </Dialog>,
    );
    expect(document.documentElement.hasAttribute('data-layer')).toBe(true);
    expect(document.documentElement.style.getPropertyValue('--dock-offset')).toBe('');
  });

  it('a notice over the layer gives its body that much more room to scroll (--dock-clear); the footer reads nothing of it', () => {
    setWindow(900);
    rect.mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('layer-actions')) return box(600, 69);
      if (this.classList.contains('toast')) return box(540, 44);
      return box(0, 0);
    });
    const { rerender } = render(
      <div>
        <Toast message="أُضيفت مهمة" action={{ label: 'تراجع', onAction: () => undefined }} />
        <Dialog open title="ت" onClose={() => undefined} actions={<button type="button">حفظ</button>}>
          <p>x</p>
        </Dialog>
      </div>,
    );
    // 44px of notice and the 16px gap
    expect(document.documentElement.style.getPropertyValue('--dock-clear')).toBe('60px');
    rerender(
      <div>
        <Toast message="" />
        <Dialog open={false} title="ت" onClose={() => undefined}>
          <p>x</p>
        </Dialog>
      </div>,
    );
    expect(document.documentElement.style.getPropertyValue('--dock-clear')).toBe('');
    expect(decls(sheet, 'html[data-layer] .layer-body')['padding-block-end']).toBe('calc(var(--sp-5) + var(--dock-clear))');
    for (const selector of ['.layer-actions']) expect(JSON.stringify(decls(sheet, selector))).not.toContain('dock-clear');
  });

  it('a dialog over a sheet: the mark stays until the last one closes', () => {
    rect.mockReturnValue(box(0, 0));
    const Both = ({ inner, outer }: { inner: boolean; outer: boolean }) => (
      <Dialog open={outer} title="خارجي" onClose={() => undefined}>
        <Dialog open={inner} title="داخلي" onClose={() => undefined}>
          <p>x</p>
        </Dialog>
      </Dialog>
    );
    const { rerender } = render(<Both inner outer />);
    expect(document.documentElement.hasAttribute('data-layer')).toBe(true);
    rerender(<Both inner={false} outer />);
    expect(document.documentElement.hasAttribute('data-layer')).toBe(true);
    rerender(<Both inner={false} outer={false} />);
    expect(document.documentElement.hasAttribute('data-layer')).toBe(false);
  });
});

describe('a notice stays reachable while a dialog is open', () => {
  function Page({ notice, open }: { notice: boolean; open: boolean }) {
    return (
      <div>
        <main id="page">
          <button type="button">خلف الطبقة</button>
          <Toast message={notice ? 'أُنجزت المهمة' : ''} action={notice ? { label: 'تراجع', onAction: () => undefined } : undefined} />
        </main>
        <Dialog open={open} title="مهمة جديدة" onClose={() => undefined} actions={<button type="button">حفظ</button>}>
          <input aria-label="العنوان" />
        </Dialog>
      </div>
    );
  }

  it('the dock and the path to it are not inert, the rest of the page is, and the dialog is', () => {
    render(<Page notice open />);
    const undo = screen.getByRole('button', { name: 'تراجع' });
    expect(undo.closest('[inert]')).toBeNull();
    expect(screen.getByRole('button', { name: 'خلف الطبقة' }).closest('[inert]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'حفظ' }).closest('[inert]')).toBeNull();
  });

  it('a notice that appears while the dialog is already open is reachable at once, and goes inert with the page when it goes', () => {
    const { rerender } = render(<Page notice={false} open />);
    expect(screen.getByRole('button', { name: 'خلف الطبقة' }).closest('[inert]')).not.toBeNull();
    rerender(<Page notice open />);
    expect(screen.getByRole('button', { name: 'تراجع' }).closest('[inert]')).toBeNull();
    expect(screen.getByRole('button', { name: 'خلف الطبقة' }).closest('[inert]')).not.toBeNull();
    rerender(<Page notice={false} open />);
    expect(document.querySelector('.toast')).toBeNull();
  });

  it('Tab goes from the last control of the dialog to the notice and back; Shift+Tab goes the other way; focus does not escape', () => {
    render(<Page notice open />);
    const undo = screen.getByRole('button', { name: 'تراجع' });
    const field = screen.getByLabelText('العنوان');
    const save = screen.getByRole('button', { name: 'حفظ' });
    const close = screen.getByRole('button', { name: 'إغلاق' });
    // document order: the dock (in the page), then the dialog's close button, field, save
    save.focus();
    fireEvent.keyDown(save, { key: 'Tab' });
    expect(document.activeElement).toBe(undo);
    fireEvent.keyDown(undo, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(save);
    // the browser moves the focus between the ends (happy-dom does not); the notice is inside the scope, so a focus
    // that lands on it is not pulled back into the dialog
    close.focus();
    undo.focus();
    expect(document.activeElement).toBe(undo);
    expect(field).toBeTruthy();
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
