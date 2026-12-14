// The layout of the home board, kept on the device (home/layout.ts) and read by the page. It is held
// back until the first read has answered (`ready`), so the board is drawn once, in its order. A newer
// layout taken from the person's other devices is drawn at once, so the next edit builds on it. A change of person starts again from the default and reads
// the new person's own value; an answer that comes back after the person changed is dropped.

import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

import { scopeTicket, ticketHolds } from '../../data/cache';
import { defaultLayout, loadLayout, onLayoutTaken, saveLayout, type HomeLayout } from '../../home/layout';
import { onPersonChange } from '../../sync/scope';

export interface HomeLayoutState {
  layout: HomeLayout;
  /** The first read of this device has answered (or failed to, and the default stands). */
  ready: boolean;
  /** The layout as it is now, for a change that must not rest on a render that already passed. */
  current(): HomeLayout;
  /** Replaces the layout, and keeps it on the device. */
  set(next: HomeLayout): void;
}

export function useHomeLayout(): HomeLayoutState {
  const [state, setState] = useState<{ layout: HomeLayout; ready: boolean }>(() => ({ layout: defaultLayout(), ready: false }));
  const latest = useRef(state.layout);

  useEffect(() => {
    let alive = true;
    let round = 0;
    const read = (): void => {
      const mine = ++round;
      const ticket = scopeTicket();
      void loadLayout().then((layout) => {
        if (!alive || mine !== round || !ticketHolds(ticket)) return;
        latest.current = layout;
        setState({ layout, ready: true });
      });
    };
    read();
    // taken only for the person in force (settings/synced-merge.ts weighs it in its scope)
    const stopTaken = onLayoutTaken((layout) => {
      if (!alive) return;
      latest.current = layout;
      setState({ layout, ready: true });
    });
    const stop = onPersonChange(() => {
      const fresh = defaultLayout();
      latest.current = fresh;
      setState({ layout: fresh, ready: false });
      read();
    });
    return () => {
      alive = false;
      stopTaken();
      stop();
    };
  }, []);

  const set = useCallback((next: HomeLayout): void => {
    latest.current = next;
    setState((s) => ({ ...s, layout: next }));
    saveLayout(next);
  }, []);
  const current = useCallback((): HomeLayout => latest.current, []);

  return { layout: state.layout, ready: state.ready, current, set };
}
