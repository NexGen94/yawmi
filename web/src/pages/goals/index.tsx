import { useLocation } from 'preact-iso';
import { useMemo, useState } from 'preact/hooks';

import { Timeline } from '../../charts/Timeline';
import { useSyncFavorites } from '../../data/favorites';
import { type GoalTable, TABLES } from '../../goals/columns';
import { useGoalColumns } from '../../goals/columnsData';
import { isEmptyLocal, useOnline, useToday } from '../../goals/data';
import { useEditableGoals } from '../../goals/editable';
import { resolveGoal, titleOf } from '../../goals/target';
import { Button } from '../../ui/Button';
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

export default function GoalsPage() {
  // The timeline opens on the plan year that holds today; «الخطة كاملة» shows all five years.
  const [fullPlan, setFullPlan] = useState(false);
  const goals = useEditableGoals();
  const [creating, setCreating] = useState<NewGoalKind | null>(null);
  const location = useLocation();
  const today = useToday();
  const online = useOnline();
  const columns = useGoalColumns();
  const view = parseView(location.query?.view);
  const table = parseTable(location.query?.table);
  const data = goals.data;
  // The goals starred in the side panel follow the plan this page holds: one that is no longer in it leaves
  // them, a renamed one is renamed there. Only on a fresh reading (not a saved copy). A goal's status is free
  // text of the plan with no closed value, so the status never removes a favorite.
  const liveGoals = useMemo(() => {
    if (data === undefined || goals.state !== 'ready' || goals.stale) return null;
    return (ref: string): string | undefined => {
      const target = resolveGoal(data, ref);
      return target === undefined ? undefined : titleOf(target);
    };
  }, [data, goals.state, goals.stale]);
  useSyncFavorites('goal', liveGoals);

  const choose = (next: { view?: View; table?: GoalTable }): void => {
    const query = new URLSearchParams({ view: next.view ?? view });
    if ((next.view ?? view) === 'table') query.set('table', next.table ?? table);
    location.route(`/goals?${query.toString()}`, true);
  };

  return (
    <>
      <div class="goals-head">
        <h1>الأهداف</h1>
        {data !== undefined && (
          <div class="goals-create">
            <Button aria-haspopup="dialog" onClick={() => setCreating('card')}>
              بطاقة جديدة
            </Button>
            <Button aria-haspopup="dialog" onClick={() => setCreating('milestone')}>
              محطة جديدة
            </Button>
          </div>
        )}
      </div>
      <StateFrame
        state={goals.state}
        stale={goals.stale}
        empty={data !== undefined && isEmptyLocal(data)}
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
              {view === 'due' && <DueReport milestones={data.milestones} today={today} titles={new Map(data.outcomes.map((o) => [o.code, o.title]))} />}
              {view === 'timeline' && (
                <>
                  <Roadmap goals={data} today={today} />
                  <div class="timeline-range">
                    <Button onClick={() => setFullPlan(!fullPlan)} aria-pressed={fullPlan ? 'true' : 'false'}>
                      {fullPlan ? 'السنة الحالية' : 'الخطة كاملة'}
                    </Button>
                  </div>
                  <Timeline
                    cycles={data.cycles}
                    milestones={data.milestones}
                    today={today}
                    label="الخط الزمني للخطة"
                    range={fullPlan ? 'full' : 'year'}
                    titles={new Map(data.outcomes.map((o) => [o.code, o.title]))}
                  />
                </>
              )}
              {view === 'horizons' && <Horizons goals={data} today={today} />}
            </div>
          </div>
        )}
      </StateFrame>
      <NewGoalDialog
        kind={creating}
        outcomes={data?.outcomes ?? []}
        online={online}
        onClose={() => setCreating(null)}
        onCreated={goals.refetch}
      />
    </>
  );
}
