// The keyboard and the pointer on the roadmap's goals: every goal is a Tab stop (D-171: Tab, Enter, Space and Esc
// are the keys; no arrow, Home, End or Page key is bound, and none pans the axis), and a goal reached by Tab is brought
// out from under the column of names, so Tab alone walks the whole plot (WCAG 2.1.1). Enter or a plain click opens a
// goal in this tab; a click with a modifier is the browser's (a new tab, a new window). A goal a pointer presses is not
// brought out, so the panel never slides away under the pointer between its press and its release.

import type { RefObject, TargetedFocusEvent, TargetedKeyboardEvent, TargetedMouseEvent } from 'preact';
import { useLocation } from 'preact-iso';
import { useRef } from 'preact/hooks';

import { reveal } from './scroll';

/** A click that opens a goal in this tab: the main button, no modifier. */
const plainClick = (event: TargetedMouseEvent<Element>): boolean => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

export interface GoalNavigation {
  onFocus: (event: TargetedFocusEvent<Element>) => void;
  onKeyDown: (event: TargetedKeyboardEvent<Element>, href: string) => void;
  onClick: (event: TargetedMouseEvent<Element>, href: string) => void;
  /** On the panel: a pointer is pressed, and released. */
  onPointerDown: () => void;
  onPointerUp: () => void;
}

/** The navigation of the goals drawn as `[data-goal]` links in `panel`, beside the column `side`. */
export function useGoalNavigation(panel: RefObject<HTMLElement | null>, side: RefObject<HTMLElement | null>): GoalNavigation {
  const location = useLocation();
  const pressed = useRef(false);

  const onKeyDown = (event: TargetedKeyboardEvent<Element>, href: string): void => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    location.route(href);
  };

  const onClick = (event: TargetedMouseEvent<Element>, href: string): void => {
    if (!plainClick(event)) return;
    event.preventDefault();
    location.route(href);
  };

  const onFocus = (event: TargetedFocusEvent<Element>): void => {
    // a press focuses once: the flag is spent here, so a release outside the panel cannot leave it set
    const byPointer = pressed.current;
    pressed.current = false;
    if (panel.current && !byPointer) reveal(panel.current, side.current, event.currentTarget);
  };

  return {
    onFocus,
    onKeyDown,
    onClick,
    onPointerDown: () => (pressed.current = true),
    onPointerUp: () => (pressed.current = false),
  };
}
