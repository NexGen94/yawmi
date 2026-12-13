// A home page with every card on it, for the tests that look at a card the board hides by default («ملخص اليوم»,
// «إدخالات اليوم», «المجالات»). It writes the layout of the device before the page is drawn.
import { waitFor } from '@testing-library/preact';

import { kvSet } from '../../src/data/cache';
import { HOME_CARDS } from '../../src/home/layout';

export async function showAllHomeCards(): Promise<void> {
  await kvSet('home-layout', { order: [...HOME_CARDS], hidden: [], compact: false });
}

/** Waits until the cards whose code loads on demand (the tasks card, and the day summary, the day entries and the quick
 *  access when they are on) have left their placeholder. A page with the tasks card always has one to wait for. */
export async function homeCardsLoaded(): Promise<void> {
  await waitFor(() => {
    if (document.querySelector('[data-lazy-card]') !== null) throw new Error('a home card is still loading');
  });
}
