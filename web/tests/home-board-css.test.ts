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

  // V3-04 round 1: a wide board is 24 tracks so the two cards the page is for are 38/62 as in the prototype (1440),
  // and the cards under them go two to a row, so the plan and the goals fill their row (1920) instead of half of it.
  it('on a wide board (a container query): 24 tracks, the tasks 9 and the habits 15, every other card half a row', () => {
    const wide = [...css.matchAll(/@container home \(min-width: 992px\)\s*\{/g)];
    expect(wide.length).toBe(1);
    const at = wide[0]?.index ?? 0;
    const block = css.slice(at, css.indexOf('\n}', at));
    expect(block).toMatch(/\.home-grid\s*\{[^}]*grid-template-columns:\s*repeat\(24,\s*minmax\(0,\s*1fr\)\)/);
    expect(block).toMatch(/\.home-cell\s*\{[^}]*grid-column:\s*span 12/);
    expect(block).toMatch(/\.home-card-tasks\s*\{[^}]*grid-column:\s*span 9/);
    expect(block).toMatch(/\.home-card-habits\s*\{[^}]*grid-column:\s*span 15/);
    // the whole-row cards stay whole: their rule comes after the half-row default inside the block
    expect(block.indexOf('grid-column: 1 / -1')).toBeGreaterThan(block.indexOf('span 12'));
  });

  it('a tile of the strip that is too narrow for its ring beside its number puts the ring above it (no cut figure)', () => {
    expect(ruleBody('.kpi')).toMatch(/container:\s*kpi \/ inline-size/);
    const narrow = [...css.matchAll(/@container kpi \(width < 170px\)\s*\{/g)];
    expect(narrow.length).toBe(1);
    const at = narrow[0]?.index ?? 0;
    expect(css.slice(at, css.indexOf('\n}', at))).toMatch(/\.kpi-in\s*\{[^}]*flex-direction:\s*column/);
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

  // V3-04 round 1: the chips in the line under a task («مجدولة 16:00», «متأخرة») are words, not controls: they do not
  // take the 44px of a control (a scheduled row was 20px taller and pushed the habits under the fold on a phone)
  it('the chips under a task are as tall as their text, not a control', () => {
    const home = readFileSync(join(__dirname, '..', 'src', 'pages', 'home', 'home.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const chip = /(^|[\n}])\s*\.t-meta \.chip\s*\{([^}]*)\}/.exec(home)?.[2] ?? '';
    expect(chip).toMatch(/min-block-size:\s*0/);
    expect(chip).toMatch(/min-inline-size:\s*0/);
  });

  // V3-04 round 2: on a phone in «مضغوطة» a timed or late task stays one 44px row (two timed tasks pushed the third
  // habit to 774px of 748). The line under the title sits inside the title link's own 44px, at its foot; the link
  // keeps its 44px (no stretched pseudo-element) and the line does not take the pointer from it.
  it('compact: the line under a task sits inside the 44px of its title link, so a timed row is no taller', () => {
    const body = ".home-board[data-compact='true'] .home-task:not(.home-task-milestone) .t-body:has(> .t-meta:not(:empty))";
    const at = (selector: string): string => {
      const body2 = ruleBody(selector);
      const where = css.indexOf(`${selector} {`);
      expect(where, `${selector} is a rule of its own`).toBeGreaterThan(-1);
      expect(enclosing(css, where)).toEqual(['@media (width < 640px)']);
      return body2;
    };
    expect(at(body)).toMatch(/display:\s*grid/);
    expect(at(`${body} > *`)).toMatch(/grid-area:\s*1\s*\/\s*1/);
    const title = at(`${body} > .home-task-title`);
    expect(title).toMatch(/align-items:\s*flex-start/);
    expect(title).toMatch(/line-height:\s*1\.25/);
    expect(title).not.toMatch(/min-block-size/);
    const meta = at(`${body} > .t-meta`);
    expect(meta).toMatch(/align-self:\s*end/);
    expect(meta).toMatch(/flex-wrap:\s*nowrap/);
    expect(meta).toMatch(/line-height:\s*1\.25/);
    expect(meta).toMatch(/pointer-events:\s*none/);
    expect(css).not.toMatch(/\.home-task-title::(after|before)/);
  });

  // V3-04 round 3: on that one line the chips do not shrink into each other («مجدولة 16:00» and a long goal title
  // drew over one another at 390); they keep their width and the last one is cut with an ellipsis
  it('compact: the chips of a task line keep their width, and the last one is cut with an ellipsis', () => {
    const meta = ".home-board[data-compact='true'] .home-task:not(.home-task-milestone) .t-body:has(> .t-meta:not(:empty)) > .t-meta";
    const at = (selector: string): string => {
      const where = css.indexOf(`${selector} {`);
      expect(where, `${selector} is a rule of its own`).toBeGreaterThan(-1);
      expect(enclosing(css, where)).toEqual(['@media (width < 640px)']);
      return ruleBody(selector);
    };
    expect(at(`${meta} > .chip`)).toMatch(/flex-shrink:\s*0/);
    const last = at(`${meta} > .chip:last-child`);
    expect(last).toMatch(/display:\s*block/);
    expect(last).toMatch(/flex-shrink:\s*1/);
    expect(last).toMatch(/min-inline-size:\s*0/);
    expect(last).toMatch(/overflow:\s*hidden/);
    expect(last).toMatch(/text-overflow:\s*ellipsis/);
  });

  it('the «عرض الكل» links are 44 px in both directions, whatever their word is', () => {
    expect(ruleBody('.home-more')).toMatch(/min-block-size:\s*var\(--hit\)/);
    expect(ruleBody('.home-more')).toMatch(/min-inline-size:\s*var\(--hit\)/);
  });

  // V3-13 (review 2 of PR 220): in the two columns of the habits card a row with no note took the height of its neighbour
  // with a note (86px, 105.5px at 1440; the cap is 72): each row keeps its own height at the top of its grid row.
  it('a habit row in the two columns keeps its own height, not its neighbour\'s', () => {
    const at = css.indexOf('.home-habits .habit-list');
    expect(enclosing(css, at + 1)).toContain('@container (min-width: 640px)');
    expect(ruleBody('.home-habits .habit-list')).toMatch(/align-items:\s*start/);
  });
});
