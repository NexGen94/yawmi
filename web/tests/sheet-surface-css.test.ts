// V3-13: under 640px a drawer is a sheet over the floating tabs and the round «+». Its surface is solid there (V3-00's
// drawer and assistant are `var(--surface)`), with no glass layer: through the glass the blue of the tabs greyed the
// foot of the ask sheet and «إعدادات الذكاء» fell to 4.14:1. e2e/ask.spec.ts reads the colours in the browser; this
// pins the rule that jsdom cannot see.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, '..', 'src', 'styles', 'components.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** The phone block of the layers: the one that turns a drawer into a sheet (and sets the dock above the tabs). */
const start = css.lastIndexOf('@media (width < 640px)', css.indexOf('--dock-offset: calc(64px'));
const next = css.indexOf('@media', start + 1);
const phone = css.slice(start, next === -1 ? undefined : next);

// D-189: a dialog is a sheet on a phone too (`.layer:not(.layer-drawer) .dialog`), over the same tabs: solid as well.
describe('the sheet of a drawer or a dialog on a phone', () => {
  it('is drawn on the solid colour', () => {
    expect(phone).toMatch(/\n\s*\.dialog,\s*\.drawer\s*\{\s*background:\s*var\(--glass-solid\);\s*\}/);
  });

  it('draws no glass layer under its content', () => {
    expect(phone).toMatch(/\.dialog::before,\s*\.drawer::before\s*\{\s*content:\s*none;\s*\}/);
  });

  it('the phone block comes after the glass of the floating layers, so it wins at the same weight', () => {
    expect(start).toBeGreaterThan(css.lastIndexOf('.drawer::before {', start));
    expect(start).toBeGreaterThan(css.indexOf('.dialog::before,'));
  });
});
