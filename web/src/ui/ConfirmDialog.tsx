import type { ComponentChildren } from 'preact';
import { useId, useState } from 'preact/hooks';

import { Button } from './Button';
import { Dialog } from './Dialog';
import { Field } from './Field';

export interface ConfirmDialogProps {
  open: boolean;
  /** The heading, which also names the dialog. */
  title: string;
  /** Called by «إلغاء», Escape, the close button and a click on the backdrop. */
  onClose(): void;
  /** Called by the confirm button, once the word is typed and the box is ticked. The page closes the dialog. */
  onConfirm(): void;
  /** The confirm button («حذف نهائياً»). */
  confirmLabel: string;
  /** The decline button (default «إلغاء»). */
  cancelLabel?: string;
  /** The word to type before the confirm button works. */
  word?: string;
  /** The sentence beside a box that must be ticked before the confirm button works. */
  checkbox?: string;
  /** A request is running: neither button works until it ends. */
  busy?: boolean;
  /** What will happen, in the page's own words. */
  children?: ComponentChildren;
}

/** The body is its own component, so that the typed word and the box live exactly as long as the dialog is open:
 *  however it is closed (the button, Escape, the backdrop, the close button, the page), the next opening starts
 *  empty. A confirmation kept in the page's state would show the last word again. */
function Ask(props: Omit<ConfirmDialogProps, 'open'>) {
  const { title, onClose, onConfirm, confirmLabel, cancelLabel = 'إلغاء', word, checkbox, busy = false, children } = props;
  const [typed, setTyped] = useState('');
  const [ticked, setTicked] = useState(false);
  const boxId = useId();
  const ready = (word === undefined || typed.trim() === word) && (checkbox === undefined || ticked);
  return (
    <Dialog
      open
      title={title}
      onClose={() => {
        if (!busy) onClose();
      }}
      actions={
        <>
          <Button variant="primary" disabled={busy || !ready} onClick={onConfirm}>
            {confirmLabel}
          </Button>
          <Button disabled={busy} onClick={onClose}>
            {cancelLabel}
          </Button>
        </>
      }
    >
      <div class="confirm-body">
        {children}
        {word !== undefined && (
          <Field label={`كتابة كلمة «${word}» للتأكيد`} value={typed} onInput={setTyped} disabled={busy} autoComplete="off" />
        )}
        {checkbox !== undefined && (
          <label class="confirm-check" for={boxId}>
            <input id={boxId} type="checkbox" checked={ticked} disabled={busy} onChange={(event) => setTicked(event.currentTarget.checked)} />
            <span>{checkbox}</span>
          </label>
        )}
      </div>
    </Dialog>
  );
}

/** A dialog that asks before something that cannot be taken back: a typed word, a ticked box, or both. */
export function ConfirmDialog({ open, ...rest }: ConfirmDialogProps) {
  if (!open) return null;
  return <Ask {...rest} />;
}
