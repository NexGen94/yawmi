// @vitest-environment happy-dom
// V3-03: the floating layers as the approved prototype draws them (D-172). The Drawer is one component:
// a side panel from 640px and a bottom sheet under it. The Dialog and the Drawer keep their header and
// actions in place while the body scrolls, close with Escape and give the focus back. Only these floating
// layers are glass (blur 12px), and they fall back to the solid colour. A confirm dialog owns its typed
// word and its checkbox, so cancelling by any way and opening again shows both empty.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { useState } from 'preact/hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from '../../src/ui/ConfirmDialog';
import { Dialog } from '../../src/ui/Dialog';
import { Drawer } from '../../src/ui/Drawer';
import { decls, parseSheet, within as inAtRule } from './css-text';

const sheet = parseSheet();
const phone = (): typeof sheet => inAtRule(sheet, '@media (width < 640px)');

afterEach(cleanup);

describe('Drawer: a side panel from 640px, a bottom sheet under it', () => {
  it('from 640px it is a floating panel at the inline end, 440px wide, with the panel radius', () => {
    expect(decls(sheet, '.layer-drawer')['place-items']).toBe('stretch end');
    const drawer = decls(sheet, '.drawer');
    expect(drawer['inline-size']).toBe('min(100%, 440px)');
    expect(decls(sheet, '.dialog, .drawer')['border-radius']).toBe('var(--r-panel)');
    // pinned by the earlier sheet tests, and the sheet below relies on it being the default
    expect(drawer['block-size']).toBe('100%');
    expect(drawer['max-block-size']).toBe('100%');
  });

  it('under 640px the same component is a sheet at the bottom: full width, as tall as its content up to 88dvh, rounded on top only', () => {
    expect(decls(phone(), '.layer-drawer')['place-items']).toBe('end stretch');
    expect(decls(phone(), '.layer-drawer').padding).toBe('0');
    const drawer = decls(phone(), '.drawer');
    expect(drawer['inline-size']).toBe('100%');
    expect(drawer['block-size']).toBe('auto');
    expect(drawer['max-block-size']).toBe('88dvh');
    expect(drawer['border-radius']).toBe('var(--r-panel) var(--r-panel) 0 0');
    expect(drawer['animation-name']).toBe('sheet-in');
  });

  it('the sheet has a grabber and its footer clears the home indicator', () => {
    const grabber = decls(phone(), '.drawer::after');
    expect(grabber.content).toBe("''");
    expect(grabber['inline-size']).toBe('36px');
    expect(grabber.background).toBe('var(--hair)');
    expect(decls(phone(), ':is(.dialog, .drawer) .layer-actions')['padding-block-end']).toBe('calc(var(--sp-3) + env(safe-area-inset-bottom))');
  });

  it('a dialog is a sheet under 640px too, so the two share one breakpoint', () => {
    expect(decls(phone(), '.layer:not(.layer-drawer)')['place-items']).toBe('end stretch');
    expect(decls(phone(), '.layer:not(.layer-drawer) .dialog')['inline-size']).toBe('100%');
    expect(sheet.some((node) => node.head === '@media (width <= 600px)' && node.body.includes('.layer'))).toBe(false);
  });

  it('draws the same markup at every width: one layer, one panel, head, body, notice host, actions', () => {
    const { container } = render(
      <Drawer open title="مهمة جديدة" onClose={() => undefined} actions={<button type="button">حفظ</button>}>
        <p>نص</p>
      </Drawer>,
    );
    const layer = container.querySelector('.layer.layer-drawer') as HTMLElement;
    const panel = layer.querySelector('dialog.drawer') as HTMLElement;
    expect([...panel.children].map((child) => child.className)).toEqual(['layer-head', 'layer-body', 'layer-notice', 'layer-actions']);
  });
});

describe('Dialog and Drawer: the header and the footer stay while the body scrolls', () => {
  it.each([
    ['Dialog', <Dialog open title="ت" onClose={() => undefined} actions={<button type="button">حفظ</button>}><p>x</p></Dialog>],
    ['Drawer', <Drawer open title="ت" onClose={() => undefined} actions={<button type="button">حفظ</button>}><p>x</p></Drawer>],
  ])('%s: head, body, notice host, actions in that order, and only the body scrolls', (_name, element) => {
    const { container } = render(element);
    const panel = container.querySelector('dialog') as HTMLElement;
    expect([...panel.children].map((child) => child.className)).toEqual(['layer-head', 'layer-body', 'layer-notice', 'layer-actions']);
    const panelRule = decls(sheet, '.dialog, .drawer');
    expect(panelRule.overflow).toBe('hidden');
    expect(panelRule.display).toBe('flex');
    expect(panelRule['flex-direction']).toBe('column');
    expect(decls(sheet, '.layer-head').flex).toBe('none');
    expect(decls(sheet, '.layer-actions').flex).toBe('none');
    expect(decls(sheet, '.layer-body')['overflow-y']).toBe('auto');
    expect(decls(sheet, '.layer-body')['min-block-size']).toBe('0');
  });

  it('the header and the footer are set off from the body by a hairline', () => {
    expect(decls(sheet, '.layer-head')['border-block-end']).toBe('1px solid var(--hair)');
    expect(decls(sheet, '.layer-actions')['border-block-start']).toBe('1px solid var(--hair)');
  });
});

describe('glass is for the floating layers only', () => {
  const SUPPORTS = '@supports (backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))';
  const LESS = '@media (prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)';

  it('a dialog and a drawer start on the solid colour; where blur is supported a layer of its own behind the content takes the glass', () => {
    expect(decls(sheet, '.dialog, .drawer').background).toBe('var(--glass-solid)');
    const supported = inAtRule(sheet, SUPPORTS);
    expect(decls(supported, '.dialog, .drawer').background).toBe('none');
    const glass = decls(supported, '.dialog::before, .drawer::before');
    expect(glass.background).toBe('var(--glass)');
    expect(glass['backdrop-filter']).toBe('blur(12px)');
    expect(glass['-webkit-backdrop-filter']).toBe('blur(12px)');
    expect(glass['z-index']).toBe('-1');
    expect(decls(sheet, '.dialog, .drawer')['z-index']).toBe('0');
  });

  it('the blur is never on the panel itself: backdrop-filter would make the panel the containing block of a dialog opened from a drawer', () => {
    // A position: fixed descendant of an element with backdrop-filter is placed and clipped inside it (a dialog opened
    // from the ask drawer was drawn in the drawer). The e2e spec «a dialog opened from a drawer covers the window» checks it live.
    for (const selector of ['.dialog', '.drawer', '.dialog, .drawer']) {
      expect(decls(sheet, selector)['backdrop-filter'], selector).toBeUndefined();
      expect(decls(inAtRule(sheet, SUPPORTS), '.dialog, .drawer')['backdrop-filter']).toBeUndefined();
    }
  });

  it('less transparency, more contrast and forced colours give back the solid colour and no blur', () => {
    const reduced = inAtRule(sheet, LESS);
    expect(decls(reduced, '.dialog, .drawer').background).toBe('var(--glass-solid)');
    const pseudo = decls(reduced, '.dialog::before, .drawer::before');
    expect(pseudo.background).toBe('none');
    expect(pseudo['backdrop-filter']).toBe('none');
    expect(pseudo['-webkit-backdrop-filter']).toBe('none');
    // the query comes after the one that turns the glass on, so it wins at equal specificity
    expect(sheet.findIndex((node) => node.head === LESS)).toBeGreaterThan(sheet.findIndex((node) => node.head === SUPPORTS));
  });

  it('the content is solid: only the glass layer of a dialog and of a drawer blurs what is behind it', () => {
    const blurred: string[] = [];
    const walk = (nodes: typeof sheet): void => {
      for (const node of nodes) {
        if (node.children.length > 0) walk(node.children);
        else if (/backdrop-filter/.test(node.body)) blurred.push(node.head);
      }
    };
    walk(sheet);
    // the pseudo-element rule in @supports, and the one that turns it off for less transparency
    expect(blurred.sort()).toEqual(['.dialog::before, .drawer::before', '.dialog::before, .drawer::before']);
  });
});

function Opener({ kind }: { kind: 'dialog' | 'drawer' }) {
  const [open, setOpen] = useState(false);
  const Layer = kind === 'dialog' ? Dialog : Drawer;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        فتح
      </button>
      <Layer open={open} title="عنوان" onClose={() => setOpen(false)} actions={<button type="button">حفظ</button>}>
        <input aria-label="حقل" />
      </Layer>
    </>
  );
}

// These behaviours were already true before V3-03 (layer.ts); the tests pin them for the new sheet.
describe.each(['dialog', 'drawer'] as const)('%s: Escape closes it and the focus goes back to what opened it', (kind) => {
  it('closes on Escape, puts the focus back on the opener, and does the same through the backdrop and «إغلاق»', () => {
    const { container } = render(<Opener kind={kind} />);
    const opener = screen.getByRole('button', { name: 'فتح' });
    for (const how of ['escape', 'backdrop', 'close'] as const) {
      opener.focus();
      fireEvent.click(opener);
      const panel = container.querySelector('dialog') as HTMLElement;
      expect(panel.contains(document.activeElement)).toBe(true);
      if (how === 'escape') fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
      else if (how === 'backdrop') fireEvent.click(container.querySelector('[data-layer-backdrop]') as HTMLElement);
      else fireEvent.click(within(panel).getByRole('button', { name: 'إغلاق' }));
      expect(container.querySelector('dialog'), how).toBeNull();
      expect(document.activeElement, how).toBe(opener);
    }
  });

  it('keeps Tab inside the panel', () => {
    const { container } = render(<Opener kind={kind} />);
    const opener = screen.getByRole('button', { name: 'فتح' });
    opener.focus();
    fireEvent.click(opener);
    const panel = container.querySelector('dialog') as HTMLElement;
    const last = within(panel).getByRole('button', { name: 'حفظ' });
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(panel.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(last);
  });
});

function Confirming({ onConfirm = () => undefined, word, checkbox }: { onConfirm?: () => void; word?: string; checkbox?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        فتح
      </button>
      <ConfirmDialog
        open={open}
        title="حذف الحساب"
        confirmLabel="حذف نهائياً"
        word={word}
        checkbox={checkbox}
        onClose={() => setOpen(false)}
        onConfirm={() => {
          onConfirm();
          setOpen(false);
        }}
      >
        <p>سيُحذف كل شيء.</p>
      </ConfirmDialog>
    </>
  );
}

const open = (): void => {
  fireEvent.click(screen.getByRole('button', { name: 'فتح' }));
};

describe('ConfirmDialog: the typed word and the checkbox start empty every time', () => {
  it('«حذف نهائياً» stays off until the word is typed and the box is ticked', () => {
    const onConfirm = vi.fn();
    render(<Confirming word="حذف" checkbox="أفهم أنه لا رجعة فيه" onConfirm={onConfirm} />);
    open();
    const confirm = screen.getByRole('button', { name: 'حذف نهائياً' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.input(screen.getByLabelText(/كتابة كلمة «حذف»/), { target: { value: 'حذف' } });
    expect(confirm.disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'أفهم أنه لا رجعة فيه' }));
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it.each(['cancel', 'escape', 'backdrop', 'close'] as const)('cancelled by %s, it opens again with the word and the box empty', (how) => {
    const { container } = render(<Confirming word="حذف" checkbox="أفهم أنه لا رجعة فيه" />);
    open();
    fireEvent.input(screen.getByLabelText(/كتابة كلمة «حذف»/), { target: { value: 'حذف' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'أفهم أنه لا رجعة فيه' }));
    expect((screen.getByLabelText(/كتابة كلمة «حذف»/) as HTMLInputElement).value).toBe('حذف');
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);

    if (how === 'cancel') fireEvent.click(screen.getByRole('button', { name: 'إلغاء' }));
    else if (how === 'escape') fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    else if (how === 'backdrop') fireEvent.click(container.querySelector('[data-layer-backdrop]') as HTMLElement);
    else fireEvent.click(screen.getByRole('button', { name: 'إغلاق' }));
    expect(container.querySelector('dialog')).toBeNull();

    open();
    expect((screen.getByLabelText(/كتابة كلمة «حذف»/) as HTMLInputElement).value).toBe('');
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole('button', { name: 'حذف نهائياً' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('with no word and no box it asks one click, and says what it will do in its own words', () => {
    const onConfirm = vi.fn();
    render(<Confirming onConfirm={onConfirm} />);
    open();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText('سيُحذف كل شيء.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'حذف نهائياً' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('a busy dialog cannot be confirmed twice and its cancel is off', () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog open title="ت" confirmLabel="حذف" busy onClose={() => undefined} onConfirm={onConfirm}>
        <p>x</p>
      </ConfirmDialog>,
    );
    expect((screen.getByRole('button', { name: /حذف|جارٍ/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'إلغاء' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('the entrance of a panel never makes it the containing block of the layers inside it', () => {
  // A transform (or translate, scale, rotate, filter, will-change of those) that runs on a panel makes it the containing
  // block of what is position: fixed inside it: a dialog opened from a drawer while the drawer enters would be drawn, and
  // clipped, inside the drawer. The panels enter by opacity and by their own offset (position: relative).
  const css = JSON.stringify(sheet);
  it.each(['panel-in', 'slide-in', 'sheet-in'])('@keyframes %s moves nothing by transform', (name) => {
    const keyframes = sheet.find((node) => node.head === `@keyframes ${name}`);
    expect(keyframes, name).toBeDefined();
    const text = JSON.stringify(keyframes);
    expect(text).not.toMatch(/transform|translate|scale|rotate|filter/);
    expect(text).toMatch(/opacity/);
    expect(text).toMatch(/inset-(block|inline)-/);
  });

  it('the dialog, the drawer and the sheet use them, and the panel is position: relative', () => {
    const panels = decls(sheet, '.dialog, .drawer');
    expect(panels.position).toBe('relative');
    expect(decls(sheet, '.dialog').animation).toContain('panel-in');
    expect(decls(sheet, '.drawer').animation).toContain('slide-in');
    expect(decls(phone(), '.drawer')['animation-name']).toBe('sheet-in');
    expect(decls(phone(), '.layer:not(.layer-drawer) .dialog')['animation-name']).toBe('sheet-in');
    expect(css).not.toContain('slide-in-rtl');
  });

  it('the drawer enters from the inline end in both directions: its offset is from the inline start', () => {
    const text = JSON.stringify(sheet.find((node) => node.head === '@keyframes slide-in'));
    expect(text).toContain('inset-inline-start');
  });
});
