// Escape and the notes that follow an action («تراجع»): with the keyboard shortcuts gone (D-171) Escape is no
// longer a key that a page listens to from anywhere. It closes a note only while the focus is on the note
// itself, so Escape pressed in a field, a menu or a dialog does what that thing does and nothing else.

/** Whether this key press is Escape on the note: nothing has handled it already, and the focus is inside a note. */
export function escapeOnNotice(event: KeyboardEvent): boolean {
  return event.key === 'Escape' && !event.defaultPrevented && event.target instanceof Element && event.target.closest('.toast') !== null;
}
