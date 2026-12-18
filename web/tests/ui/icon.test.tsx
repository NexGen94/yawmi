// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/preact';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { Icon } from '../../src/ui/Icon';
import * as FIRST_SHAPES from '../../src/ui/icons';
import * as PAGE_SHAPES from '../../src/ui/page-icons';
import { ICON_NAMES, ICONS, type IconName } from '../../src/ui/icon-set';

// The set is split in two modules for the first-load budget (ui/page-icons.ts): together they are the 96, each name once.
const SHAPES = { ...FIRST_SHAPES, ...PAGE_SHAPES };

// V3-01: the 96 line icons of the approved prototype (design/prototype-v3, D-172), drawn by one
// component: a 24-grid box, no fill, currentColor strokes of 1.75, round caps and joins.

// The names of the prototype's sprite, in its order. Typed here on purpose: the prototype is not part
// of this repository, so the list is the pin that a name cannot go missing or be renamed unseen.
const PROTOTYPE_NAMES = [
  'mark', 'spark', 'home', 'sun', 'moon', 'cal', 'week', 'tasks', 'repeat', 'target', 'chart', 'timer',
  'wind', 'search', 'settings', 'sliders', 'plus', 'check', 'clock', 'flag', 'more', 'x', 'fwd', 'down',
  'star', 'book', 'feet', 'drop', 'lang', 'activity', 'heart', 'smile', 'phone', 'monitor', 'bed', 'pin',
  'video', 'users', 'listplus', 'calplus', 'ccheck', 'panel', 'pen', 'edit', 'history', 'max', 'up', 'lock',
  'undo', 'play', 'leaf', 'square', 'circle', 'shield', 'ext', 'cloud', 'hourglass', 'back', 'face1', 'face2',
  'face3', 'face4', 'face5', 'award', 'volume', 'pause', 'grip', 'min', 'bell', 'wifioff', 'msg', 'list',
  'map', 'tree', 'compass', 'eye', 'eyeoff', 'sunrise', 'user', 'inbox', 'filter', 'send', 'copy', 'refresh',
  'grid', 'coffee', 'brief', 'cap', 'download', 'logout', 'info', 'quote', 'trend', 'sparkles', 'archive', 'hash',
] as const;

const styles = resolve(import.meta.dirname, '..', '..', 'src', 'styles');

afterEach(cleanup);

function draw(name: IconName, props: { size?: 16 | 20 | 24; class?: string; label?: string; flip?: boolean } = {}): SVGSVGElement {
  const { container } = render(<Icon icon={ICONS[name]} {...props} />);
  const svg = container.querySelector('svg');
  if (!svg) throw new Error(`${name}: no <svg>`);
  return svg;
}

describe('the icon set', () => {
  it('every shape exported by icons.ts is in the registry, and the other way round: a new icon cannot go untested', () => {
    expect(Object.keys(SHAPES).sort()).toEqual([...ICON_NAMES].sort());
    expect(Object.keys(FIRST_SHAPES).filter((name) => name in PAGE_SHAPES), 'a name in both modules').toEqual([]);
  });

  it('has exactly the 96 names of the prototype, in its order', () => {
    expect(PROTOTYPE_NAMES).toHaveLength(96);
    expect(new Set(PROTOTYPE_NAMES).size).toBe(96);
    expect([...ICON_NAMES]).toEqual([...PROTOTYPE_NAMES]);
  });

  it('draws every icon with at least one shape, and no shape names a colour but currentColor', () => {
    for (const name of ICON_NAMES) {
      expect(ICONS[name].length, name).toBeGreaterThan(0);
      for (const [, attrs] of ICONS[name]) {
        for (const key of ['fill', 'stroke'] as const) {
          const value = attrs[key];
          if (value !== undefined) expect(['none', 'currentColor'], `${name} ${key}`).toContain(value);
        }
      }
    }
  });
});

describe('<Icon>', () => {
  it.each(PROTOTYPE_NAMES)('%s is an <svg> on the 24 grid, stroke 1.75, no fill colour, with shapes inside', (name) => {
    const svg = draw(name);
    expect(svg.tagName.toLowerCase()).toBe('svg');
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(svg.getAttribute('stroke-width')).toBe('1.75');
    expect(svg.getAttribute('stroke')).toBe('currentColor');
    expect(svg.getAttribute('stroke-linecap')).toBe('round');
    expect(svg.getAttribute('stroke-linejoin')).toBe('round');
    expect(svg.getAttribute('fill')).toBe('none');
    expect(svg.children.length).toBeGreaterThan(0);
    for (const shape of Array.from(svg.children)) {
      const fill = shape.getAttribute('fill');
      if (fill !== null) expect(['none', 'currentColor']).toContain(fill);
    }
  });

  it('is decoration by default: hidden from assistive technology, not focusable', () => {
    const svg = draw('home');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('role')).toBeNull();
    expect(svg.getAttribute('aria-label')).toBeNull();
    expect(svg.getAttribute('focusable')).toBe('false');
  });

  it('with a label it is an image of that name, and no longer hidden', () => {
    const svg = draw('check', { label: 'تم' });
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.getAttribute('aria-label')).toBe('تم');
    expect(svg.getAttribute('aria-hidden')).toBeNull();
  });

  it('is 20 px unless asked for 16 or 24, and takes an extra class', () => {
    expect([svgSize(draw('sun')), svgSize(draw('sun', { size: 16 })), svgSize(draw('sun', { size: 24 }))]).toEqual(['20x20', '16x16', '24x24']);
    expect(draw('sun', { class: 'muted' }).getAttribute('class')).toBe('ic muted');
  });

  it('keeps the two brand marks as the prototype draws them (a 2.25 ring, a filled dot)', () => {
    const [ring, dot] = Array.from(draw('mark').children);
    expect(ring?.getAttribute('stroke-width')).toBe('2.25');
    expect(dot?.getAttribute('fill')).toBe('currentColor');
    expect(dot?.getAttribute('stroke')).toBe('none');
  });
});

describe('mirroring in right-to-left', () => {
  it('is the caller\'s choice: no icon mirrors by itself, flip does (the prototype mirrors panel on expand only)', () => {
    for (const name of ICON_NAMES) expect(draw(name).getAttribute('class'), name).toBe('ic');
    expect(draw('panel').getAttribute('class')).toBe('ic'); // the collapse button
    expect(draw('panel', { flip: true }).getAttribute('class')).toBe('ic ic-flip'); // the expand button
    expect(draw('panel', { flip: true, class: 'muted' }).getAttribute('class')).toBe('ic ic-flip muted');
    expect(draw('fwd').getAttribute('class')).toBe('ic');
    expect(draw('back').getAttribute('class')).toBe('ic');
  });

  it('index.css mirrors .ic-flip under dir="rtl"', () => {
    const index = readFileSync(join(styles, 'index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(index).toMatch(/\[dir="rtl"\]\s+\.ic-flip\s*\{\s*transform:\s*scaleX\(-1\);\s*\}/);
  });
});

function svgSize(svg: SVGSVGElement): string {
  return `${svg.getAttribute('width')}x${svg.getAttribute('height')}`;
}

// V3-03 review: the first load carries only the shapes a screen imports. The registry (all 96, in order) is for
// tests; a source file that imported it, or the whole of './icons' as a namespace, would put 96 icons back in the
// entry chunk (+4.5 kB gzip).
describe('the first-load budget', () => {
  it('no source file imports the whole set: icon-set stays test-only, and ./icons is imported by name', () => {
    const src = resolve(import.meta.dirname, '..', '..', 'src');
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (/\.tsx?$/.test(entry.name)) files.push(path);
      }
    };
    walk(src);
    const offenders = files.filter((file) => {
      const text = readFileSync(file, 'utf8');
      return /icon-set['"]/.test(text) || /import\s+\*\s+as\s+\w+\s+from\s+['"][^'"]*\/(?:page-)?icons['"]/.test(text);
    });
    // icon-set.ts itself reads the namespace: that is its job, and nothing in src imports icon-set.
    expect(offenders.map((f) => f.replace(src, '')).filter((f) => !f.endsWith('icon-set.ts'))).toEqual([]);
  });
});
