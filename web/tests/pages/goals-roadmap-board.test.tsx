// @vitest-environment happy-dom
// The panel of «الخارطة» and its scrolling (V2-P6, review of PR 184): it opens on today, a goal reached by Tab or by
// the arrows is brought out from under the column of names, the keyboard pans the axis without a pointer (WCAG
// 2.1.1), and a move between the goals does not draw the axis again.
import { fireEvent, render } from '@testing-library/preact';
import type { ComponentChildren } from 'preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { cycles, milestone, outcome, type GoalsOut } from '../helpers/goals-fixtures';

const spies = vi.hoisted(() => ({ centre: vi.fn(), reveal: vi.fn(), axisRenders: 0 }));

vi.mock('../../src/pages/goals/timeline/scroll', async (original) => ({
  ...(await original<typeof import('../../src/pages/goals/timeline/scroll')>()),
  centre: spies.centre,
  reveal: spies.reveal,
}));

vi.mock('../../src/pages/goals/timeline/parts', async (original) => {
  const parts = await original<typeof import('../../src/pages/goals/timeline/parts')>();
  return {
    ...parts,
    RoadmapAxis: (props: Parameters<typeof parts.RoadmapAxis>[0]) => {
      spies.axisRenders += 1;
      return parts.RoadmapAxis(props);
    },
  };
});

const { Roadmap } = await import('../../src/pages/goals/timeline/Roadmap');

const TODAY = '2026-11-10';
const PLAN: GoalsOut = {
  cycles: [cycles()[0]!],
  outcomes: [
    outcome('G-00000001', { title: 'اللياقة', track: 'الصحة', target_date: '2027-06-30' }),
    outcome('G-00000002', { title: 'الترقية', track: 'العمل', target_date: '2027-03-31' }),
  ],
  milestones: [milestone('m-1', 'فحص', { outcome_code: 'G-00000001', due_date: '2026-11-12' })],
  cards: [],
};

function open(url = '/goals?view=timeline', wrap: (child: ComponentChildren) => ComponentChildren = (c) => c) {
  history.replaceState(null, '', url);
  return render(<LocationProvider>{wrap(<Roadmap goals={PLAN} today={TODAY} />)}</LocationProvider>);
}

const bars = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-goal]')];
const board = (): HTMLElement => document.querySelector('.rm-board') as HTMLElement;

/** The board 400 px wide, its column of names 100 px, scrolled to `start`. */
function measure(start = 0): () => number {
  let scroll = start;
  Object.defineProperty(board(), 'scrollLeft', { get: () => scroll, set: (v: number) => (scroll = v), configurable: true });
  Object.defineProperty(board(), 'clientWidth', { get: () => 400, configurable: true });
  Object.defineProperty(document.querySelector('.rm-side') as HTMLElement, 'offsetWidth', { get: () => 100, configurable: true });
  return () => scroll;
}

beforeEach(() => {
  spies.centre.mockClear();
  spies.reveal.mockClear();
  spies.axisRenders = 0;
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('opening on today', () => {
  it('centres the line of today when the board opens, and again on each change of scale', () => {
    open();
    expect(spies.centre).toHaveBeenCalled();
    const [panel, side, line] = spies.centre.mock.calls.at(-1)!;
    expect(panel).toBe(board());
    expect(side).toBe(document.querySelector('.rm-side'));
    expect(line).toBe(document.querySelector('line.rm-today-line'));
    const before = spies.centre.mock.calls.length;
    fireEvent.click(document.querySelector('[role="radio"][aria-checked="false"]') as Element);
    expect(spies.centre.mock.calls.length).toBeGreaterThan(before);
  });
});

describe('a goal reached by the keyboard', () => {
  it('Tab onto a goal brings it out from under the column of names', () => {
    open();
    fireEvent.focus(bars()[0]!);
    expect(spies.reveal).toHaveBeenCalledWith(board(), document.querySelector('.rm-side'), bars()[0]);
  });

  it('a pointer that presses a goal does not scroll the panel under it; the next keyboard focus does', () => {
    open();
    fireEvent.pointerDown(bars()[1]!);
    fireEvent.focus(bars()[1]!);
    expect(spies.reveal).not.toHaveBeenCalled();
    fireEvent.pointerUp(bars()[1]!);
    fireEvent.focus(bars()[0]!);
    expect(spies.reveal).toHaveBeenCalledTimes(1);
    expect(spies.reveal).toHaveBeenCalledWith(board(), document.querySelector('.rm-side'), bars()[0]);
  });

  it('a press released outside the panel does not keep the next keyboard focus from bringing its goal out', () => {
    open();
    fireEvent.pointerDown(bars()[1]!);
    fireEvent.focus(bars()[1]!);
    fireEvent.pointerUp(document.body); // released outside: the panel never hears it
    fireEvent.focus(bars()[0]!);
    expect(spies.reveal).toHaveBeenCalledTimes(1);
  });

  it('an arrow onto the next goal brings that one out, once', () => {
    open();
    bars()[0]!.focus();
    spies.reveal.mockClear();
    fireEvent.keyDown(bars()[0]!, { key: 'ArrowDown' });
    expect(spies.reveal).toHaveBeenCalledTimes(1);
    expect(spies.reveal).toHaveBeenCalledWith(board(), document.querySelector('.rm-side'), bars()[1]);
  });
});

describe('panning the axis from the keyboard', () => {
  it('Shift with an arrow moves the plot that way by a fixed step, and the focus stays on its goal', () => {
    open();
    const scroll = measure();
    bars()[0]!.focus();
    fireEvent.keyDown(bars()[0]!, { key: 'ArrowLeft', shiftKey: true });
    expect(scroll()).toBe(-120);
    expect(document.activeElement).toBe(bars()[0]);
    fireEvent.keyDown(bars()[0]!, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(bars()[0]!, { key: 'ArrowRight', shiftKey: true });
    expect(scroll()).toBe(120);
    expect(document.activeElement).toBe(bars()[0]);
  });

  it('Page Down goes on in time (to the left, right to left) by the part of the panel in sight, Page Up back', () => {
    open();
    const scroll = measure();
    bars()[0]!.focus();
    fireEvent.keyDown(bars()[0]!, { key: 'PageDown' });
    // 400 wide, 100 of names, a margin of 16 at each side: 268
    expect(scroll()).toBe(-268);
    fireEvent.keyDown(bars()[0]!, { key: 'PageUp' });
    expect(scroll()).toBe(0);
    expect(document.activeElement).toBe(bars()[0]);
  });

  it('in a left-to-right page Page Down goes to the right', () => {
    open('/goals?view=timeline', (child) => <div dir="ltr">{child}</div>);
    const scroll = measure();
    bars()[0]!.focus();
    fireEvent.keyDown(bars()[0]!, { key: 'PageDown' });
    expect(scroll()).toBe(268);
  });
});

describe('the axis', () => {
  it('is not drawn again when the focus moves between the goals', () => {
    open();
    const drawn = spies.axisRenders;
    expect(drawn).toBeGreaterThan(0);
    bars()[0]!.focus();
    fireEvent.keyDown(bars()[0]!, { key: 'ArrowDown' });
    fireEvent.keyDown(bars()[1]!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(bars()[0]);
    expect(spies.axisRenders).toBe(drawn);
  });
});
