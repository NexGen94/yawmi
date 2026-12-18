// The domains a big goal may name (`OutcomeIn.domain`, V3-07): the choice of the new-goal dialog and the columns of
// «ما يخدم الرؤية». The wording is the product's, not the person's. (`domains.ts` is another thing: the domain
// cards of the plan.)

import type { OutcomeIn } from './types';

export type Domain = NonNullable<OutcomeIn['domain']>;

/** The domains, in the order they are offered; none is the default. */
export const DOMAINS: readonly { value: Domain; label: string }[] = [
  { value: 'career', label: 'العمل والتطور المهني' },
  { value: 'health', label: 'الصحة' },
  { value: 'mind', label: 'النفس والذهن' },
  { value: 'science', label: 'العلم والتعلّم' },
];

/** The track a big goal made in the app is stored with (`api/yawmi/goals/local_store.py`): it names no category. */
export const CUSTOM_TRACK = 'مخصص';

/** The name of the category a big goal belongs to: its domain's label when it has one, else its own track (the
 *  plan's), else none (`''`). */
export function categoryOf(goal: { domain?: string | null; track: string }): string {
  const domain = DOMAINS.find((d) => d.value === goal.domain);
  if (domain !== undefined) return domain.label;
  const track = goal.track.trim();
  return track === CUSTOM_TRACK ? '' : track;
}
