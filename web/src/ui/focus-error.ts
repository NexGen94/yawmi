/** A refused save: focus goes to the first field in error and it comes into view (R-handover C-2). On a
 *  phone the message would otherwise sit off-screen while focus stays on the button, and nothing would
 *  seem to happen. A field marks itself `aria-invalid`; a group of controls (a segmented choice) shows
 *  its `.field-error` inside its `.field`, and its first enabled control takes the focus. */
const CONTROL = 'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [role="radio"][tabindex="0"], button:not([disabled])';

export function focusFirstError(root: ParentNode | null): boolean {
  if (root === null) return false;
  for (const mark of root.querySelectorAll<HTMLElement>('[aria-invalid="true"], .field > .field-error')) {
    const target = mark.matches('[aria-invalid="true"]') ? mark : mark.closest('.field')?.querySelector<HTMLElement>(CONTROL);
    if (target == null) continue;
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: 'center' });
    return true;
  }
  return false;
}
