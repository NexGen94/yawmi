/** The 44px icon button that closes a dialog, a drawer or a toast. Its name is «إغلاق», unless a `label` tells it
 *  apart from another close button in the same place. */
export function CloseButton({ onClose, label = 'إغلاق' }: { onClose(): void; label?: string }) {
  return (
    <button type="button" class="icon-btn" aria-label={label} data-layer-close onClick={onClose}>
      <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
        <path d="M5 5l10 10M15 5L5 15" fill="none" stroke="currentColor" />
      </svg>
    </button>
  );
}
