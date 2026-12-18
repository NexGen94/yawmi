import { render } from 'preact';
import { registerSW } from 'virtual:pwa-register';

import { App } from './app';
import { UpdatePrompt } from './shell/UpdatePrompt';
import './styles/index.css';
import { restoreCalendar } from './settings/calendar';
import { restoreDigits } from './settings/digits';
import { applyMotion, readMotion } from './settings/motion';
import { applyTheme, readTheme } from './settings/theme';
import { ignoreHeldRejections } from './sync/outbox';
import { installFlushTriggers } from './sync/triggers';

// public/theme-init.js put the saved theme on <html> before the first paint; this keeps it so if that
// script could not load (blocked, or an old cache without it).
applyTheme(readTheme());
applyMotion(readMotion());

// Flush the outbox when online, foregrounded or launched.
installFlushTriggers();
// A held page's refused event is no console error: the page reloads (auth/tabs.ts).
ignoreHeldRejections();
// The digits this device remembers, so a start without a connection draws them too.
void restoreDigits();
// The time zone and the week start this person chose, so a start without a connection draws their day.
void restoreCalendar();

// C-48: error tracking, built in only when the build had VITE_ERROR_DSN (Vite replaces the value, so
// without it this is dead code and no Sentry chunk is emitted). The SDK loads on the first error.
if (import.meta.env.VITE_ERROR_DSN) {
  const dsn = import.meta.env.VITE_ERROR_DSN;
  void import('./lib/error-queue').then(({ queueErrorsUntilLoaded }) =>
    queueErrorsUntilLoaded(window, dsn, () => import('./lib/error-tracking')),
  );
}

const root = document.getElementById('app');
if (!root) throw new Error('#app root element is missing from index.html');

// With registerType 'prompt' a new version waits instead of swapping silently. onNeedRefresh
// shows the prompt; «تحديث الآن» sends SKIP_WAITING (the worker applies it) and reloads.
const updateSW = registerSW({ onNeedRefresh: () => mount(true) });

function mount(needRefresh: boolean): void {
  render(
    <>
      <App />
      <UpdatePrompt needRefresh={needRefresh} onUpdate={() => void updateSW(true)} />
    </>,
    root as HTMLElement,
  );
}

mount(false);
