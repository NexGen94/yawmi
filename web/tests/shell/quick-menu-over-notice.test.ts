import { describe, expect, it } from 'vitest';

import { decls, parseSheet } from '../ui/css-text';

// D-175 (V3-02 review): on a phone the notice of the toast dock (z-index 60, above the floating bar) sat over the
// quick-add menu that opens upward from the bar, and took the click meant for «تسجيل عادة». While that menu, or the
// «جديد» menu of the top bar, is open the dock goes under both bars, so the open menu is drawn over the notice and
// takes its own clicks. happy-dom does not stack layers, so the rule is read from the stylesheet text; the click
// itself is proven at 390 in e2e/layers-notice.spec.ts (CI).
const nodes = parseSheet('components.css');
const layout = parseSheet('layout.css');
const z = (sheet: typeof nodes, selector: string): number => Number(decls(sheet, selector)['z-index']);

describe('the toast dock while a quick-add menu is open', () => {
  it('goes under the top bar and the floating bar, and only then', () => {
    const open = "html:has([data-quick-log-opener][aria-expanded='true']) .toast-dock";
    const under = z(nodes, open);
    expect(under).toBeLessThan(z(layout, '.topbar'));
    expect(under).toBeLessThan(z(layout, '.bottom-bar'));
    // with no menu open the notice stays above the bars, as before
    expect(z(nodes, '.toast-dock')).toBeGreaterThan(z(layout, '.bottom-bar'));
  });
});
