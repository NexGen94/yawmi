// @vitest-environment happy-dom
import { render } from '@testing-library/preact';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { Heatmap } from '../src/charts/Heatmap';
import { PaceBar } from '../src/charts/PaceBar';
import { ProgressBar } from '../src/charts/ProgressBar';
import { Ring } from '../src/charts/Ring';
import { flip, x } from '../src/charts/rtl';
import { Sparkline } from '../src/charts/Sparkline';
import { WeekBars } from '../src/charts/WeekBars';
import { setDigits } from '../src/lib/format';

const ARABIC = /[؀-ۿ]/;

/** Every <text> in the container states its anchor (SVG anchors are physical, not logical), and
 *  every Arabic <text> also states direction="rtl". */
function expectAnchoredText(container: Element): void {
  for (const text of container.querySelectorAll('text')) {
    expect(text.getAttribute('text-anchor'), text.outerHTML).toMatch(/^(start|middle|end)$/);
    if (ARABIC.test(text.textContent ?? '')) expect(text.getAttribute('direction'), text.outerHTML).toBe('rtl');
  }
}

function chart(container: Element): SVGSVGElement {
  const svg = container.querySelector('svg[role="img"]');
  expect(svg, 'a chart is one svg with role="img"').toBeTruthy();
  return svg as SVGSVGElement;
}

const dashOf = (el: Element | null | undefined): number[] =>
  (el?.getAttribute('stroke-dasharray') ?? '').split(/[\s,]+/).map(Number);

describe('rtl.ts', () => {
  it('x() puts index 0 at the inline start, which is the right edge in RTL', () => {
    expect(x(0, 8, 320)).toBeGreaterThan(x(7, 8, 320));
  });

  it('x() returns the centre of each slot, mirrored', () => {
    expect(x(0, 8, 320)).toBe(300);
    expect(x(7, 8, 320)).toBe(20);
    expect(x(0, 1, 100)).toBe(50);
  });

  it('flip() mirrors a horizontal position inside a width', () => {
    expect(flip(0, 320)).toBe(320);
    expect(flip(320, 320)).toBe(0);
    expect(flip(80, 320)).toBe(240);
  });
});

describe('Ring', () => {
  it('draws half the circumference for 0.5, with one Arabic label that carries the number', () => {
    const { container } = render(<Ring value={0.5} label="إنجاز اليوم" />);
    const svg = chart(container);
    const label = svg.getAttribute('aria-label') ?? '';
    expect(label).toContain('إنجاز اليوم');
    expect(label).toContain('50');

    const arc = svg.querySelector('.ring-arc');
    expect(arc).toBeTruthy();
    const circumference = 2 * Math.PI * Number(arc?.getAttribute('r'));
    const [dash, gap] = dashOf(arc);
    expect(dash).toBeCloseTo(circumference / 2, 3);
    expect(gap).toBeGreaterThanOrEqual(circumference / 2);
  });

  it('clamps out-of-range values and shows a dash for a missing one', () => {
    const over = render(<Ring value={1.7} label="أ" />);
    const arc = over.container.querySelector('.ring-arc');
    expect(dashOf(arc)[0]).toBeCloseTo(2 * Math.PI * Number(arc?.getAttribute('r')), 3);
    expect(chart(over.container).getAttribute('aria-label')).toContain('100');
    over.unmount();

    const { container } = render(<Ring value={Number.NaN} label="ب" />);
    expect(chart(container).getAttribute('aria-label')).toBe('ب: —');
    expect(dashOf(container.querySelector('.ring-arc'))[0]).toBe(0);
    expect(container.textContent).not.toContain('NaN');
  });

  it('honours size, keeps small rings readable, and does not round 0.999 to 100%', () => {
    const { container } = render(<Ring value={0.25} label="ج" size={160} />);
    const svg = chart(container);
    expect(svg.getAttribute('width')).toBe('160');
    expect(svg.getAttribute('height')).toBe('160');
    expectAnchoredText(container);

    const mid = render(<Ring value={0.5} label="وسط" size={48} />);
    expect(Number(mid.container.querySelector('.ring-value')?.getAttribute('font-size'))).toBeGreaterThanOrEqual(12);
    mid.unmount();

    const tiny = render(<Ring value={0.5} label="صغير" size={24} />);
    expect(tiny.container.querySelector('.ring-value')).toBeNull();
    expect(chart(tiny.container).getAttribute('aria-label')).toContain('50%');
    tiny.unmount();

    const almost = render(<Ring value={0.999} label="قرب التمام" />);
    expect(almost.container.querySelector('.ring-value')?.textContent).toBe('99%');
    expect(chart(almost.container).getAttribute('aria-label')).toBe('قرب التمام: 99%');
    almost.unmount();
  });

  it('fills from the top towards the inline end (counter-clockwise in RTL), mirrored through rtl.ts', () => {
    const { container } = render(<Ring value={0.5} label="د" />);
    expect(container.querySelector('.ring-arc')?.getAttribute('transform')).toContain('scale(-1');
  });

  it('sets explicit text-anchor and direction="rtl" on <text> even with Arabic-Indic digits', () => {
    setDigits('arab');
    try {
      const { container } = render(
        <>
          <Ring value={0.5} label="إنجاز اليوم" />
          <WeekBars values={[2, 5, 8]} label="آخر الفترات" />
        </>,
      );
      expectAnchoredText(container);
    } finally {
      setDigits('latn');
    }
  });

  it('every chart .tsx mirrors horizontally through x() from rtl.ts only', () => {
    const chartsDir = resolve(import.meta.dirname, '..', 'src', 'charts');
    const chartFiles = readdirSync(chartsDir).filter((f) => f.endsWith('.tsx'));
    expect(chartFiles.length).toBeGreaterThanOrEqual(5);
    for (const file of chartFiles) {
      const source = readFileSync(join(chartsDir, file), 'utf8');
      expect(source, file).toMatch(/import\s*\{\s*x\s*\}\s*from\s*['"]\.\/rtl['"]/);
      expect(source, file).not.toMatch(/\bflip\b/);
    }
  });
});

describe('ProgressBar', () => {
  it('fills from the inline start (the right in RTL) and labels the value in Arabic', () => {
    const { container } = render(<ProgressBar value={0.25} label="تقدّم الفترة" />);
    const svg = chart(container);
    expect(svg.getAttribute('aria-label')).toBe('تقدّم الفترة: 25%');
    const fill = svg.querySelector('.bar-fill');
    expect(fill?.getAttribute('x')).toBe('75%');
    expect(fill?.getAttribute('width')).toBe('25%');
  });

  it('never draws past the track', () => {
    const { container } = render(<ProgressBar value={3} label="أ" />);
    const fill = container.querySelector('.bar-fill');
    expect(fill?.getAttribute('x')).toBe('0%');
    expect(fill?.getAttribute('width')).toBe('100%');
  });

  it('shows a dash for a missing value', () => {
    const { container } = render(<ProgressBar value={Number.NaN} label="أ" />);
    expect(chart(container).getAttribute('aria-label')).toBe('أ: —');
  });
});

describe('PaceBar', () => {
  it('fills from the inline start (the right in RTL) and marks the time gone measured from the same edge', () => {
    const { container } = render(<PaceBar done={0.25} elapsed={0.4} label="الوتيرة" />);
    const svg = chart(container);
    expect(svg.getAttribute('aria-label')).toBe('الوتيرة');
    const fill = svg.querySelector('.bar-fill');
    expect(fill?.getAttribute('x')).toBe('75%');
    expect(fill?.getAttribute('width')).toBe('25%');
    const mark = svg.querySelector('.pace-mark');
    expect(mark?.getAttribute('x1')).toBe('60%');
    expect(mark?.getAttribute('x2')).toBe('60%');
  });

  it('keeps the fill and the mark on the track', () => {
    const { container } = render(<PaceBar done={3} elapsed={-1} label="أ" />);
    expect(container.querySelector('.bar-fill')?.getAttribute('x')).toBe('0%');
    expect(container.querySelector('.bar-fill')?.getAttribute('width')).toBe('100%');
    expect(container.querySelector('.pace-mark')?.getAttribute('x1')).toBe('100%');
  });
});

describe('WeekBars', () => {
  it('draws one bar per value, oldest at the inline start, and names the latest value', () => {
    const values = [1, 2, 3, 4, 5, 6, 7, 3];
    const { container } = render(<WeekBars values={values} label="آخر الفترات" />);
    const svg = chart(container);
    const label = svg.getAttribute('aria-label') ?? '';
    expect(label).toContain('آخر الفترات');
    expect(label).toContain('3');
    expect(label).toContain('7');

    const bars = [...svg.querySelectorAll('.bars-bar')];
    expect(bars).toHaveLength(8);
    const centre = (bar: Element | undefined): number =>
      Number(bar?.getAttribute('x')) + Number(bar?.getAttribute('width')) / 2;
    expect(centre(bars[0])).toBeGreaterThan(centre(bars[7]));
    expect(Number(bars[6]?.getAttribute('height'))).toBeGreaterThan(Number(bars[0]?.getAttribute('height')));
    expectAnchoredText(container);
  });

  it('says there is no data when there are no values', () => {
    const { container } = render(<WeekBars values={[]} label="أ" />);
    expect(chart(container).getAttribute('aria-label')).toBe('أ: لا بيانات بعد');
  });

  it('does not turn NaN or negative values into 0 in its label, says «بلا بيانات» for missing slots, and makes the bar label and aria-label agree on negative latest values', () => {
    const { container } = render(<WeekBars values={[Number.NaN, -3, 5]} label="آخر الفترات" />);
    const svg = chart(container);
    const label = svg.getAttribute('aria-label') ?? '';
    expect(label).not.toContain('الأدنى 0');
    expect(label).toContain('بعض الفترات بلا بيانات');
    expect(label).toContain('مقصوص');
    const bars = [...svg.querySelectorAll('.bars-bar')];
    expect(bars).toHaveLength(2);
    expect(Number(bars[0]?.getAttribute('height'))).toBe(2);

    const negLatest = render(<WeekBars values={[4, 1, -2]} label="صافي" />);
    const negSvg = chart(negLatest.container);
    const negText = negLatest.container.querySelector('.bars-value')?.textContent ?? '';
    expect(negText).toBe('\u200E-2');
    expect(negSvg.getAttribute('aria-label')).toContain(`الأحدث ${negText}`);
    negLatest.unmount();

    const trailingMissing = render(<WeekBars values={[2, 5, Number.NaN]} label="فترة" />);
    expect(chart(trailingMissing.container).getAttribute('aria-label')).toContain('الأحدث لا بيانات');
    expect(trailingMissing.container.textContent).not.toContain('NaN');
    trailingMissing.unmount();
  });

  it('keeps the latest number inside the chart bounds even with 60 bars and a 4-digit value', () => {
    const values = [...Array.from({ length: 59 }, (_, i) => (i % 10) + 1), 1059];
    const { container } = render(<WeekBars values={values} label="ستون" />);
    const text = container.querySelector('.bars-value');
    expect(text?.textContent).toBe('1,059');
    expect(Number(text?.getAttribute('x'))).toBeGreaterThanOrEqual(20);
  });
});

describe('Sparkline', () => {
  it('draws a line from the inline start and names the first and last values', () => {
    const { container } = render(<Sparkline values={[2, 4, 3, 9]} label="المؤشر" />);
    const svg = chart(container);
    const label = svg.getAttribute('aria-label') ?? '';
    expect(label).toContain('المؤشر');
    expect(label).toContain('2');
    expect(label).toContain('9');
    const points = (svg.querySelector('.spark-line')?.getAttribute('points') ?? '').trim().split(/\s+/);
    expect(points).toHaveLength(4);
    const xAt = (i: number): number => Number(points[i]?.split(',')[0]);
    expect(xAt(0)).toBeGreaterThan(xAt(3));
    expectAnchoredText(container);
  });

  it('keeps finite points at their true slot positions when a middle value is NaN', () => {
    const { container } = render(<Sparkline values={[2, Number.NaN, 4, 9]} label="المؤشر" />);
    const svg = chart(container);
    const points = (svg.querySelector('.spark-line')?.getAttribute('points') ?? '').trim().split(/\s+/);
    expect(points).toHaveLength(3);
    const xAt = (i: number): number => Number(points[i]?.split(',')[0]);
    expect(xAt(0)).toBe(x(0, 4, 160));
    expect(xAt(1)).toBe(x(2, 4, 160));
    expect(xAt(2)).toBe(x(3, 4, 160));
  });

  it('says there is no data when there are no values', () => {
    const { container } = render(<Sparkline values={[]} label="أ" />);
    expect(chart(container).getAttribute('aria-label')).toBe('أ: لا بيانات بعد');
  });
});

describe('Heatmap', () => {
  const states = ['done', 'missed', 'skipped', 'off'] as const;
  type State = (typeof states)[number];
  const days = Array.from({ length: 14 }, (_, i) => ({
    day: `2026-11-${String(i + 1).padStart(2, '0')}`,
    state: states[i % 4] as State,
  }));

  /** The shape of a cell with every colour taken away: element names, plus the fill only when it
   *  names a pattern or is absent (an outline against a solid mark). Classes, which carry the colour,
   *  are ignored. */
  function signature(cell: Element): string {
    return [...cell.children]
      .filter((el) => el.tagName.toLowerCase() !== 'title')
      .map((el) => {
        const fill = el.getAttribute('fill') ?? '';
        return el.tagName.toLowerCase() + (fill.startsWith('url(') ? '[pattern]' : fill === 'none' ? '[outline]' : '');
      })
      .join('+');
  }

  it('draws a day without a log as a bare outline: no cross, nothing red', () => {
    const { container } = render(<Heatmap days={days} label="أيام الدورة" />);
    const missed = chart(container).querySelector('[data-state="missed"]');
    expect(missed?.querySelector('rect.heat-missed')?.getAttribute('fill')).toBe('none');
    expect(missed?.querySelector('path')).toBeNull();
    expect(chart(container).querySelector('.heat-cross')).toBeNull();
  });

  it('draws each state with its own shape or pattern, not a colour alone', () => {
    const { container } = render(<Heatmap days={days} label="أيام الدورة" />);
    const byState = new Map<string, Set<string>>();
    for (const cell of chart(container).querySelectorAll('[data-state]')) {
      const state = cell.getAttribute('data-state') ?? '';
      const seen = byState.get(state) ?? new Set<string>();
      seen.add(signature(cell));
      byState.set(state, seen);
    }
    expect([...byState.keys()].sort()).toEqual([...states].sort());
    const sigs = states.map((s) => [...(byState.get(s) ?? [])]);
    for (const sig of sigs) expect(sig).toHaveLength(1);
    expect(new Set(sigs.map((s) => s[0])).size).toBe(4);
  });

  it('has a text key for the four states that draws the same symbols', () => {
    const { container } = render(<Heatmap days={days} label="أيام الدورة" />);
    const key = container.querySelector('.heat-key');
    expect(key).toBeTruthy();
    for (const word of ['منجز', 'لم يُنجز', 'متخطّى', 'غير مجدول']) expect(key?.textContent).toContain(word);
    expect(key?.querySelectorAll('[data-state]')).toHaveLength(4);
  });

  it('counts the states in one Arabic sentence', () => {
    const { container } = render(<Heatmap days={days} label="أيام الدورة" />);
    const label = chart(container).getAttribute('aria-label') ?? '';
    // 14 days cycling the four states: done 4, missed 4, skipped 3, off 3.
    expect(label).toBe('أيام الدورة، 14 يوماً: منجز 4، ولم يُنجز 4، ومتخطّى 3، وغير مجدول 3');
  });

  it('lays the days out as a calendar, the first day at the inline start (the right in RTL)', () => {
    const { container } = render(<Heatmap days={days} label="أ" />);
    const cells = [...chart(container).querySelectorAll('[data-state]')];
    const xOf = (cell: Element | undefined): number => Number(cell?.getAttribute('data-x'));
    const yOf = (cell: Element | undefined): number => Number(cell?.getAttribute('data-y'));
    expect(xOf(cells[0])).toBeGreaterThan(xOf(cells[6]));
    expect(xOf(cells[0])).toBe(xOf(cells[7]));
    expect(yOf(cells[7])).toBeGreaterThan(yOf(cells[0]));
  });

  it('names «لا تسجيل» and «قادم» in the key and the sentence only when a day has them', () => {
    const more = [
      ...days,
      { day: '2026-11-15', state: 'none' as const },
      { day: '2026-11-16', state: 'future' as const },
      { day: '2026-11-17', state: 'future' as const },
    ];
    const { container } = render(<Heatmap days={more} label="أيام الدورة" />);
    const label = chart(container).getAttribute('aria-label') ?? '';
    expect(label).toBe('أيام الدورة، 17 يوماً: منجز 4، ولم يُنجز 4، ومتخطّى 3، وغير مجدول 3، ولا تسجيل 1، وقادم 2');
    const key = container.querySelector('.heat-key');
    expect(key?.textContent).toContain('لا تسجيل');
    expect(key?.textContent).toContain('قادم');
    expect(key?.querySelectorAll('[data-state]')).toHaveLength(6);
  });

  it('draws the two new states with shapes of their own, not a colour alone', () => {
    const { container } = render(
      <Heatmap days={[{ day: '2026-11-01', state: 'none' }, { day: '2026-11-02', state: 'future' }, { day: '2026-11-03', state: 'off' }]} label="أ" />,
    );
    const cells = [...chart(container).querySelectorAll('[data-state]')];
    expect(cells.map((c) => signature(c))).toEqual(['circle[outline]', 'rect[outline]', 'circle']);
    expect(cells[0]?.querySelector('circle')?.getAttribute('fill')).toBe('none');
    expect(cells[0]?.querySelector('circle')?.getAttribute('r')).not.toBe(cells[2]?.querySelector('circle')?.getAttribute('r'));
  });

  it('a day may carry its own words in the tooltip, and a ring when it is today', () => {
    const { container } = render(
      <Heatmap days={[{ day: '2026-11-10', state: 'none', note: 'اليوم: لم يُسجَّل بعد', current: true }]} label="أ" />,
    );
    expect(container.querySelector('title')?.textContent).toContain('اليوم: لم يُسجَّل بعد');
    expect(container.querySelector('.heat-today')).toBeTruthy();
  });

  it('says «لا بيانات بعد» when there are no days', () => {
    const { container } = render(<Heatmap days={[]} label="أيام الدورة" />);
    expect(chart(container).getAttribute('aria-label')).toBe('أيام الدورة: لا بيانات بعد');
  });
});

describe('Ring: one big number per card (Task 24)', () => {
  it('prints its percentage by default, and leaves it out for a card that prints its own, keeping the name', () => {
    const on = render(<Ring value={0.5} label="س" />);
    expect(on.container.querySelector('.ring-value')?.textContent).toBe('50%');
    on.unmount();
    const off = render(<Ring value={0.5} label="س" figure={false} />);
    expect(off.container.querySelector('.ring-value')).toBeNull();
    expect(off.container.querySelector('svg')?.getAttribute('aria-label')).toContain('50%');
  });
});

describe('WeekBars: every slot of the period is drawn (Task 24)', () => {
  it('pads the older slots of a short series with 2 px stubs, so one bar is not alone in a card', () => {
    const { container } = render(<WeekBars values={[100]} label="س" slots={8} />);
    expect(container.querySelectorAll('.bars-bar')).toHaveLength(1);
    expect(container.querySelectorAll('.bars-empty')).toHaveLength(7);
    // the one bar is the latest, at the inline end (the left in RTL): the older slots are to its right
    const stubs = [...container.querySelectorAll('.bars-empty')].map((r) => Number(r.getAttribute('x')));
    const bar = Number(container.querySelector('.bars-bar')?.getAttribute('x'));
    expect(Math.min(...stubs)).toBeGreaterThan(bar);
    // the sentence does not call the padding «missing periods»
    expect(container.querySelector('svg')?.getAttribute('aria-label')).not.toContain('بلا بيانات');
  });

  it('without `slots` draws what it is given, as before', () => {
    const { container } = render(<WeekBars values={[10, 20]} label="س" />);
    expect(container.querySelectorAll('.bars-empty')).toHaveLength(0);
  });
});
