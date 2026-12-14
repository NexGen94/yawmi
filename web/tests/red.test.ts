import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { shortName, src, sourceFiles } from './copy/words';

// Red has one meaning: an error or a failure that needs an action (controller ruling, Task 24).
// A saved copy and a missing connection are states, not failures: they are drawn
// in the blue-pale badge with --c-ink-2 text. A habit or a milestone behind its pace, and a day without
// a log, are states too (W18 L2, H4: «a habit behind its pace is never red», tokens.css): they are drawn
// neutral, by shape and word, and a refused save or a refused code is an error.

const tsx = sourceFiles().filter((f) => f.endsWith('.tsx'));

/** Every stylesheet of `src`. */
function cssFiles(dir: string = src): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return cssFiles(full);
    return name.endsWith('.css') ? [full] : [];
  });
}

describe('red is for failures and what needs attention, never for a state', () => {
  it('the files of the edit fields and the offline notes use no signal tone', () => {
    for (const file of ['pages/goals/EditField.tsx', 'shell/ConnectionStatus.tsx', 'settings/saving.tsx']) {
      const code = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
      expect(code, file).not.toMatch(/tone="signal"|c-signal|badge-signal/);
    }
  });

  it('the pair notice has no red in its stylesheet, and the pair error keeps it', () => {
    const css = readFileSync(new URL('../src/pages/pair/pair.css', import.meta.url), 'utf8');
    const notice = /\.pair-notice\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(notice).toContain('--c-ink-2');
    expect(notice).not.toContain('signal');
    expect(/\.pair-error-text\s*\{([^}]*)\}/.exec(css)?.[1]).toContain('--c-signal-ink');
  });

  it('lateness and pace are drawn with the neutral late tone, at each place that names them', () => {
    const uses = tsx.filter((f) => /tone="late"|tone=\{[^}]*'late'/.test(readFileSync(f, 'utf8'))).map(shortName).sort();
    expect(uses).toEqual([
      'habits/HabitRow.tsx',
      'pages/goals/DueReport.tsx',
      'pages/goals/GoalsTable.tsx',
      'pages/goals/MilestoneList.tsx',
      'pages/goals/OutcomeTree.tsx',
      'pages/goals/detail.tsx',
      'pages/habits/detail.tsx',
      // V2-P5: a late task in the planning step of the morning and in the open tasks of the evening
      'pages/day/OpenTasks.tsx',
      'pages/day/PlanStep.tsx',
    ].sort());
  });

  it('there is no signal badge: nothing in the source asks for tone="signal" or draws badge-signal', () => {
    const offenders = sourceFiles()
      .concat(cssFiles())
      .filter((f) => /tone="signal"|tone=\{[^}]*'signal'|badge-signal/.test(readFileSync(f, 'utf8')))
      .map(shortName);
    expect(offenders).toEqual([]);
  });

  it('--c-signal paints an error and nothing else: every rule that reads it is named for an error, a refusal, an invalid field or the notice of a refused sync', () => {
    const offenders: string[] = [];
    for (const file of cssFiles()) {
      const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!/var\(--c-signal/.test(body ?? '')) continue;
        const names = (selector ?? '').trim();
        if (!/error|refused|invalid|sync-alert/.test(names)) offenders.push(`${shortName(file)}: ${names.replace(/\s+/g, ' ')}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('a day without a log is drawn as a neutral outline: no red stroke and no cross in the grid of days', () => {
    const css = readFileSync(new URL('../src/styles/components.css', import.meta.url), 'utf8');
    const missed = /\.heat-missed[^{]*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(missed).toContain('--c-ink-2');
    expect(missed).not.toContain('signal');
    expect(readFileSync(new URL('../src/charts/Heatmap.tsx', import.meta.url), 'utf8')).not.toContain('heat-cross');
  });

  it('a day to come is dashed and a day without a log is not: the two outlines differ by more than colour (W18 fix round 3)', () => {
    // Both cells are a bare outline (fill none), so the shape test of the chart cannot tell them
    // apart; the dash is the difference that does not depend on telling blue from grey.
    const css = readFileSync(new URL('../src/styles/components.css', import.meta.url), 'utf8');
    const rule = (name: string): string => new RegExp(`\\.${name}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
    expect(rule('heat-future')).toMatch(/stroke-dasharray:\s*[1-9]/);
    expect(rule('heat-missed')).not.toBe('');
    expect(rule('heat-missed')).not.toContain('stroke-dasharray');
  });
});

describe('the navy fill belongs to the one prominent button (Task 24, design review #3)', () => {
  it('a pressed toggle on the plans list of the focus page is a quiet button with a border, not a navy one', () => {
    const css = readFileSync(new URL('../src/pages/focus/focus.css', import.meta.url), 'utf8');
    const rule = css.split('}').map((b) => b.split('{')).find(([head]) => (head ?? '').includes(".focus-plan .btn[aria-pressed='true']"))?.[1] ?? '';
    expect(rule).not.toBe('');
    expect(rule).not.toContain('background: var(--c-ink)');
    expect(rule).toContain('box-shadow');
  });
});
