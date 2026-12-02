// The AI lines the person hid, remembered on this device (localStorage, never the server): keyed by
// day and kicker (and the line's place), so tomorrow's lines are new. Storage may be blocked or full: every
// read and write is guarded, and the page keeps the choice in memory for the visit.

const KEY = 'yawmi.ai-hidden';
/** Only the latest keys are kept: a key is useful for one day. */
const KEEP = 60;

export function readHidden(): Set<string> {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed: unknown = raw === null ? [] : JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

export function writeHidden(keys: ReadonlySet<string>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify([...keys].slice(-KEEP)));
  } catch {
    /* storage blocked: for this visit only */
  }
}

/** The key of one line: `2026-11-10|رؤية الصباح|0`. */
export const lineKey = (day: string, kicker: string, index: number): string => `${day}|${kicker}|${index}`;
