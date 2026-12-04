// @vitest-environment happy-dom
// SEC-7 R5: a held page's `enqueue` rejects with `ScopeHeldError` and nine callers do not catch it. The page is
// reloaded a moment later (auth/tabs.ts), so one window filter keeps the console quiet, for that error alone.
import { afterEach, describe, expect, it } from 'vitest';

import { ignoreHeldRejections, ScopeHeldError } from '../../src/sync/outbox';

let remove: (() => void) | undefined;
afterEach(() => {
  remove?.();
  remove = undefined;
});

const rejection = (reason: unknown): Event =>
  Object.assign(new Event('unhandledrejection', { cancelable: true }), { reason });

describe('ignoreHeldRejections', () => {
  it('stops the default report of an unhandled ScopeHeldError', () => {
    remove = ignoreHeldRejections();
    const event = rejection(new ScopeHeldError());

    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
  });

  it('leaves every other rejection alone', () => {
    remove = ignoreHeldRejections();
    const event = rejection(new Error('x'));

    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
  });

  it('after the remover it does nothing', () => {
    ignoreHeldRejections()();
    const event = rejection(new ScopeHeldError());

    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
  });
});
