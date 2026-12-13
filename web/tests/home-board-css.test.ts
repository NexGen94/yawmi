// The rules of the home board that no jsdom can see (V2-P2): the grid, the spans, and that the compact density is
// a phone-only setting. Read from the stylesheet itself, like tests/home-next.test.tsx does for the page CSS.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const raw = readFileSync(join(__dirname, '..', 'src', 'pages', 'home', 'board.css'), 'utf8');
/** The stylesheet with its comments blanked out (same length, so a position in one is a position in the other). */
const css = raw.replace(/\/\*[\s\S]*?\*\//g, (comment) => ' '.repeat(comment.length));

/** The at-rule preludes that enclose position `at`, outermost first. */
function enclosing(source: string, at: number): string[] {
  const stack: string[] = [];
  let start = 0;
  for (let i = 0; i < at; i += 1) {
    const ch = source[i];
    if (ch === '{') {
      stack.push(source.slice(start, i).trim());
      start = i + 1;
    } else if (ch === '}') {
      stack.pop();
      start = i + 1;
    } else if (ch === ';') start = i + 1;
  }
  return stack.filter((p) => p.startsWith('@'));
}

/** The body of the first rule whose selector list contains `selector` exactly, at any depth. */
function ruleBody(selector: string): string {
  const re = new RegExp(`(^|[\\n}])\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(,[^{]*)?\\{([^}]*)\\}`);
  const found = re.exec(css);
  if (!found) throw new Error(`no rule for ${selector}`);
  return found[3] ?? '';
}

describe('home board css', () => {
  it('is an auto-fit grid, not a wrapping row', () => {
    const grid = ruleBody('.home-grid');
    expect(grid).toContain('display: grid');
    expect(grid).toMatch(/grid-template-columns:\s*repeat\(auto-fit,\s*minmax\(min\(100%,\s*var\(--card-min,\s*320px\)\),\s*1fr\)\)/);
    expect(grid).not.toContain('flex');
  });

  it('gives the habits and, when four tracks fit, the tasks two tracks, inside a container query', () => {
    const at = css.indexOf('.home-card-habits');
    expect(at).toBeGreaterThan(-1);
    const spans = [...css.matchAll(/\.home-card-(habits|tasks)[^{]*\{[^}]*grid-column:\s*span 2/g)];
    expect(spans.length).toBeGreaterThanOrEqual(2);
    for (const m of spans) expect(enclosing(css, m.index ?? 0).some((p) => p.startsWith('@container'))).toBe(true);
  });

  it('the indicators, the domains and the install card take a whole line', () => {
    for (const sel of ['.home-card-indicators', '.home-install']) expect(css).toMatch(new RegExp(`${sel.replace('.', '\\.')}[^{]*\\{[^}]*grid-column:\\s*1 / -1`));
  });

  it('every compact rule is under 640px only', () => {
    const hits = [...css.matchAll(/data-compact='true'/g)];
    expect(hits.length).toBeGreaterThan(3);
    for (const m of hits) {
      const media = enclosing(css, m.index ?? 0);
      expect(media.some((p) => /^@media \(width < 640px\)/.test(p)), `compact outside a phone query at ${m.index}`).toBe(true);
    }
  });

  it('the compact list is flat: the group heads leave the eye (not the screen reader) and the groups run on', () => {
    expect(css).toMatch(/data-compact='true'\] \.due-habits \.group-head\s*\{[^}]*clip-path:\s*inset\(50%\)/);
    expect(css).toMatch(/data-compact='true'\] \.due-habits \.habit-group \+ \.habit-group\s*\{[^}]*margin-block-start:\s*0/);
    expect(css).not.toMatch(/data-compact='true'\][^{]*\{[^}]*display:\s*none[^}]*\}[^{]*\.group-head/);
  });

  it('the mission card is one line per piece, and the board no longer overrides the page width (PR 177 dropped the cap)', () => {
    expect(css).toMatch(/\.home-mission \.mission-text\s*\{[^}]*-webkit-line-clamp:\s*1/);
    expect(css).not.toMatch(/\.page:has\(\.home-board\)/);
  });

  it('the «عرض الكل» links are 44 px in both directions, whatever their word is', () => {
    expect(ruleBody('.home-more')).toMatch(/min-block-size:\s*var\(--hit\)/);
    expect(ruleBody('.home-more')).toMatch(/min-inline-size:\s*var\(--hit\)/);
  });
});
