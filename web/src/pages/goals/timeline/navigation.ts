// The keyboard and the pointer on the roadmap's goals: one tab stop (roving tabindex), the arrows move between the
// goals in the order of their rows (ArrowDown and the reading direction forward), Home and End jump to the ends,
// Enter or a plain click opens a goal in this tab. A click with a modifier is the browser's (a new tab, a new window).
// Shift with an arrow, and Page Up and Page Down, pan the axis instead, so the whole plot is reachable without a
// pointer (WCAG 2.1.1). A goal reached by Tab or by an arrow is brought out from under the column of names; one a
// pointer presses is not, so the panel never slides away under the pointer between its press and its release.

import type { RefObject, TargetedFocusEvent, TargetedKeyboardEvent, TargetedMouseEvent } from 'preact';
import { useLocation } from 'preact-iso';
import { useRef, useState } from 'preact/hooks';

import { rowStep } from '../../../ui/direction';
import { panBy, reveal } from './scroll';

/** Where goal `index` of `count` moves on `event`, or `null` for a key that does not move it. */
function nextIndex(event: TargetedKeyboardEvent<Element>, index: number, count: number): number | null {
  if (event.key === 'Home') return 0;
  if (event.key === 'End') return count - 1;
  const step = rowStep(event.key, event.currentTarget);
  if (step === 0) return null;
  return Math.min(count - 1, Math.max(0, index + step));
}

/** A click that opens a goal in this tab: the main button, no modifier. */
const plainClick = (event: TargetedMouseEvent<Element>): boolean => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

export interface GoalNavigation {
  /** The goal that holds the tab stop. */
  focused: number;
  onFocus: (event: TargetedFocusEvent<Element>, index: number) => void;
  onKeyDown: (event: TargetedKeyboardEvent<Element>, index: number, href: string) => void;
  onClick: (event: TargetedMouseEvent<Element>, href: string) => void;
  /** On the panel: a pointer is pressed, and released. */
  onPointerDown: () => void;
  onPointerUp: () => void;
}

/** The navigation of `count` goals drawn as `[data-goal]` links in `panel`, beside the column `side`. */
export function useGoalNavigation(panel: RefObject<HTMLElement | null>, side: RefObject<HTMLElement | null>, count: number): GoalNavigation {
  const location = useLocation();
  const [active, setActive] = useState(0);
  const pressed = useRef(false);

  const focusGoal = (index: number): void => {
    setActive(index);
    const el = panel.current?.querySelectorAll<SVGElement>('[data-goal]')[index];
    if (!el || !panel.current) return;
    el.focus(); // onFocus brings it out from under the column
  };

  const onKeyDown = (event: TargetedKeyboardEvent<Element>, index: number, href: string): void => {
    if (panel.current && panBy(panel.current, side.current, event)) {
      event.preventDefault();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      location.route(href);
      return;
    }
    const next = nextIndex(event, index, count);
    if (next === null) return;
    event.preventDefault();
    focusGoal(next);
  };

  const onClick = (event: TargetedMouseEvent<Element>, href: string): void => {
    if (!plainClick(event)) return;
    event.preventDefault();
    location.route(href);
  };

  const onFocus = (event: TargetedFocusEvent<Element>, index: number): void => {
    setActive(index);
    // a press focuses once: the flag is spent here, so a release outside the panel cannot leave it set
    const byPointer = pressed.current;
    pressed.current = false;
    if (panel.current && !byPointer) reveal(panel.current, side.current, event.currentTarget);
  };

  return {
    focused: Math.min(active, Math.max(0, count - 1)),
    onFocus,
    onKeyDown,
    onClick,
    onPointerDown: () => (pressed.current = true),
    onPointerUp: () => (pressed.current = false),
  };
}
