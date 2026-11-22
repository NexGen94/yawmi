import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Unauthorized } from '../src/api/auth';
import { flushSettled, installFlushTriggers } from '../src/sync/triggers';

// The module only needs `document` and `window` as event targets, so plain EventTargets stand
// in for them and the suite stays in the node environment.
let doc: EventTarget & { visibilityState: string };
let win: EventTarget;
let uninstall: (() => void) | undefined;

beforeEach(() => {
  doc = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
  win = new EventTarget();
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', win);
});

afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  vi.unstubAllGlobals();
});

describe('installFlushTriggers', () => {
  it('flushes once at install', () => {
    const flushFn = vi.fn().mockResolvedValue(0);
    uninstall = installFlushTriggers(flushFn);
    expect(flushFn).toHaveBeenCalledTimes(1);
  });

  // R-handover M-6: the old test said «and not when it is hidden». That was the defect: a habit
  // ticked and the phone locked within the 5 s debounce stayed unsent until the next launch.
  it('flushes when the page becomes visible, and again when it is hidden', () => {
    const flushFn = vi.fn().mockResolvedValue(0);
    uninstall = installFlushTriggers(flushFn);
    flushFn.mockClear();

    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(flushFn).toHaveBeenCalledTimes(1);

    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(flushFn).toHaveBeenCalledTimes(2);
  });

  // R-handover M-6 follow-up: a flush as the page goes away must outlive it (fetch keepalive); one
  // as it comes back, or as the connection returns, is an ordinary request.
  it('says «leaving» when the page turns hidden and on pagehide, and not when it comes back or the connection does', () => {
    const flushFn = vi.fn().mockResolvedValue(0);
    uninstall = installFlushTriggers(flushFn);
    expect(flushFn).toHaveBeenLastCalledWith(false);

    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(flushFn).toHaveBeenLastCalledWith(true);
    win.dispatchEvent(new Event('pagehide'));
    expect(flushFn).toHaveBeenLastCalledWith(true);
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(flushFn).toHaveBeenLastCalledWith(false);
    win.dispatchEvent(new Event('online'));
    expect(flushFn).toHaveBeenLastCalledWith(false);
  });

  it('flushes on pagehide (the page is closed or put in the back-forward cache)', () => {
    const flushFn = vi.fn().mockResolvedValue(0);
    uninstall = installFlushTriggers(flushFn);
    flushFn.mockClear();

    win.dispatchEvent(new Event('pagehide'));
    expect(flushFn).toHaveBeenCalledTimes(1);
  });

  it('flushSettled() waits for the flush the connection started, even one that fails', async () => {
    let finish!: () => void;
    const flushFn = vi.fn().mockResolvedValueOnce(0).mockReturnValueOnce(
      new Promise<never>((_resolve, reject) => {
        finish = () => reject(new Error('refused'));
      }),
    );
    uninstall = installFlushTriggers(flushFn);
    win.dispatchEvent(new Event('online'));
    let settled = false;
    const waiting = flushSettled().then(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(settled).toBe(false);
    finish();
    await waiting;
    expect(settled).toBe(true);
  });

  it('flushSettled() resolves at once when no flush was started', async () => {
    await expect(flushSettled()).resolves.toBeUndefined();
  });

  it('flushes when the connection comes back', () => {
    const flushFn = vi.fn().mockResolvedValue(0);
    uninstall = installFlushTriggers(flushFn);
    flushFn.mockClear();

    win.dispatchEvent(new Event('online'));
    expect(flushFn).toHaveBeenCalledTimes(1);
  });

  // The old assertion said «no argument at all»; its point was that the Event does not reach flush(batch).
  // The one argument is now the boolean «leaving» (R-handover M-6), and nothing else.
  it('calls the flush function with «leaving» and never with the event as an argument', () => {
    const flushFn = vi.fn().mockResolvedValue(0);
    uninstall = installFlushTriggers(flushFn);
    win.dispatchEvent(new Event('online'));
    expect(flushFn.mock.calls.every((args: unknown[]) => args.length === 1 && typeof args[0] === 'boolean')).toBe(true);
  });

  it('is idempotent: a second install adds no listeners and no extra flush', () => {
    const flushFn = vi.fn().mockResolvedValue(0);
    const first = installFlushTriggers(flushFn);
    const second = installFlushTriggers(flushFn);
    uninstall = first;
    expect(flushFn).toHaveBeenCalledTimes(1);

    flushFn.mockClear();
    win.dispatchEvent(new Event('online'));
    expect(flushFn).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
  });

  it('stops reacting after uninstall, and can be installed again', () => {
    const flushFn = vi.fn().mockResolvedValue(0);
    const off = installFlushTriggers(flushFn);
    off();
    flushFn.mockClear();

    win.dispatchEvent(new Event('online'));
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(flushFn).not.toHaveBeenCalled();

    uninstall = installFlushTriggers(flushFn);
    expect(flushFn).toHaveBeenCalledTimes(1);
    win.dispatchEvent(new Event('online'));
    expect(flushFn).toHaveBeenCalledTimes(2);
  });

  it('swallows a failed flush (events stay queued for the next trigger)', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const flushFn = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
      uninstall = installFlushTriggers(flushFn);
      win.dispatchEvent(new Event('online'));
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandled).not.toHaveBeenCalled();
      expect(flushFn).toHaveBeenCalledTimes(2);
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('hands a session that is gone (Unauthorized) to the app instead of swallowing it', async () => {
    const dead = new Unauthorized();
    const flushFn = vi.fn().mockRejectedValue(dead);
    const onError = vi.fn();
    uninstall = installFlushTriggers(flushFn, { onError });

    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onError).toHaveBeenCalledWith(dead);

    win.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(2));
  });

  it('hands every other failure to the app too, including a synchronous throw', async () => {
    const boom = new Error('boom');
    const flushFn = vi.fn(() => {
      throw boom;
    });
    const onError = vi.fn();
    uninstall = installFlushTriggers(flushFn, { onError });
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(boom));
  });

  it('does not call onError for a flush that succeeds or only finds the network down', async () => {
    const flushFn = vi.fn().mockResolvedValue({ sent: 0, offline: true });
    const onError = vi.fn();
    uninstall = installFlushTriggers(flushFn, { onError });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(onError).not.toHaveBeenCalled();
  });

  it('survives an onError handler that throws', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const onError = vi.fn(() => {
        throw new Error('handler bug');
      });
      uninstall = installFlushTriggers(vi.fn().mockRejectedValue(new Unauthorized()), { onError });
      await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('survives a flush function that throws synchronously', () => {
    const flushFn = vi.fn(() => {
      throw new Error('boom');
    });
    expect(() => {
      uninstall = installFlushTriggers(flushFn);
    }).not.toThrow();
    expect(() => win.dispatchEvent(new Event('online'))).not.toThrow();
  });
});
