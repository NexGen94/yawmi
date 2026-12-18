import { useMemo } from 'preact/hooks';

import { api } from '../api/client';
import { unwrap } from '../api/unwrap';
import { useQuery } from '../data/query';
import { dayAtMs, fromOrdinal, toOrdinal } from '../domain/days';
import { useGoals, useToday } from '../goals/data';
import { useHabitsToday } from '../habits/useHabitsToday';
import { eventDayAt, getTimeZone } from '../lib/calendar';
import { fmt } from '../lib/format';
import { useTasks } from '../tasks/useTasks';
import { Icon, type IconShape } from '../ui/Icon';
import { cal, repeat, target, tasks } from '../ui/icons';
import { navLinks } from './nav';
import { matches, split } from './search-text';

// The results of the search (D-172, D-171 clarification: the search is a visible control, no key opens it): the
// pages of the app and the person's own tasks, habits, goals and upcoming appointments, found in what the pages already read
// (the appointments are read here, once, for the next 400 days). This module
// is loaded the first time the field is used (shell/Search.tsx imports it on demand), so the readers of tasks, habits
// and goals stay out of the first load.

interface Hit {
  key: string;
  icon: IconShape;
  title: string;
  meta: string;
  href: string;
}

interface Group {
  id: 'pages' | 'tasks' | 'habits' | 'goals' | 'appointments';
  title: string;
  hits: Hit[];
}

const LIMITS = { pages: 3, tasks: 4, habits: 3, goals: 3, appointments: 3 } as const;

/** The span the server takes at most in one read. */
const APPOINTMENT_SPAN_DAYS = 399;

function Marked({ title, query }: { title: string; query: string }) {
  const parts = split(title, query);
  if (parts === null || parts[1] === '') return <bdi>{title}</bdi>;
  return (
    <bdi>
      {parts[0]}
      <mark>{parts[1]}</mark>
      {parts[2]}
    </bdi>
  );
}

/** The groups that hold something for `query`. Pure over what the readers gave, so it is easy to test. */
/** The day the calendar draws an appointment on: a timed one on the person's own clock, an all-day one on its first day
 *  in the zone it was made in (the same rules as the appointment sheet's fields). */
export function appointmentDay(a: { starts_at: string; tz?: string | null; all_day?: boolean }): string {
  const ms = Date.parse(a.starts_at);
  return a.all_day === true ? eventDayAt(ms, { tz: a.tz }) : dayAtMs(ms, getTimeZone());
}

export function searchGroups(
  query: string,
  data: {
    tasks: readonly { id: string; title: string; done: boolean; archived: boolean }[];
    habits: readonly { code: string; title: string }[];
    goals: readonly { ref: string; title: string }[];
    appointments?: readonly { id: string; title: string; day: string }[];
  },
): Group[] {
  const groups: Group[] = [
    {
      id: 'pages',
      title: 'الصفحات',
      hits: navLinks()
        .filter((l) => matches(l.label, query))
        .slice(0, LIMITS.pages)
        .map((l) => ({ key: `page:${l.href}`, icon: l.icon, title: l.label, meta: 'صفحة', href: l.href })),
    },
    {
      id: 'tasks',
      title: 'المهام',
      hits: data.tasks
        .filter((t) => !t.archived && matches(t.title, query))
        .slice(0, LIMITS.tasks)
        .map((t) => ({ key: `task:${t.id}`, icon: tasks, title: t.title, meta: t.done ? 'منجزة' : 'مهمة', href: `/tasks?task=${encodeURIComponent(t.id)}` })),
    },
    {
      id: 'habits',
      title: 'العادات',
      hits: data.habits
        .filter((h) => matches(h.title, query))
        .slice(0, LIMITS.habits)
        .map((h) => ({ key: `habit:${h.code}`, icon: repeat, title: h.title, meta: 'عادة', href: `/habits/${encodeURIComponent(h.code)}` })),
    },
    {
      id: 'goals',
      title: 'الأهداف',
      hits: data.goals
        .filter((g) => matches(g.title, query))
        .slice(0, LIMITS.goals)
        .map((g) => ({ key: `goal:${g.ref}`, icon: target, title: g.title, meta: 'هدف', href: `/goals/${encodeURIComponent(g.ref)}` })),
    },
    {
      id: 'appointments',
      title: 'المواعيد',
      hits: (data.appointments ?? [])
        .filter((a) => matches(a.title, query))
        .slice(0, LIMITS.appointments)
        .map((a) => ({ key: `appointment:${a.id}`, icon: cal, title: a.title, meta: `موعد · ${fmt.dayShort(a.day)}`, href: `/calendar?view=agenda&day=${a.day}` })),
    },
  ];
  return groups.filter((g) => g.hits.length > 0);
}

/** What `query` finds. `onPick` is called when a result is followed, so the field can close its list. */
export function SearchResults({ query, onPick }: { query: string; onPick(): void }) {
  const tasks = useTasks();
  const habits = useHabitsToday('all');
  const goals = useGoals();
  const today = useToday();
  const appointments = useQuery(`search-appointments:${today}`, () =>
    api
      .GET('/v1/appointments', { params: { query: { from: today, to: fromOrdinal(toOrdinal(today) + APPOINTMENT_SPAN_DAYS), limit: 100 } } })
      .then(unwrap),
  );
  const appointmentItems = useMemo(
    () => (appointments.data?.items ?? []).map((a) => ({ id: a.id, title: a.title, day: appointmentDay(a) })),
    [appointments.data],
  );
  const goalItems = useMemo(
    () =>
      goals.data === undefined
        ? []
        : [
            ...goals.data.outcomes.map((o) => ({ ref: o.code, title: o.title })),
            ...goals.data.cards.map((c) => ({ ref: c.page_id, title: c.title })),
          ],
    [goals.data],
  );
  const habitItems = useMemo(() => habits.items.map((i) => ({ code: i.habit.code, title: i.habit.title_ar })), [habits.items]);
  const groups = useMemo(
    () => searchGroups(query, { tasks: tasks.items, habits: habitItems, goals: goalItems, appointments: appointmentItems }),
    [query, tasks.items, habitItems, goalItems, appointmentItems],
  );
  const reading = tasks.state === 'loading' || habits.state === 'loading' || goals.state === 'loading' || appointments.state === 'loading';

  if (groups.length === 0) {
    return reading ? (
      <div class="pop-empty" role="status">
        <span>جارٍ البحث…</span>
      </div>
    ) : (
      <div class="pop-empty" role="status">
        <b>{`لا نتائج لـ«${query.trim()}»`}</b>
        <span>البحث في الصفحات والمهام والعادات والأهداف والمواعيد القادمة.</span>
      </div>
    );
  }
  return (
    <div class="pop-results">
      {groups.map((group) => (
        <div key={group.id} class="pop-section" role="group" aria-label={group.title}>
          <div class="pop-group" aria-hidden="true">
            {group.title}
          </div>
          {group.hits.map((hit) => (
            <a key={hit.key} class="pop-item" href={hit.href} onClick={onPick}>
              <Icon icon={hit.icon} />
              <span class="pi-t">
                <Marked title={hit.title} query={query} />
              </span>
              <span class="pi-m">{hit.meta}</span>
            </a>
          ))}
        </div>
      ))}
    </div>
  );
}
