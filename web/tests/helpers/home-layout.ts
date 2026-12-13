// A home page with every card on it, for the tests that look at a card the board hides by default («ملخص اليوم»,
// «إدخالات اليوم», «المجالات»). It writes the layout of the device before the page is drawn.
import { kvSet } from '../../src/data/cache';
import { HOME_CARDS } from '../../src/home/layout';

export async function showAllHomeCards(): Promise<void> {
  await kvSet('home-layout', { order: [...HOME_CARDS], hidden: [], compact: false });
}
