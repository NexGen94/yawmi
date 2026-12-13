// V2-P1 review fix: the floating «اختصارات» button (under 1200px) must not hide content or sit on a notice.
// The geometry was measured in a real browser against these rules (every width from 390 to 1100px, with and
// without a toast, the update prompt and a session bar: the button never overlaps them, the last card ends
// above it, and a focused control is scrolled clear of it); this file keeps the rules that make it so.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const styles = resolve(import.meta.dirname, '..', '..', 'src', 'styles');
const layout = readFileSync(join(styles, 'layout.css'), 'utf8').replace(/\r\n/g, '\n');

/** The body of the first rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const start = layout.indexOf(`\n${selector} {`);
  expect(start, `rule «${selector}»`).toBeGreaterThanOrEqual(0);
  return layout.slice(start, layout.indexOf('\n}', start));
}

describe('the floating button keeps clear of content and notices', () => {
  it('stands at --fab-bottom, one value for the corner, the bottom bar and the session bar', () => {
    expect(layout).toMatch(/\.quick-fab \{\n {2}position: fixed;[^}]*inset-block-end: var\(--fab-bottom\);/);
    // no other rule sets its bottom by hand
    expect(layout.match(/\.quick-fab[^{]*\{[^}]*inset-block-end:/g)).toHaveLength(1);
    expect(layout).toMatch(/--fab-bottom: calc\(var\(--fab-base\) \+ var\(--fab-lift\)\)/);
    expect(layout).toMatch(/\n {2}:root \{\n {4}--fab-base: calc\(64px \+ var\(--sp-3\) \+ env\(safe-area-inset-bottom\)\);/);
    expect(layout).toMatch(/\n {2}html:has\(\.session-bar-bar\) \{\n {4}--fab-base: calc\(64px \+ 52px \+ var\(--sp-3\) \+ env\(safe-area-inset-bottom\)\);/);
  });

  it('the page ends above it, and the keyboard scrolls a control clear of it', () => {
    expect(rule('.shell:has(.quick-fab) .shell-body .page')).toContain('padding-block-end: calc(var(--fab-bottom) + var(--hit) + var(--sp-3))');
    expect(rule('html:has(.quick-fab)')).toContain('scroll-padding-block-end: calc(var(--fab-bottom) + var(--hit) + var(--sp-3))');
  });

  it('rises above the update prompt at any width, and above a toast where the two can meet', () => {
    expect(rule('html:has(.update-prompt:not(:empty))')).toContain('--fab-lift: calc(var(--toast-room) + var(--sp-3))');
    expect(layout).toMatch(/@media \(width < 800px\) \{\n {2}html:has\(\.toast\) \{\n {4}--fab-lift: calc\(var\(--toast-room\) \+ var\(--sp-3\)\)/);
  });

  it('the update prompt and the toast both stand above the bottom bar on a phone', () => {
    // the prompt is a sibling of .shell (main.tsx): it is found from the root
    expect(layout).toContain(":is(.shell[data-layout='narrow'] .toast, html:has(.shell[data-layout='narrow']) .update-prompt)");
  });
});

describe('the rail keeps its tokens', () => {
  it('draws the emoji at --fs-num, not a raw size', () => {
    expect(rule('.quick-emoji')).toContain('font-size: var(--fs-num)');
    expect(rule('.quick-emoji')).not.toMatch(/\d+px/);
  });

  it('keeps the 5px of the rail with the reason written beside it', () => {
    const body = rule('.quick-rail');
    expect(body).toContain('padding-inline: 5px');
    expect(body).toMatch(/56 - 1 - 44/);
  });

  it('says the star comes after «تعديل» in a habit header (the order of the markup)', () => {
    expect(layout).toContain("/* The end of a habit's header: «تعديل», then the star");
  });
});
