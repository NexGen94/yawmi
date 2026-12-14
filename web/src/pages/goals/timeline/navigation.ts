// The keyboard and the pointer on the roadmap's goals: one tab stop (roving tabindex), the arrows move between the
// goals in the order of their rows (ArrowDown and the reading direction forward), Home and End jump to the ends,
// Enter or a plain click opens a goal in this tab. A click with a modifier is the browser's (a new tab, a new window).

import type { RefObject, TargetedKeyboardEvent, TargetedMouseEvent } from 'preact';
import { useLocation } from 'preact-iso';
import { useState } from 'preact/hooks';

import { rowStep } from '../../../ui/direction';
import { reveal } from './scroll';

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
  onFocus: (index: number) => void;
  onKeyDown: (event: TargetedKeyboardEvent<Element>, index: number, href: string) => void;
  onClick: (event: TargetedMouseEvent<Element>, href: string) => void;
}

/** The navigation of `count` goals drawn as `[data-goal]` links in `panel`, beside the column `side`. */
export function useGoalNavigation(panel: RefObject<HTMLElement | null>, side: RefObject<HTMLElement | null>, count: number): GoalNavigation {
  const location = useLocation();
  const [active, setActive] = useState(0);

  const focusGoal = (index: number): void => {
    setActive(index);
    const el = panel.current?.querySelectorAll<SVGElement>('[data-goal]')[index];
    if (!el || !panel.current) return;
    el.focus();
    reveal(panel.current, side.current, el);
  };

  const onKeyDown = (event: TargetedKeyboardEvent<Element>, index: number, href: string): void => {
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

  return { focused: Math.min(active, Math.max(0, count - 1)), onFocus: setActive, onKeyDown, onClick };
}
