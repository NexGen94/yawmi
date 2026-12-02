import { openAsk } from '../ask/controller';
import { isSignedOutPath } from '../auth/paths';
import { matches, WIDE } from '../shell/useMedia';
import { openQuickLog, openShortcuts } from '../shell/overlays';
import { navigate } from './navigate';
import { SHORTCUTS, singleKeysOn } from './shortcuts';

// Keyboard shortcuts. The list is ONE: lib/shortcuts.ts (this file installs exactly it; the dialog
// and the settings draw it). Matched on KeyboardEvent.code, the physical key, never on key: on the
// Arabic layout K types «ن», / types «ظ», and Shift+/ types «؟».
//   Ctrl or Meta + K   «سؤال», from anywhere, inside fields too
//   /                  «سؤال», outside fields
//   G then H, D, A, T, O  the home page, the day, habits, tasks, goals (outside fields)
//   N                  the quick log (640px and up; a phone has the round «+»)
//   ? or ؟             the shortcuts dialog
// The one-key ones (everything but Ctrl+K) obey the device setting «اختصارات الحرف الواحد» (WCAG 2.1.4).
// None of them works on /pair (unpaired, «سؤال» cannot answer and every page leads back) or while a
// modal layer is open (a navigation would happen behind it). In the open «سؤال» drawer Ctrl+K still
// works: it brings the focus back to the question (R-handover m-6).

const GO_TO: Readonly<Record<string, string>> = Object.fromEntries(
  SHORTCUTS.flatMap((s) => (s.code !== undefined && s.href !== undefined ? [[s.code, s.href]] : [])),
);

/** How long after G the second key still counts, in milliseconds. */
const SEQUENCE_MS = 1500;

const FIELD_SELECTOR = 'input, textarea, select, [role="textbox"], [role="combobox"], [role="searchbox"]';

/** True when the key press belongs to text entry: an input, textarea, select, ARIA text/combo/search box, or editable element. */
function inField(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(FIELD_SELECTOR)) return true;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  const editable = target.closest('[contenteditable]');
  return editable !== null && editable.getAttribute('contenteditable') !== 'false';
}

/** What stands in the way of the shortcuts: `all` (the pairing page, or a modal dialog or sheet is open),
 *  `drawer` (only the «سؤال» drawer is open: Ctrl+K alone), or nothing. */
function blocked(): 'all' | 'drawer' | null {
  if (isSignedOutPath(location.pathname)) return 'all';
  if (document.querySelector('.layer :is(.dialog, .quick-sheet)') !== null) return 'all';
  if (document.querySelector('.layer') !== null) return 'drawer';
  return null;
}

/** Installs the shortcuts on document. Returns the function that removes them. */
export function installShortcuts(): () => void {
  let gAt = -Infinity;

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.isComposing || event.repeat) return;
    const { code } = event;
    const block = blocked();
    if (block === 'all') {
      gAt = -Infinity;
      return;
    }

    if (code === 'KeyK' && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      gAt = -Infinity;
      openAsk();
      return;
    }

    if (block === 'drawer' || event.ctrlKey || event.metaKey || event.altKey || inField(event.target)) {
      gAt = -Infinity;
      return;
    }

    // Everything below is a one-key shortcut: the device setting can turn it off.
    if (!singleKeysOn()) {
      gAt = -Infinity;
      return;
    }

    // `?` and `؟`: the same physical key with Shift.
    if (code === 'Slash' && event.shiftKey) {
      event.preventDefault();
      gAt = -Infinity;
      openShortcuts();
      return;
    }

    if (code === 'Slash') {
      event.preventDefault();
      gAt = -Infinity;
      openAsk();
      return;
    }

    if (event.shiftKey) {
      gAt = -Infinity;
      return;
    }

    if (code === 'KeyN' && matches(WIDE)) {
      event.preventDefault();
      gAt = -Infinity;
      openQuickLog();
      return;
    }

    const now = Date.now();
    const target = GO_TO[code];
    if (target !== undefined && now - gAt <= SEQUENCE_MS) {
      event.preventDefault();
      gAt = -Infinity;
      navigate(target);
      return;
    }
    gAt = code === 'KeyG' ? now : -Infinity;
  };

  document.addEventListener('keydown', onKeyDown);
  return () => document.removeEventListener('keydown', onKeyDown);
}
