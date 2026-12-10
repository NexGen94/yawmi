import { appendFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/** The axe that AxeBuilder injects, with one change (PR 146 e2e): text in Arabic script is never an
 *  icon ligature. axe drops from `color-contrast` any text it takes for an icon ligature (a word that
 *  draws narrower than its letters one by one), and it reports such text in no list at all, not even
 *  `incomplete`. Arabic letters join, so a word is often 15% narrower than its letters apart, axe's
 *  threshold: in the app's own font about half the Arabic words were never checked for contrast,
 *  and with the runner's system font the self-test's paragraph was not either. The change is anchored
 *  on one line of axe's source; an axe whose source no longer has it fails here, not silently. */
const AXE_SOURCE = ((): string => {
  const axe = createRequire(createRequire(import.meta.url).resolve('@axe-core/playwright'))('axe-core') as { source: string };
  const anchor = 'function _isIconLigature(textVNode) {';
  const at = axe.source.split(anchor).length - 1;
  if (at !== 1) throw new Error(`a11y.ts: axe's icon-ligature function was found ${at} times, expected once; re-check the Arabic exemption for this axe version`);
  return axe.source.replace(
    anchor,
    `${anchor}\n      if (/[\\u0600-\\u06FF\\u0750-\\u077F\\u0870-\\u08FF\\uFB50-\\uFDFF\\uFE70-\\uFEFF]/.test(textVNode.actualNode.nodeValue)) { return false; }`,
  );
})();

/** Waits until the finite animations and transitions of the page are over, for at most 1.5 s. A skeleton
 *  shimmer never ends, a timer or a plant may run long, and a test with a fake clock must not depend on
 *  the page's own timers: the limit is counted here, in the test process. */
export async function settleAnimations(page: Page): Promise<void> {
  const over = page
    .evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
          .map((a) => a.finished.catch(() => undefined)),
      ),
    )
    .catch(() => undefined);
  await Promise.race([over, new Promise((resolve) => setTimeout(resolve, 1500))]);
}

/** Zero `serious` and `critical` axe violations on the page as it is now, and no content outside a
 *  landmark (`region`: the brand was one, Task 9 M-3). Contrast is held to a stricter line (W18): a
 *  `color-contrast` violation fails at any impact, so AA contrast has zero allowed. The other moderate
 *  and minor findings are not failures here; with `YAWMI_A11Y_REPORT` set to a file path they are
 *  appended to it, one JSON line each, for the hand triage of the release gate. */
export async function expectNoSeriousA11y(page: Page): Promise<void> {
  // Colours are read at rest: a button fading from one colour to another would be measured halfway.
  await settleAnimations(page);
  const { violations } = await new AxeBuilder({ page, axeSource: AXE_SOURCE }).analyze();
  const blocks = (v: (typeof violations)[number]): boolean =>
    v.impact === 'serious' || v.impact === 'critical' || v.id === 'region' || v.id === 'color-contrast';
  const blocking = violations.filter(blocks).map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    targets: v.nodes.map((n) => n.target.join(' ')),
  }));
  const report = process.env.YAWMI_A11Y_REPORT;
  if (report) {
    try {
      mkdirSync(dirname(report), { recursive: true });
      for (const v of violations.filter((x) => !blocks(x))) {
        const line = { project: test.info().project.name, test: test.info().title, url: new URL(page.url()).pathname, id: v.id, impact: v.impact, nodes: v.nodes.length };
        appendFileSync(report, `${JSON.stringify(line)}
`);
      }
    } catch {
      // the report is an aid; never a reason for a test to fail
    }
  }
  expect(blocking, 'serious or critical accessibility violations, or any contrast violation').toEqual([]);
}

/** What a focused control must show (WCAG 2.4.7 and 1.4.11, R-handover M-2 and M-20): a ring that is
 *  drawn, at least 2 px thick, in a colour that is not transparent, and at least 3:1 against what is
 *  behind it. The app draws one outline for every element (`:focus-visible` in base.css); a rule that
 *  sets the outline to `transparent` or `none`, or a ring the colour of its own surface, fails here.
 *  The old check passed on `outline-style: solid` whatever the colour, so a ring erased by a component
 *  rule and a ring that was transparent from the start both went through. */
export async function expectFocusRing(page: Page): Promise<void> {
  const report = await page.evaluate(readFocusRing);
  expect(report.problem, 'the focused control shows a ring').toBeNull();
}

/** What `expectFocusRing` checks, read in the page in one go: where the focus is and, when it is on a
 *  control, what its ring is. Self-contained, for `page.evaluate`. `onPage` is false when the focus is on
 *  nothing or on the body. The control of the previous Tab stop is kept on `window`, so a focus that falls
 *  to the body because its control was taken out of the page is told apart from a focus that left the
 *  page past the last control. */
function readFocusRing(): { onPage: boolean; problem: string | null } {
  const memo = window as unknown as { yawmiLastStop?: Element };
  const el = document.activeElement;
  if (!el || el === document.body) {
    const last = memo.yawmiLastStop;
    if (last && !last.isConnected) return { onPage: false, problem: 'the focused control was taken out of the page and the focus fell to the body' };
    return { onPage: false, problem: 'nothing but the page has the focus' };
  }
  if (el === document.documentElement) return { onPage: true, problem: 'nothing but the page has the focus' };
  memo.yawmiLastStop = el;
  const name = `${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).split(' ')[0] : ''} «${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 24)}»`;
  const style = getComputedStyle(el);
  const width = parseFloat(style.outlineWidth);
  if (style.outlineStyle === 'none' || style.outlineStyle === 'hidden' || !(width > 0)) {
    return { onPage: true, problem: `${name} has no outline (style ${style.outlineStyle}, width ${style.outlineWidth}, shadow ${style.boxShadow})` };
  }
  if (width < 2) return { onPage: true, problem: `${name} has an outline thinner than 2 px (${style.outlineWidth})` };

  type Rgba = [number, number, number, number];
  const parse = (value: string): Rgba | null => {
    const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/.exec(value.trim());
    if (!m) return null;
    const alpha = m[4] === undefined ? 1 : m[5] ? Number(m[4]) / 100 : Number(m[4]);
    return [Number(m[1]), Number(m[2]), Number(m[3]), alpha];
  };
  // `top` drawn over `bottom`
  const over = (top: Rgba, bottom: Rgba): Rgba => {
    const a = top[3] + bottom[3] * (1 - top[3]);
    const mix = (i: 0 | 1 | 2): number => (a === 0 ? 0 : (top[i] * top[3] + bottom[i] * bottom[3] * (1 - top[3])) / a);
    return [mix(0), mix(1), mix(2), a];
  };
  const luminance = ([r, g, b]: Rgba): number => {
    const lin = (c: number): number => {
      const v = c / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };

  const ring = parse(style.outlineColor);
  if (!ring) return { onPage: true, problem: `${name}: cannot read the outline colour «${style.outlineColor}»` };
  if (ring[3] === 0) return { onPage: true, problem: `${name} has a transparent outline (${style.outlineColor})` };

  // What is behind the ring: the surfaces from the element's parent (its own, when the ring is drawn
  // inside it) up to the first opaque one; white when there is none.
  const layers: Rgba[] = [];
  const offset = parseFloat(style.outlineOffset);
  for (let node: Element | null = offset < 0 ? el : el.parentElement; node; node = node.parentElement) {
    const colour = parse(getComputedStyle(node).backgroundColor);
    if (colour && colour[3] > 0) layers.push(colour);
    if (colour && colour[3] >= 0.99) break;
  }
  let behind: Rgba = [255, 255, 255, 1];
  for (const layer of layers.reverse()) behind = over(layer, behind);
  const drawn = over(ring, behind);
  const [hi, lo] = [luminance(drawn), luminance(behind)].sort((a, b) => b - a) as [number, number];
  const ratio = (hi + 0.05) / (lo + 0.05);
  if (ratio < 3) return { onPage: true, problem: `${name}: the ring ${style.outlineColor} is ${ratio.toFixed(2)}:1 against its surroundings, under 3:1` };
  return { onPage: true, problem: null };
}

/** Tabs through the page, at most `limit` stops, and checks the ring at every stop: the keyboard user's
 *  whole path, not one hand-picked control. Returns how many stops it checked. */
export async function expectRingAtEveryTabStop(page: Page, limit = 30): Promise<number> {
  // One read per stop: where the focus is and what its ring is, at the same moment (PR 146 e2e: two reads
  // let a page that changed in between fail the second on a focus the first had seen on a control).
  await page.evaluate(() => {
    delete (window as unknown as { yawmiLastStop?: Element }).yawmiLastStop;
  });
  let stops = 0;
  for (let step = 0; step < limit; step += 1) {
    await page.keyboard.press('Tab');
    const report = await page.evaluate(readFocusRing);
    if (!report.onPage && report.problem === 'nothing but the page has the focus') break; // the focus left the page
    expect(report.problem, `the focused control shows a ring (Tab stop ${stops + 1})`).toBeNull();
    stops += 1;
  }
  return stops;
}
