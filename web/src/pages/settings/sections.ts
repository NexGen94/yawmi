// The sections of the settings page that can be opened by a link: `/settings?section=<SectionId>`.
// Each one is a card whose element id is `sectionAnchor(id)`.

export type SectionId =
  | 'profile'
  | 'notifications'
  | 'nudges'
  | 'day-reminders'
  | 'rest-day'
  | 'weekly-review'
  | 'display'
  | 'calendar'
  | 'targets'
  | 'ai'
  | 'ai-style'
  | 'session'
  | 'privacy';

/** Every section, in the order of the page. */
export const SECTION_IDS: readonly SectionId[] = [
  'profile',
  'notifications',
  'nudges',
  'day-reminders',
  'rest-day',
  'weekly-review',
  'display',
  'calendar',
  'targets',
  'ai',
  'ai-style',
  'session',
  'privacy',
];

/** The section a `?section=` names, or null when there is none or it is not one of ours. */
export function sectionFromQuery(search: string): SectionId | null {
  const value = new URLSearchParams(search).get('section');
  return SECTION_IDS.find((id) => id === value) ?? null;
}

/** The element id of the card of a section. */
export const sectionAnchor = (id: SectionId): string => `settings-${id}`;
