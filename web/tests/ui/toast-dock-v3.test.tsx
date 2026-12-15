// @vitest-environment happy-dom
// V3-03: the toast dock. The toast stands in a fixed dock whose height from the window's bottom is
// --dock-offset: above the bottom bar of a phone (64px), and above the footer of a dialog or a sheet while
// one is open, so a notice never covers «حفظ» or «إلغاء». The undo toast shows a real button «تراجع»
// (it replaces Alt+Z, D-171). happy-dom resolves neither calc() nor @media, so the geometry is checked by
// evaluating the shipped rules on the shipped tokens.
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
  document.documentElement.style.removeProperty('--layer-foot-h');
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
    expect(action['box-shadow']).toBe('inset 0 0 0 1px var(--ink-3)');
    expect(action['border-radius']).toBe('var(--r-pill)');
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

  it('while a dialog or a sheet is open the dock stands above its footer, at any width', () => {
    const root = decls(sheet, ':root');
    const footer = px(root['--layer-foot-h'] as string, {});
    // the footer is at least this tall (min-block-size), and its buttons are 44px with 12px above and below
    expect(decls(sheet, '.layer-actions')['min-block-size']).toBe('var(--layer-foot-h)');
    expect(footer).toBeGreaterThanOrEqual(44 + 2 * 12);
    const open = decls(sheet, 'html[data-layer]')['--dock-offset'] as string;
    // the drawer floats 12px above the window's edge, so its footer's top is footer + 12 from the bottom: a gap beyond it
    expect(px(open, root)).toBeGreaterThanOrEqual(footer + 12 + 8);
    expect(open).toContain('var(--layer-foot-h)');
  });

  it('the rule for an open layer comes after the rule for the phone, so it wins at 390', () => {
    const at = (head: string): number => sheet.findIndex((node) => node.head === head);
    expect(at('html[data-layer]')).toBeGreaterThan(at('@media (width < 640px)'));
  });

  it('does not use :has(.layer): the sheet keeps one scroll-lock mechanism, layer.ts', () => {
    expect(JSON.stringify(sheet)).not.toContain(':has(.layer)');
  });
});

describe('layer.ts tells the dock which layer is open and how tall its footer is', () => {
  const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get');
  afterEach(() => height.mockReset());

  it('marks <html> while a layer is open, and measures the real footer when its buttons wrap', () => {
    height.mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('layer-actions') ? 132 : 0;
    });
    const { rerender } = render(
      <Dialog open title="ت" onClose={() => undefined} actions={<button type="button">حفظ</button>}>
        <p>x</p>
      </Dialog>,
    );
    expect(document.documentElement.hasAttribute('data-layer')).toBe(true);
    expect(document.documentElement.style.getPropertyValue('--layer-foot-h')).toBe('132px');
    rerender(
      <Dialog open={false} title="ت" onClose={() => undefined}>
        <p>x</p>
      </Dialog>,
    );
    expect(document.documentElement.hasAttribute('data-layer')).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--layer-foot-h')).toBe('');
  });

  it('with no layout (0px) it leaves the footer height to the rule', () => {
    height.mockReturnValue(0);
    render(
      <Dialog open title="ت" onClose={() => undefined} actions={<button type="button">حفظ</button>}>
        <p>x</p>
      </Dialog>,
    );
    expect(document.documentElement.hasAttribute('data-layer')).toBe(true);
    expect(document.documentElement.style.getPropertyValue('--layer-foot-h')).toBe('');
  });

  it('a dialog over a sheet: the mark stays until the last one closes', () => {
    height.mockReturnValue(0);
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
