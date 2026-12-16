import { useLocation } from 'preact-iso';
import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';

import { useSyncFavorites } from '../../data/favorites';
import { type GoalTable, TABLES } from '../../goals/columns';
import { useGoalColumns } from '../../goals/columnsData';
import { isEmptyLocal, useOnline, useToday } from '../../goals/data';
import { activeCards, activeOutcomes } from '../../goals/active';
import { useEditableGoals } from '../../goals/editable';
import { resolveGoal, titleOf } from '../../goals/target';
import type { GoalsOut } from '../../goals/types';
import { Icon } from '../../ui/Icon';
import { compass, plus } from '../../ui/icons';
import { Disclosure } from '../../ui/Disclosure';
import { fmt } from '../../lib/format';
import { Segmented } from '../../ui/Segmented';
import { Skeleton } from '../../ui/Skeleton';
import { StateFrame } from '../../ui/StateFrame';
import { CycleCard } from './CycleCard';
import { DomainCards } from '../../goals/DomainCards';
import { DueReport } from './DueReport';
import { GoalsEmpty } from './GoalsEmpty';
import { GoalsTable } from './GoalsTable';
import { Horizons } from './Horizons';
import { type NewGoalKind, NewGoalDialog } from './NewGoalDialog';
import { OutcomeTree } from './OutcomeTree';
import { Roadmap } from './timeline/Roadmap';
import './goals.css';

type View = 'tree' | 'table' | 'due' | 'timeline' | 'horizons';

const VIEWS: readonly { value: View; label: string }[] = [
  { value: 'tree', label: 'الشجرة' },
  { value: 'table', label: 'الجدول' },
  { value: 'due', label: 'الأقرب استحقاقاً' },
  { value: 'timeline', label: 'الخارطة' },
  { value: 'horizons', label: 'الآفاق' },
];

const parseView = (raw: string | undefined): View => VIEWS.find((v) => v.value === raw)?.value ?? 'tree';
const parseTable = (raw: string | undefined): GoalTable => TABLES.find((t) => t === raw) ?? 'milestones';

function GoalsSkeleton() {
  return (
    <div class="goals-skeleton">
      <Skeleton blockSize="96px" />
      <div class="domain-grid">
        <Skeleton blockSize="180px" />
        <Skeleton blockSize="180px" />
        <Skeleton blockSize="180px" />
        <Skeleton blockSize="180px" />
      </div>
      <Skeleton blockSize="var(--hit)" inlineSize="min(100%, 420px)" />
      <Skeleton blockSize="240px" />
    </div>
  );
}

/** The plan narrowed to what is still on (`?active=1`, D-162): the big goals and cards not over, and the open
 *  milestones. A goal past its date is still on and stays, with its «تجاوز موعده». */
function onlyActive(plan: GoalsOut): GoalsOut {
  return { ...plan, outcomes: activeOutcomes(plan.outcomes), cards: activeCards(plan.cards), milestones: plan.milestones.filter((m) => !m.done) };
}

const NEW_ITEMS: readonly { kind: NewGoalKind; label: string }[] = [
  { kind: 'outcome', label: 'هدف كبير جديد' },
  { kind: 'card', label: 'بطاقة جديدة' },
  { kind: 'milestone', label: 'محطة جديدة' },
];

/** «جديد»: a button that shows a short list of what can be made (a disclosure, not a menu: Tab moves through the
 *  three, Enter or Space picks one, Escape closes the list and gives the focus back to the button). */
function NewMenu({ onPick }: { onPick(kind: NewGoalKind): void }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent): void => {
      if (box.current !== null && !box.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  const close = (): void => {
    setOpen(false);
    toggle.current?.focus();
  };
  return (
    <div
      class="goals-new"
      ref={box}
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.stopPropagation();
          close();
        }
      }}
    >
      <button
        ref={toggle}
        type="button"
        class="btn btn-primary"
        aria-expanded={open ? 'true' : 'false'}
        aria-controls={listId}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon icon={plus} size={16} />
        جديد
      </button>
      <ul id={listId} class="goals-new-list" hidden={!open}>
        {open &&
          NEW_ITEMS.map((item) => (
            <li key={item.kind}>
              <button
                type="button"
                class="goals-new-item"
                aria-haspopup="dialog"
                onClick={() => {
                  // the item leaves with the list: the dialog gives the focus back to «جديد» when it closes
                  toggle.current?.focus();
                  setOpen(false);
                  onPick(item.kind);
                }}
              >
                {item.label}
              </button>
            </li>
          ))}
      </ul>
    </div>
  );
}

export default function GoalsPage() {
  const goals = useEditableGoals();
  const [creating, setCreating] = useState<NewGoalKind | null>(null);
  const location = useLocation();
  const today = useToday();
  const online = useOnline();
  const columns = useGoalColumns();
  const view = parseView(location.query?.view);
  const table = parseTable(location.query?.table);
  const active = location.query?.active === '1';
  const plan = goals.data;
  const data = plan === undefined ? undefined : active ? onlyActive(plan) : plan;
  const activeCount = plan === undefined ? 0 : activeOutcomes(plan.outcomes).length + activeCards(plan.cards).length;
  // The goals starred in the side panel follow the plan this page holds: one that is no longer in it leaves
  // them, a renamed one is renamed there. Only on a fresh reading (not a saved copy). A goal's status is free
  // text of the plan with no closed value, so the status never removes a favorite.
  const liveGoals = useMemo(() => {
    if (plan === undefined || goals.state !== 'ready' || goals.stale) return null;
    return (ref: string): string | undefined => {
      const target = resolveGoal(plan, ref);
      return target === undefined ? undefined : titleOf(target);
    };
  }, [plan, goals.state, goals.stale]);
  useSyncFavorites('goal', liveGoals);

  const choose = (next: { view?: View; table?: GoalTable; active?: boolean }): void => {
    const query = new URLSearchParams({ view: next.view ?? view });
    if ((next.view ?? view) === 'table') query.set('table', next.table ?? table);
    if (next.active ?? active) query.set('active', '1');
    location.route(`/goals?${query.toString()}`, true);
  };

  return (
    <>
      <div class="goals-head">
        <h1>الأهداف</h1>
        <div class="goals-create">
          <a class="btn btn-quiet" href="/mission">
            <Icon icon={compass} size={16} />
            رسالتي ورؤيتي
          </a>
          {plan !== undefined && <NewMenu onPick={setCreating} />}
        </div>
      </div>
      <StateFrame
        state={goals.state}
        stale={goals.stale}
        empty={plan !== undefined && isEmptyLocal(plan)}
        emptyText="لا أهداف مضافة بعد"
        emptyAction={<GoalsEmpty />}
        onRetry={goals.reload}
        skeleton={<GoalsSkeleton />}
      >
        {data !== undefined && (
          <div class="goals-body">
            {/* The five views wrap onto more rows on a phone: nothing in the switch scrolls. */}
            <div class="goals-switch">
              <Segmented label="العرض" options={VIEWS} value={view} onChange={(value) => choose({ view: value })} />
              <button type="button" class="chip" aria-pressed={active ? 'true' : 'false'} onClick={() => choose({ active: !active })}>
                {`الجارية (${fmt.num(activeCount)})`}
              </button>
            </div>
            <CycleCard goals={data} today={today} />
            {data.outcomes.length > 0 && (
              <div class="goals-strip">
                <Disclosure summary={`الأهداف الكبيرة: ${fmt.num(data.outcomes.length)}`}>
                  <DomainCards outcomes={data.outcomes} measure="aggregate" />
                </Disclosure>
              </div>
            )}
            <div class="goals-view">
              {view === 'tree' && <OutcomeTree goals={data} today={today} />}
              {view === 'table' && (
                <GoalsTable
                  goals={data}
                  table={table}
                  columns={columns.columns[table]}
                  online={online}
                  columnsKnown={columns.known}
                  columnsLoading={columns.loading}
                  onTable={(next) => choose({ view: 'table', table: next })}
                  onSaveColumns={(keys) => columns.save(table, keys)}
                />
              )}
              {view === 'due' && (
                <DueReport
                  milestones={data.milestones}
                  today={today}
                  titles={new Map(data.outcomes.map((o) => [o.code, o.title]))}
                  online={online}
                  onChanged={goals.replaceMilestone}
                />
              )}
              {view === 'timeline' && <Roadmap goals={data} today={today} />}
              {view === 'horizons' && <Horizons goals={data} today={today} />}
            </div>
          </div>
        )}
      </StateFrame>
      <NewGoalDialog
        kind={creating}
        outcomes={plan?.outcomes ?? []}
        online={online}
        onClose={() => setCreating(null)}
        onCreated={goals.refetch}
      />
    </>
  );
}
