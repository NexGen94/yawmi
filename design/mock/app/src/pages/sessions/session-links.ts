/* The habits a session page logs, and that page's start link (one small action on the habit's row,
   ui/HabitRow `extraAction`). One map, owned by the sessions group, so other pages name no habit code.
   Only the meditation for now (the meditation brief: «a start link to `meditate`»); the breathing and
   focus habits keep their «+n» on the row. */
import type { IconName } from '@/data/mock'
import { MEDITATE_HABIT } from './meditate-extra'

export interface SessionStart { to: string; label: string; icon: IconName }
export const SESSION_START_OF: Record<string, SessionStart | undefined> = {
  [MEDITATE_HABIT]: { to: 'meditate', label: 'بدء جلسة تأمل', icon: 'play' },
}
