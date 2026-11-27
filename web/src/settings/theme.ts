// The theme of this device: «system» follows the operating system, «light» and «dark» override it.
// Kept in localStorage under one key (a per-device choice, never sent to the server) and applied as
// data-theme on <html>; tokens.css reads it. public/theme-init.js applies the saved choice before the
// first paint, this module keeps it in step afterwards and tells every control on the page.

import { useEffect, useState } from 'preact/hooks';

export type Theme = 'system' | 'light' | 'dark';

export const THEME_KEY = 'yawmi.theme';

const listeners = new Set<(theme: Theme) => void>();

/** The saved choice; «system» when nothing (or something unknown) is saved, or storage is blocked. */
export function readTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  } catch {
    return 'system';
  }
}

/** The status bar takes the page colour of the chosen scheme (both metas carry it), or each its own. */
function syncThemeColor(theme: Theme): void {
  const metas = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
  for (const meta of metas) if (meta.dataset.content === undefined) meta.dataset.content = meta.content;
  const chosen = theme === 'system' ? undefined : metas.find((meta) => meta.media.includes(theme));
  for (const meta of metas) meta.content = (chosen ?? meta).dataset.content ?? meta.content;
}

/** Puts the choice on <html> (no attribute for «system»), without saving it. */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', theme);
  syncThemeColor(theme);
}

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
