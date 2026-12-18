import { useId, useState } from 'preact/hooks';

import { groupsCurrentFirst } from '../../habits/groups';
import { HabitRow } from '../../habits/HabitRow';
import type { HabitGroup, HabitTodayItem } from '../../habits/useHabitsToday';
import { fmt } from '../../lib/format';
import { isDoneToday } from '../../habits/useHabitsToday';

/** Above this many drawn rows the groups that are not «الآن» fold to one line each. */
export const FOLD_ABOVE_ROWS = 9;

export interface DueHabitsProps {
  items: HabitTodayItem[];
  /** The group that is «الآن»: shown first, with the tag. */
  current: HabitGroup;
  /** The strength of each habit by code, for the quiet line under its row. */
  strengths: ReadonlyMap<string, number>;
  /** How many columns the list is drawn in at this width (the page measures it): rows are counted as they are drawn. */
  columns?: 1 | 2;
  /** The compact phone list: one run of rows, no group heads in sight, and so nothing to fold. */
  flat?: boolean;
  /** The groups the person opened. The page holds it, so that a card drawn again (a refetch when the connection
   *  returns, a day change) does not fold them back; without it the card keeps its own. */
  open?: Partial<Record<HabitGroup, boolean>>;
  onOpenChange?(update: (open: Partial<Record<HabitGroup, boolean>>) => Partial<Record<HabitGroup, boolean>>): void;
  onTick(code: string): void;
  onAdd(code: string, step: number): void;
  onUntick(code: string): void;
  onSkip(code: string): void;
}

/** The habits due today in three groups, the current one first with «الآن». When the card would be taller than nine
 *  rows, the other groups fold to a line each (how many are done of how many) that opens in place. A done row stays
 *  where it is, dimmed, and a tap on it takes an unsent log back. A group with no habit is not drawn. */
export function DueHabits({ items, current, strengths, columns = 1, flat = false, open: heldOpen, onOpenChange, onTick, onAdd, onUntick, onSkip }: DueHabitsProps) {
  const titleId = useId();
  const [ownOpen, setOwnOpen] = useState<Partial<Record<HabitGroup, boolean>>>({});
  const open = heldOpen ?? ownOpen;
  const setOpen = onOpenChange ?? setOwnOpen;
  const groups = groupsCurrentFirst(current)
    .map(({ key, title }) => ({ key, title, rows: items.filter((item) => item.group === key) }))
    .filter((group) => group.rows.length > 0);
  const drawnRows = groups.reduce((n, group) => n + Math.ceil(group.rows.length / columns), 0);
  const fold = drawnRows > FOLD_ABOVE_ROWS && !flat;
  return (
    <section class="card due-habits" aria-labelledby={titleId} data-flat={flat ? '' : undefined}>
      <div class="home-card-head">
        <h2 id={titleId} class="card-title">
          العادات المستحقة
        </h2>
        <a class="home-more" href="/habits">
          عرض الكل
        </a>
      </div>
      {groups.map(({ key, title, rows }) => {
        const isCurrent = key === current;
        const expanded = !fold || isCurrent || open[key] === true;
        const listId = `${titleId}-${key}`;
        const doneCount = rows.filter(isDoneToday).length;
        return (
          <section key={key} class="habit-group" data-current={isCurrent ? '' : undefined}>
            {fold && !isCurrent ? (
              <h3 class="group-head group-fold">
                <button
                  type="button"
                  class="group-fold-btn"
                  aria-expanded={expanded ? 'true' : 'false'}
                  aria-controls={listId}
                  onClick={() => setOpen((latest) => ({ ...latest, [key]: !latest[key] }))}
                >
                  <span class="group-title">{title}</span>
                  <span class="group-fold-count">{`${fmt.num(doneCount)} من ${fmt.num(rows.length)}`}</span>
                  <svg class="group-fold-chevron" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" />
                  </svg>
                </button>
              </h3>
            ) : (
              <div class="group-head">
                <h3 class="group-title">{title}</h3>
                {isCurrent && <span class="now-tag">الآن</span>}
                <span class="group-count">{`${fmt.num(doneCount)} من ${fmt.num(rows.length)} مكتملة`}</span>
              </div>
            )}
            {expanded && (
              <ul class="habit-list" id={listId}>
                {rows.map((item) => (
                  <HabitRow
                    key={item.habit.code}
                    item={item}
                    strength={strengths.get(item.habit.code)}
                    celebrate
                    menu
                    onTick={() => onTick(item.habit.code)}
                    onAdd={(step) => onAdd(item.habit.code, step)}
                    onUntick={() => onUntick(item.habit.code)}
                    onSkip={() => onSkip(item.habit.code)}
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </section>
  );
}
