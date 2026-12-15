import { h } from 'preact';

import type { Shape } from './icons';

/** The shapes of one icon, imported by name: `import { inbox } from './icons'`. Importing the shape (not
 *  looking it up by a string) is what lets the bundle carry only the icons a screen draws. */
export type IconShape = readonly Shape[];

export interface IconProps {
  icon: IconShape;
  /** Side of the square box in px. 20 unless the place needs a smaller or a larger icon. */
  size?: 16 | 20 | 24;
  class?: string;
  /** What the icon says, when it stands alone (an icon-only control names itself on the control,
   *  not here). Without it the icon is decoration and is hidden from assistive technology. */
  label?: string;
  /** Mirror the icon under dir="rtl" (class `ic-flip`, index.css). Only the caller knows whether this
   *  use of the icon points at a side: the prototype mirrors `panel` on the expand button and not on
   *  the collapse one. There is no automatic list. */
  flip?: boolean;
}

/** A monochrome line icon of the v3 set: `currentColor` strokes of 1.75, round caps and joins, no
 *  fill. It takes the colour of the text around it. */
export function Icon({ icon, size = 20, class: extra, label, flip = false }: IconProps) {
  const cls = ['ic', flip ? 'ic-flip' : '', extra ?? ''].filter(Boolean).join(' ');
  return (
    <svg
      class={cls}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
      focusable="false"
      {...(label === undefined ? { 'aria-hidden': 'true' } : { role: 'img', 'aria-label': label })}
    >
      {icon.map(([tag, attrs], i) => h(tag, { ...attrs, key: i }))}
    </svg>
  );
}
