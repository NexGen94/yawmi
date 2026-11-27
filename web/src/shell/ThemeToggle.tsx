import type { TargetedKeyboardEvent } from 'preact';

import { type Theme, useTheme } from '../settings/theme';

const OPTIONS: readonly { value: Theme; label: string; icon: string }[] = [
  // Half a disc: follows the system.
  { value: 'system', label: 'تلقائي', icon: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17zM12 3.5v17' },
  {
    value: 'light',
    label: 'فاتح',
    icon: 'M12 8a4 4 0 1 1 0 8a4 4 0 0 1 0-8M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4',
  },
  { value: 'dark', label: 'داكن', icon: 'M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z' },
];

/** «المظهر»: system, light or dark, as a radio group (one Tab stop, arrows move and choose). In the
 *  header it is `compact` (icons, each named); in Settings each option shows its word. */
export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const [theme, choose] = useTheme();
  const selected = OPTIONS.findIndex((o) => o.value === theme);

  const onKeyDown = (event: TargetedKeyboardEvent<HTMLButtonElement>, index: number): void => {
    let next: number;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = OPTIONS.length - 1;
    else {
      // In the right-to-left header ArrowLeft goes forward. (Not ui/direction: that module lives in the
      // lazy chunk of the pages, and this control is in the first load.)
      const rtl = event.currentTarget.closest('[dir]')?.getAttribute('dir') !== 'ltr';
      const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
      const back = rtl ? 'ArrowRight' : 'ArrowLeft';
      const step = event.key === forward || event.key === 'ArrowDown' ? 1 : event.key === back || event.key === 'ArrowUp' ? -1 : 0;
      if (step === 0) return;
      next = (index + step + OPTIONS.length) % OPTIONS.length;
    }
    event.preventDefault();
    const option = OPTIONS[next];
    if (!option) return;
    choose(option.value);
    event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
  };

  return (
    <div class={compact ? 'theme-toggle theme-toggle-compact' : 'theme-toggle'} role="radiogroup" aria-label="المظهر">
      {OPTIONS.map((option, i) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          class="theme-option"
          aria-checked={i === selected ? 'true' : 'false'}
          aria-label={compact ? option.label : undefined}
          title={compact ? option.label : undefined}
          tabIndex={i === selected ? 0 : -1}
          onClick={() => choose(option.value)}
          onKeyDown={(event) => onKeyDown(event, i)}
        >
          <svg class="theme-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d={option.icon} />
          </svg>
          {!compact && <span>{option.label}</span>}
        </button>
      ))}
    </div>
  );
}
