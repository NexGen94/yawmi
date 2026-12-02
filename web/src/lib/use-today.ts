import { useEffect, useState } from 'preact/hooks';

import type { Day } from '../domain/types';
import { onDayChange, userToday } from './today';

/** The day of the person (their time zone and the calendar they chose), moving to the next one at
 *  midnight and when the calendar changes, without a reload. The one hook behind every page's day. */
export function useToday(): Day {
  const [day, setDay] = useState<Day>(() => userToday());
  // `day` here is the one of the first render: the subscription brings it up to date if the calendar
  // changed since (see `onDayChange`)
  useEffect(() => onDayChange(setDay, day), []);
  return day;
}
