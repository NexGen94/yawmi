// The control side of the theme (settings/theme.ts): saving a choice and keeping every control on the page in step
// with it. Apart from settings/theme.ts, whose reading and applying the first load runs (main.tsx), because only the
// lazy controls change the theme (the first-load budget, tests/first-load-split.test.ts).

import { useEffect, useState } from 'preact/hooks';

import { applyTheme, readTheme, type Theme, THEME_KEY } from './theme';

const listeners = new Set<(theme: Theme) => void>();

/** Saves, applies and announces the choice. */
export function setTheme(theme: Theme): void {
  try {
    if (theme === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* storage blocked: the choice holds for this visit only */
  }
  applyTheme(theme);
  for (const listener of listeners) listener(theme);
}

/** The current choice, kept in step with every other control that changes it. */
export function useTheme(): [Theme, (theme: Theme) => void] {
  const [theme, set] = useState<Theme>(readTheme);
  useEffect(() => {
    listeners.add(set);
    // A choice made in another tab of this app arrives as a storage event: apply it here too.
    const onStorage = (event: StorageEvent): void => {
      if (event.key !== THEME_KEY && event.key !== null) return;
      const theme = readTheme();
      applyTheme(theme);
      set(theme);
    };
    addEventListener('storage', onStorage);
    return () => {
      listeners.delete(set);
      removeEventListener('storage', onStorage);
    };
  }, []);
  return [theme, setTheme];
}
