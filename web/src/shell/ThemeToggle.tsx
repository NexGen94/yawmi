import type { TargetedKeyboardEvent } from 'preact';

import type { Theme } from '../settings/theme';
import { useTheme } from '../settings/theme-choice';
import { Icon, type IconShape } from '../ui/Icon';
import { sun } from '../ui/icons';
import { monitor, moon } from '../ui/page-icons';

const OPTIONS: readonly { value: Theme; label: string; icon: IconShape }[] = [
  { value: 'system', label: 'تلقائي', icon: monitor },
  { value: 'light', label: 'فاتح', icon: sun },
  { value: 'dark', label: 'داكن', icon: moon },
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
          <Icon icon={option.icon} size={20} class="theme-icon" />
          {!compact && <span>{option.label}</span>}
        </button>
      ))}
    </div>
  );
}
