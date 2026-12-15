import { h } from 'preact';

import { FLIP_IN_RTL, ICONS, type IconName } from './icons';

export type { IconName };

export interface IconProps {
  name: IconName;
  /** Side of the square box in px. 20 unless the place needs a smaller or a larger icon. */
  size?: 16 | 20 | 24;
  class?: string;
  /** What the icon says, when it stands alone (an icon-only control names itself on the control,
   *  not here). Without it the icon is decoration and is hidden from assistive technology. */
  label?: string;
}

/** A monochrome line icon of the v3 set: `currentColor` strokes of 1.75, round caps and joins, no
 *  fill. It takes the colour of the text around it. */
export function Icon({ name, size = 20, class: extra, label }: IconProps) {
  const cls = ['ic', FLIP_IN_RTL.has(name) ? 'ic-flip' : '', extra ?? ''].filter(Boolean).join(' ');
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
      {ICONS[name].map(([tag, attrs], i) => h(tag, { ...attrs, key: i }))}
    </svg>
  );
}
