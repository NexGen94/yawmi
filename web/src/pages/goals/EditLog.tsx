import { useState } from 'preact/hooks';

import { EditError, FAILED_MESSAGE, isReplaced, OFFLINE_NOTE } from '../../goals/edits';
import { DASH, editedDay, fieldLabel } from '../../goals/format';
import { fmt } from '../../lib/format';
import { Iso } from '../../goals/Iso';
import type { GoalChangeOut, GoalEditOut } from '../../goals/types';
import { Badge } from '../../ui/Badge';
import { Skeleton } from '../../ui/Skeleton';

/** The six states of an edit, in words (design 11). */
export const STATUS_WORDS: Record<GoalEditOut['status'], string> = {
  pending: 'معلّق',
  applied: 'طُبّق على Notion',
  conflict: 'متعارض مع Notion',
  failed: 'تعذّر التطبيق على Notion',
  superseded: 'أُزيح بتعديل أحدث',
  cancelled: 'ملغى',
};

const STATUS_HINTS: Partial<Record<GoalEditOut['status'], string>> = {
  conflict: 'تغيّرت القيمة في Notion بعد التعديل، فلم يُطبَّق.',
  superseded: 'حلّ محلّه تعديل أحدث للحقل نفسه.',
  failed: 'لم يُطبَّق؛ يمكن تعديل الحقل من جديد',
};

/** A value of an edit or a change as the log says it: a day in words, a boolean as its state, a list
 *  joined, a number as it is. */
export function valueText(value: GoalEditOut['new_value'] | GoalChangeOut['new_value']): string {
  if (typeof value === 'boolean') return value ? 'منجزة' : 'مفتوحة';
  if (typeof value === 'number') return fmt.num(value);
  if (Array.isArray(value)) return value.length === 0 ? DASH : value.join('، ');
  if (value === null || value === '') return DASH;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? fmt.day(value) : value;
}

/** The note the server writes for a value given when its row was created (`creation_note`): such a
 *  change is never undone, and the contract has no other sign of it. */
const CREATED = /· يومي: إنشاء /;

/** Whether a local change can be undone from here: not undone yet, and not a value of a creation.
 *  The server still has the last word (a newer change of the field is a 409). */
export function canUndo(change: GoalChangeOut): boolean {
  return change.undone_at === null && !CREATED.test(change.note);
}

export interface EditLogProps {
  /** The edits of this goal, newest first. `undefined` while the first reading is still coming. */
  items: GoalEditOut[] | undefined;
  /** Every edit the server listed, to tell which a newer one has taken the place of. */
  all: GoalEditOut[] | undefined;
  state: 'loading' | 'ready' | 'error' | 'offline';
  /** The titles of the milestones and cards, by page. */
  titles: Map<string, string>;
  online: boolean;
  onCancel(edit: GoalEditOut): Promise<void>;
  onRedo(edit: GoalEditOut): Promise<void>;
}

function Entry({ edit, replaced, titles, online, onCancel, onRedo }: { edit: GoalEditOut; replaced: boolean } & Omit<EditLogProps, 'items' | 'all' | 'state'>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const open = (edit.status === 'pending' || edit.status === 'conflict') && !replaced;
  const act = async (run: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      await run();
    } catch (failure: unknown) {
      setError(failure instanceof EditError && failure.message ? failure.message : FAILED_MESSAGE);
    } finally {
      setBusy(false);
    }
  };
  const hint = STATUS_HINTS[edit.status];
  return (
    <li class="log-row" data-edit={edit.id} data-status={edit.status}>
      <div class="log-head">
        <span class="log-what">
          {titles.get(edit.page_id) ?? edit.page_id} · {fieldLabel(edit.field)}
        </span>
        <Badge tone={edit.status === 'conflict' || edit.status === 'failed' ? 'signal' : 'neutral'}>{STATUS_WORDS[edit.status]}</Badge>
      </div>
      <p class="log-change">
        <Iso text={`من «${valueText(edit.old_value)}» إلى «${valueText(edit.new_value)}»`} />
      </p>
      <p class="log-meta">{editedDay(edit.created_at)}</p>
      {hint && <p class="log-meta">{hint}</p>}
      {open && (
        <div class="log-actions">
          {edit.status === 'conflict' && (
            <button
              type="button"
              class="btn btn-quiet"
              disabled={!online || busy}
              aria-label={`إعادة التعديل: ${titles.get(edit.page_id) ?? ''} · ${fieldLabel(edit.field)}`}
              onClick={() => void act(() => onRedo(edit))}
            >
              إعادة التعديل
            </button>
          )}
          <button
            type="button"
            class="btn btn-quiet"
            disabled={!online || busy}
            aria-label={`إلغاء التعديل: ${titles.get(edit.page_id) ?? ''} · ${fieldLabel(edit.field)}`}
            onClick={() => void act(() => onCancel(edit))}
          >
            إلغاء
          </button>
          {!online && <span class="edit-offline">{OFFLINE_NOTE}</span>}
        </div>
      )}
      {error !== '' && (
        <p class="edit-error" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}

/** What was changed from here and where it stands (design 11): every edit of this goal in one of six
 *  states. A pending or a conflicting edit can be cancelled; a conflicting one can also be made again
 *  (a new `PATCH` with the same value, which reads the base value anew). Nothing is deleted. */
export function EditLog({ items, all, state, titles, online, onCancel, onRedo }: EditLogProps) {
  if (items === undefined) {
    if (state === 'loading') return <Skeleton blockSize="var(--hit)" />;
    return <p class="gd-none">{state === 'offline' ? 'السجل يحتاج اتصالاً.' : 'تعذّر تحميل السجل.'}</p>;
  }
  if (items.length === 0) return <p class="gd-none">لا تعديلات بعد.</p>;
  return (
    <ul class="log-list">
      {items.map((edit) => (
        <Entry key={edit.id} edit={edit} replaced={isReplaced(edit, all ?? items)} titles={titles} online={online} onCancel={onCancel} onRedo={onRedo} />
      ))}
    </ul>
  );
}

export interface ChangeLogProps {
  /** The changes of this goal, newest first. `undefined` while the first reading is still coming. */
  items: GoalChangeOut[] | undefined;
  state: 'loading' | 'ready' | 'error' | 'offline';
  /** The titles of the outcome, the milestones and the cards, by code or page. */
  titles: Map<string, string>;
  online: boolean;
  onUndo(change: GoalChangeOut): Promise<void>;
}

function ChangeEntry({ change, titles, online, onUndo }: { change: GoalChangeOut } & Omit<ChangeLogProps, 'items' | 'state'>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const what = `${titles.get(change.target_id) ?? change.target_id} · ${fieldLabel(change.field)}`;
  const undo = async (): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      await onUndo(change);
    } catch (failure: unknown) {
      setError(failure instanceof EditError && failure.message ? failure.message : FAILED_MESSAGE);
    } finally {
      setBusy(false);
    }
  };
  return (
    <li class="log-row" data-change={change.id} data-undone={change.undone_at === null ? 'false' : 'true'}>
      <div class="log-head">
        <span class="log-what">{what}</span>
        {change.undone_at !== null && <Badge>تم التراجع</Badge>}
      </div>
      <p class="log-change">
        <Iso text={`من «${valueText(change.old_value)}» إلى «${valueText(change.new_value)}»`} />
      </p>
      <p class="log-meta">{editedDay(change.at)}</p>
      {canUndo(change) && (
        <div class="log-actions">
          <button type="button" class="btn btn-quiet" disabled={!online || busy} aria-label={`تراجع: ${what}`} onClick={() => void undo()}>
            تراجع
          </button>
          {!online && <span class="edit-offline">{OFFLINE_NOTE}</span>}
        </div>
      )}
      {error !== '' && (
        <p class="edit-error" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}

/** What was changed in the local goals (Phase A): every change of this goal, written at once. A change
 *  not undone can be undone (the old value goes back); an undone one says so. Nothing is deleted. */
export function ChangeLog({ items, state, titles, online, onUndo }: ChangeLogProps) {
  if (items === undefined) {
    if (state === 'loading') return <Skeleton blockSize="var(--hit)" />;
    return <p class="gd-none">{state === 'offline' ? 'السجل يحتاج اتصالاً.' : 'تعذّر تحميل السجل.'}</p>;
  }
  if (items.length === 0) return <p class="gd-none">لا تعديلات بعد.</p>;
  return (
    <ul class="log-list">
      {items.map((change) => (
        <ChangeEntry key={change.id} change={change} titles={titles} online={online} onUndo={onUndo} />
      ))}
    </ul>
  );
}
