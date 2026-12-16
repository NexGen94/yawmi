import { useState } from 'preact/hooks';

import type { Day } from '../../domain/types';
import { type DueItem, dueReport, relativeDays } from '../../goals/due';
import { editMilestone, EditError, FAILED_MESSAGE, OFFLINE_NOTE } from '../../goals/edits';
import { NOTHING_DUE } from '../../goals/horizons';
import { FIRST_DAY, LAST_DAY } from '../../goals/span';
import type { MilestoneFull, MilestonePatch } from '../../goals/types';
import { fmt } from '../../lib/format';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { Field } from '../../ui/Field';
import { Toast } from '../../ui/Toast';

/** How many coming milestones are listed; the late ones are always all listed. */
export const UPCOMING_SHOWN = 12;

/** What a row can do from the report itself: done, or a new date (3.7). Without it the report is read-only. */
interface RowActions {
  online: boolean;
  done(m: MilestoneFull): void;
  move(m: MilestoneFull): void;
}

function Row({ item, titles, actions }: { item: DueItem; titles: ReadonlyMap<string, string>; actions?: RowActions }) {
  const { milestone, offset } = item;
  return (
    <li class="due-row" data-due={milestone.page_id}>
      <span class="due-main">
        <a href={`/goals/${encodeURIComponent(milestone.page_id)}`}>{milestone.title}</a>
        {milestone.outcome_code !== null && titles.has(milestone.outcome_code) && <Badge>{titles.get(milestone.outcome_code)}</Badge>}
      </span>
      <span class="due-meta">
        <span>{milestone.due_date === null ? '' : fmt.day(milestone.due_date)}</span>
        <Badge tone={offset < 0 ? 'late' : 'neutral'}>{relativeDays(offset)}</Badge>
      </span>
      {actions !== undefined && (
        <span class="due-actions">
          <Button disabled={!actions.online} aria-label={`إنجاز: ${milestone.title}`} onClick={() => actions.done(milestone)}>
            إنجاز
          </Button>
          <Button disabled={!actions.online} aria-haspopup="dialog" aria-label={`نقل الموعد: ${milestone.title}`} onClick={() => actions.move(milestone)}>
            نقل الموعد
          </Button>
        </span>
      )}
    </li>
  );
}

/** «الأقرب استحقاقاً»: the late milestones first (the most late first), then the coming ones by date. */
export function DueReport({
  milestones,
  today,
  titles = new Map(),
  online,
  onChanged,
}: {
  milestones: readonly MilestoneFull[];
  today: Day;
  /** The user's own names of their big goals by code: a code alone is never shown. */
  titles?: ReadonlyMap<string, string>;
  /** With these the rows offer «إنجاز» and «نقل الموعد» (a change of the plan needs a connection). */
  online?: boolean;
  onChanged?(row: MilestoneFull): void;
}) {
  const [note, setNote] = useState<{ message: string; subject?: string; undo?: () => void } | null>(null);
  const [moving, setMoving] = useState<MilestoneFull | null>(null);
  const [date, setDate] = useState('');
  const [dateError, setDateError] = useState('');
  const [busy, setBusy] = useState(false);

  /** One PATCH of the milestone; the row on screen becomes what the server answered. */
  const write = async (m: MilestoneFull, patch: MilestonePatch): Promise<boolean> => {
    try {
      const row = await editMilestone(m.page_id, patch);
      onChanged?.(row);
      return true;
    } catch (failure: unknown) {
      setNote({ message: failure instanceof EditError && failure.message ? failure.message : FAILED_MESSAGE });
      return false;
    }
  };
  const change = async (m: MilestoneFull, patch: MilestonePatch, back: MilestonePatch, message: string): Promise<boolean> => {
    if (!(await write(m, patch))) return false;
    setNote({ message, subject: m.title, undo: () => void write(m, back).then((ok) => ok && setNote(null)) });
    return true;
  };
  const actions: RowActions | undefined =
    onChanged === undefined
      ? undefined
      : {
          online: online ?? true,
          done: (m) => void change(m, { done: true }, { done: false }, 'أُنجزت المحطة:'),
          move: (m) => {
            setMoving(m);
            setDate(m.due_date ?? '');
            setDateError('');
          },
        };
  const saveDate = async (): Promise<void> => {
    if (moving === null || busy) return;
    if (date === '' || date < FIRST_DAY || date > LAST_DAY) {
      setDateError('اختيار يوم داخل الخطة.');
      return;
    }
    setBusy(true);
    const m = moving;
    const ok = await change(m, { due_date: date }, { due_date: m.due_date }, `نُقل الموعد إلى ${fmt.day(date)}:`);
    setBusy(false);
    if (ok) setMoving(null);
  };
  const extras = (
    <>
      <Dialog
        open={moving !== null}
        title="نقل الموعد"
        onClose={() => setMoving(null)}
        actions={
          <>
            <Button variant="primary" disabled={busy || online === false} onClick={() => void saveDate()}>
              حفظ
            </Button>
            <Button onClick={() => setMoving(null)} disabled={busy}>
              إلغاء
            </Button>
          </>
        }
      >
        {moving !== null && <p class="due-moving">{moving.title}</p>}
        <Field
          label="الموعد الجديد"
          type="date"
          value={date}
          min={FIRST_DAY}
          max={LAST_DAY}
          error={dateError || undefined}
          onInput={(next) => {
            setDateError('');
            setDate(next);
          }}
        />
        {online === false && <p class="new-goal-note">{OFFLINE_NOTE}</p>}
      </Dialog>
      <Toast
        message={note?.message ?? ''}
        subject={note?.subject}
        action={note?.undo === undefined ? undefined : { label: 'تراجع', onAction: note.undo }}
        onDismiss={note === null ? undefined : () => setNote(null)}
      />
    </>
  );
  const { overdue, upcoming } = dueReport(milestones, today);
  if (overdue.length === 0 && upcoming.length === 0)
    return (
      <>
        <p class="due-none">{NOTHING_DUE}</p>
        {extras}
      </>
    );
  const shown = upcoming.slice(0, UPCOMING_SHOWN);
  return (
    <div class="due">
      {overdue.length > 0 && (
        <section aria-labelledby="due-late">
          <h3 id="due-late" class="due-heading">{`متأخرة (${fmt.num(overdue.length)})`}</h3>
          <ol class="due-list">
            {overdue.map((item) => (
              <Row key={item.milestone.page_id} item={item} titles={titles} actions={actions} />
            ))}
          </ol>
        </section>
      )}
      {shown.length > 0 && (
        <section aria-labelledby="due-next">
          <h3 id="due-next" class="due-heading">القادمة</h3>
          <ol class="due-list">
            {shown.map((item) => (
              <Row key={item.milestone.page_id} item={item} titles={titles} actions={actions} />
            ))}
          </ol>
          {upcoming.length > shown.length && (
            <p class="due-more">{`تُعرض أقرب ${fmt.num(shown.length)} محطة من ${fmt.num(upcoming.length)}.`}</p>
          )}
        </section>
      )}
      {extras}
    </div>
  );
}
