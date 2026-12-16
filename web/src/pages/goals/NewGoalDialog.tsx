import { useEffect, useId, useRef, useState } from "preact/hooks";

import { DASH } from "../../goals/format";
import {
  createCard,
  createMilestone,
  createOutcome,
  DUE_OUT_OF_RANGE,
  EditError,
  FAILED_MESSAGE,
  type NewMilestone,
  OFFLINE_NOTE,
} from "../../goals/edits";
import { FIRST_DAY, LAST_DAY } from "../../goals/span";
import type { CardIn, OutcomeIn } from "../../goals/types";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { Field, settled, UNFINISHED } from "../../ui/Field";
import { focusFirstError } from "../../ui/focus-error";
import "./NewGoalDialog.css";

export type NewGoalKind = "outcome" | "card" | "milestone";

/** The domains a big goal may name (`OutcomeIn.domain`); none is the default. */
export const DOMAINS: readonly {
  value: NonNullable<OutcomeIn["domain"]>;
  label: string;
}[] = [
  { value: "career", label: "العمل والتطور المهني" },
  { value: "health", label: "الصحة" },
  { value: "mind", label: "النفس والذهن" },
  { value: "science", label: "العلم والتعلّم" },
];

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
  /** Called once the server has made the row. The dialog stays open, busy, until it settles and
   *  closes then. If it rejects, the row exists: the dialog says so and keeps «حفظ» off, so the row
   *  is not made twice (R-handover m-18). */
  onCreated(): Promise<void> | void;
}

const TITLES: Record<NewGoalKind, string> = {
  outcome: "هدف كبير جديد",
  card: "بطاقة جديدة",
  milestone: "محطة جديدة",
};
const DATE_REQUIRED = "الموعد المستهدف مطلوب.";
const TITLE_REQUIRED = "العنوان مطلوب.";
export const MADE_BUT_NOT_SHOWN =
  "تم الإنشاء، وتعذّر تحديث الصفحة؛ يمكن إعادة تحميلها";

/** The body of the request: only what was given, so the server keeps its own defaults. */
export function newGoalBody(
  kind: NewGoalKind,
  form: { title: string; outcome: string; date: string; domain?: string },
  cardPageId?: string,
): OutcomeIn | CardIn | NewMilestone {
  const title = form.title.trim();
  if (kind === "outcome") {
    const goal: OutcomeIn = { title, target_date: form.date };
    const domain = DOMAINS.find((d) => d.value === form.domain);
    if (domain !== undefined) goal.domain = domain.value;
    return goal;
  }
  if (kind === "card") {
    const card: CardIn = { title };
    if (form.outcome !== "") card.outcome_codes = [form.outcome];
    if (form.date !== "") card.target_date = form.date;
    return card;
  }
  const milestone: NewMilestone = { title };
  if (form.outcome !== "") milestone.outcome_code = form.outcome;
  if (form.date !== "") milestone.due_date = form.date;
  if (cardPageId !== undefined) milestone.card_page_ids = [cardPageId];
  return milestone;
}

/** A new big goal (a title, a target date and a domain), card or milestone (a title, the outcome it serves and a
 *  date).
 *  It creates and never deletes; closing a goal is its
 *  status or its «منجزة», on its own page. */
export function NewGoalDialog({
  kind,
  outcomes,
  outcomeCode,
  cardPageId,
  online,
  onClose,
  onCreated,
}: NewGoalDialogProps) {
  const selectId = useId();
  const [title, setTitle] = useState("");
  const [outcome, setOutcome] = useState("");
  const [date, setDate] = useState("");
  const [domain, setDomain] = useState("");
  const domainId = useId();
  const [titleError, setTitleError] = useState("");
  // A date that is not one yet (R-handover C-1): said on the field, and nothing is sent.
  const [dateUnfinished, setDateUnfinished] = useState(false);
  // A date outside the plan: said on the date field, not in a detached alert (R-handover M-18).
  const [dateError, setDateError] = useState("");
  // Each refusal counts once: focus then goes to the first field in error.
  const [refusals, setRefusals] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (refusals > 0) focusFirstError(formRef.current);
  }, [refusals]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  /** The row was made but the page could not be updated: saving again would make it twice. */
  const [made, setMade] = useState(false);

  // Each opening starts from an empty form, on the outcome of the page it was opened from.
  useEffect(() => {
    if (kind === null) return;
    setTitle("");
    setOutcome(outcomeCode ?? "");
    setDate("");
    setDomain("");
    setTitleError("");
    setDateUnfinished(false);
    setDateError("");
    setError("");
    setBusy(false);
    setMade(false);
  }, [kind, outcomeCode]);

  const submit = async (event?: Event): Promise<void> => {
    event?.preventDefault();
    if (kind === null || busy || made) return;
    setError("");
    if (title.trim() === "") {
      setTitleError(TITLE_REQUIRED);
      setRefusals((n) => n + 1);
      return;
    }
    setTitleError("");
    if (!settled("date", date)) {
      setDateUnfinished(true);
      setRefusals((n) => n + 1);
      return;
    }
    if (kind === "outcome" && date === "") {
      setDateError(DATE_REQUIRED);
      setRefusals((n) => n + 1);
      return;
    }
    if (date !== "" && (date < FIRST_DAY || date > LAST_DAY)) {
      setDateError(DUE_OUT_OF_RANGE);
      setRefusals((n) => n + 1);
      return;
    }
    setBusy(true);
    let created = false;
    try {
      const body = newGoalBody(
        kind,
        { title, outcome, date, domain },
        cardPageId,
      );
      if (kind === "outcome") await createOutcome(body as OutcomeIn);
      else if (kind === "card") await createCard(body as CardIn);
      else await createMilestone(body as NewMilestone);
      created = true;
      await onCreated();
      onClose();
    } catch (failure: unknown) {
      if (created) {
        setMade(true);
        setError(MADE_BUT_NOT_SHOWN);
      } else {
        setError(
          failure instanceof EditError && failure.message
            ? failure.message
            : FAILED_MESSAGE,
        );
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={kind !== null}
      title={kind === null ? "" : TITLES[kind]}
      onClose={onClose}
      actions={
        <>
          <Button
            variant="primary"
            disabled={busy || made || !online}
            onClick={() => void submit()}
          >
            حفظ
          </Button>
          <Button onClick={onClose} disabled={busy}>
            إلغاء
          </Button>
        </>
      }
    >
      <form
        ref={formRef}
        class="new-goal-form"
        noValidate
        onSubmit={(event) => void submit(event)}
        onKeyDown={(event) => {
          // the buttons sit in the dialog's footer, outside the form: Enter in a field saves, as a form's own submit would
          if (
            event.key === "Enter" &&
            (event.target as HTMLElement).tagName === "INPUT"
          )
            void submit(event);
        }}
      >
        <Field
          label="العنوان"
          value={title}
          onInput={setTitle}
          maxLength={200}
          required
          error={titleError || undefined}
          disabled={busy}
        />
        {kind === "outcome" ? (
          <div class="field">
            <label class="field-label" for={domainId}>
              المجال (اختياري)
            </label>
            <select
              id={domainId}
              class="field-input"
              value={domain}
              disabled={busy}
              onChange={(event) => setDomain(event.currentTarget.value)}
            >
              <option value="">{DASH}</option>
              {DOMAINS.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div class="field">
            <label class="field-label" for={selectId}>
              المخرج
            </label>
            <select
              id={selectId}
              class="field-input"
              value={outcome}
              disabled={busy}
              onChange={(event) => setOutcome(event.currentTarget.value)}
            >
              <option value="">{DASH}</option>
              {outcomes.map((o) => (
                <option key={o.code} value={o.code}>
                  {`${o.code} · ${o.title}`}
                </option>
              ))}
            </select>
          </div>
        )}
        <Field
          label={kind === "milestone" ? "الموعد" : "الموعد المستهدف"}
          required={kind === "outcome"}
          type="date"
          value={date}
          onInput={(next) => {
            setDateUnfinished(false);
            setDateError("");
            setDate(next);
          }}
          error={dateUnfinished ? UNFINISHED.date : dateError || undefined}
          min={FIRST_DAY}
          max={LAST_DAY}
          disabled={busy}
        />
        {!online && <p class="new-goal-note">{OFFLINE_NOTE}</p>}
        {error !== "" && (
          <p class="new-goal-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
