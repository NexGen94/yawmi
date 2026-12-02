// Where the keyboard goes on when the control that holds the focus leaves the page: a row that moves to
// another section is built again there, a button that has done its work is no longer drawn, and an archived
// row is gone. The focus must not fall to the page body (WCAG 2.4.3). The page names the place before the
// change and lands there once the change is drawn (the way the home page does for a line that goes).

const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.task-row')];

/** The row of a task, if it is drawn. */
const rowOf = (id: string): HTMLElement | null => rows().find((row) => row.dataset.task === id) ?? null;

/** A part of a row (`.task-title`, `.task-act`), if the row is drawn and has it. */
export const partOf = (id: string | null, part: string): HTMLElement | null =>
  id === null ? null : (rowOf(id)?.querySelector<HTMLElement>(part) ?? null);

/** The task of the row after `id` that has `part`, else the one before it; null when `id` is alone. Read
 *  from what is drawn NOW, so call it before the change. */
export function neighbourOf(id: string, part: string): string | null {
  const list = rows().filter((row) => row.querySelector(part) !== null);
  const at = list.findIndex((row) => row.dataset.task === id);
  if (at === -1) return list[0]?.dataset.task ?? null;
  return (list[at + 1] ?? list[at - 1])?.dataset.task ?? null;
}

/** The title of the page: the place to go on from when nothing else is left. */
export const pageHeading = (): HTMLElement | null => document.querySelector<HTMLElement>('.tasks-head h1');

/** The heading of the «اليوم» section, else of the first section: where «نقل الكل إلى اليوم» lands. */
export const todayHeading = (): HTMLElement | null =>
  document.getElementById('tasks-today') ?? document.querySelector<HTMLElement>('.task-section h2');

export interface Handoff {
  /** The place to focus, looked up when the change is drawn; null: the page heading. */
  pick(): HTMLElement | null;
  /** Decide once the form has closed, and drop the hand-off even if the focus was not lost (the
   *  dialog gives it back to its opener). Otherwise it waits until the focus is lost. */
  afterForm: boolean;
}

/** Applies a hand-off: true when it is spent (the focus was handed on, or did not need it). */
export function settle(handoff: Handoff): boolean {
  const held = document.activeElement;
  const lost = held === null || held === document.body || !held.isConnected;
  if (lost) (handoff.pick() ?? pageHeading())?.focus({ preventScroll: true });
  return lost || handoff.afterForm;
}
