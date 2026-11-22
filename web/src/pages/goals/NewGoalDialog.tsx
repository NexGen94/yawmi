import { useEffect, useId, useState } from 'preact/hooks';

import { DASH } from '../../goals/format';
import { createCard, createMilestone, DUE_OUT_OF_RANGE, EditError, FAILED_MESSAGE, type NewMilestone, OFFLINE_NOTE } from '../../goals/edits';
import { type CardIn, PLAN_END, PLAN_START } from '../../goals/types';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { Field, settled, UNFINISHED } from '../../ui/Field';
import './NewGoalDialog.css';

export type NewGoalKind = 'card' | 'milestone';

export interface NewGoalDialogProps {
  /** What is created; `null` keeps the dialog closed. */
  kind: NewGoalKind | null;
  /** The outcomes the new card or milestone can belong to. */
  outcomes: readonly { code: string; title: string }[];
  /** The outcome chosen when it opens (the outcome page's own, or the card's first). */
  outcomeCode?: string | null;
  /** A milestone made from a card page belongs to that card. */
  cardPageId?: string;
  online: boolean;
  onClose(): void;
  /** Called once the server has made the row; the dialog is closed by then. */
  onCreated(): Promise<void> | void;
}

const TITLES: Record<NewGoalKind, string> = { card: 'بطاقة جديدة', milestone: 'محطة جديدة' };
const TITLE_REQUIRED = 'العنوان مطلوب.';

/** The body of the request: only what was given, so the server keeps its own defaults. */
export function newGoalBody(
  kind: NewGoalKind,
  form: { title: string; outcome: string; date: string },
  cardPageId?: string,
): CardIn | NewMilestone {
  const title = form.title.trim();
  if (kind === 'card') {
    const card: CardIn = { title };
    if (form.outcome !== '') card.outcome_codes = [form.outcome];
    if (form.date !== '') card.target_date = form.date;
    return card;
  }
  const milestone: NewMilestone = { title };
  if (form.outcome !== '') milestone.outcome_code = form.outcome;
  if (form.date !== '') milestone.due_date = form.date;
  if (cardPageId !== undefined) milestone.card_page_ids = [cardPageId];
  return milestone;
}

/** A new card or milestone of the local goals (Phase A): a title, the outcome it serves and a date.
 *  Shown only when `goals_source` is `local`. It creates and never deletes; closing a goal is its
 *  status or its «منجزة», on its own page. */
export function NewGoalDialog({ kind, outcomes, outcomeCode, cardPageId, online, onClose, onCreated }: NewGoalDialogProps) {
  const selectId = useId();
  const [title, setTitle] = useState('');
  const [outcome, setOutcome] = useState('');
  const [date, setDate] = useState('');
  const [titleError, setTitleError] = useState('');
  // A date that is not one yet (R-handover C-1): said on the field, and nothing is sent.
  const [dateUnfinished, setDateUnfinished] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Each opening starts from an empty form, on the outcome of the page it was opened from.
  useEffect(() => {
    if (kind === null) return;
    setTitle('');
    setOutcome(outcomeCode ?? '');
    setDate('');
    setTitleError('');
    setError('');
    setBusy(false);
  }, [kind, outcomeCode]);

  const submit = async (event?: Event): Promise<void> => {
    event?.preventDefault();
    if (kind === null || busy) return;
    setError('');
    if (title.trim() === '') {
      setTitleError(TITLE_REQUIRED);
      return;
    }
    setTitleError('');
    if (!settled('date', date)) {
      setDateUnfinished(true);
      return;
    }
    if (date !== '' && (date < PLAN_START || date > PLAN_END)) {
      setError(DUE_OUT_OF_RANGE);
      return;
    }
    setBusy(true);
    try {
      const body = newGoalBody(kind, { title, outcome, date }, cardPageId);
      if (kind === 'card') await createCard(body as CardIn);
      else await createMilestone(body as NewMilestone);
      onClose();
      await onCreated();
    } catch (failure: unknown) {
      setError(failure instanceof EditError && failure.message ? failure.message : FAILED_MESSAGE);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={kind !== null}
      title={kind === null ? '' : TITLES[kind]}
      onClose={onClose}
      actions={
        <>
          <Button variant="primary" disabled={busy || !online} onClick={() => void submit()}>
            حفظ
          </Button>
          <Button onClick={onClose} disabled={busy}>
            إلغاء
          </Button>
        </>
      }
    >
      <form
        class="new-goal-form"
        noValidate
        onSubmit={(event) => void submit(event)}
        onKeyDown={(event) => {
          // the buttons sit in the dialog's footer, outside the form: Enter in a field saves, as a form's own submit would
          if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT') void submit(event);
        }}
      >
        <Field label="العنوان" value={title} onInput={setTitle} maxLength={200} required error={titleError || undefined} disabled={busy} />
        <div class="field">
          <label class="field-label" for={selectId}>
            المخرج
          </label>
          <select id={selectId} class="field-input" value={outcome} disabled={busy} onChange={(event) => setOutcome(event.currentTarget.value)}>
            <option value="">{DASH}</option>
            {outcomes.map((o) => (
              <option key={o.code} value={o.code}>
                {`${o.code} · ${o.title}`}
              </option>
            ))}
          </select>
        </div>
        <Field
          label={kind === 'card' ? 'الموعد المستهدف' : 'الموعد'}
          type="date"
          value={date}
          onInput={(next) => {
            setDateUnfinished(false);
            setDate(next);
          }}
          error={dateUnfinished ? UNFINISHED.date : undefined}
          min={PLAN_START}
          max={PLAN_END}
          disabled={busy}
        />
        {!online && <p class="new-goal-note">{OFFLINE_NOTE}</p>}
        {error !== '' && (
          <p class="new-goal-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
