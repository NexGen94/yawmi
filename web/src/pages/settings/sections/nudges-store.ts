// The smart nudges (V2-P8): their tone, how many a day at most, and the quiet hours. The person's, kept on
// this device and sent to their other devices like the quick rail (settings/synced.ts, key `nudges`). Kept
// and shown only: no nudge is sent from them yet.

import { syncedStore } from '../../../settings/synced';

export type NudgeTone = 'calm' | 'direct';

export interface Nudges {
  tone: NudgeTone;
  /** 0 (none) to 5. */
  daily_limit: number;
  /** HH:mm; a window that passes midnight when `quiet_from` is the later clock, none when the two are equal. */
  quiet_from: string;
  quiet_to: string;
}

export const MAX_NUDGES_PER_DAY = 5;
export const NUDGE_DEFAULTS: Readonly<Nudges> = Object.freeze({ tone: 'calm', daily_limit: 2, quiet_from: '22:00', quiet_to: '07:00' });

/** A whole clock, as the server takes it: two ASCII digits each, 00:00 to 23:59. */
export const isClock = (value: unknown): value is string => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

/** A kept value made whole: a field that is not one is the default's. */
export function readNudges(saved: unknown): Nudges {
  const value = typeof saved === 'object' && saved !== null ? (saved as Record<string, unknown>) : {};
  const limit = value.daily_limit;
  return {
    tone: value.tone === 'direct' || value.tone === 'calm' ? value.tone : NUDGE_DEFAULTS.tone,
    daily_limit: Number.isInteger(limit) && (limit as number) >= 0 && (limit as number) <= MAX_NUDGES_PER_DAY ? (limit as number) : NUDGE_DEFAULTS.daily_limit,
    quiet_from: isClock(value.quiet_from) ? value.quiet_from : NUDGE_DEFAULTS.quiet_from,
    quiet_to: isClock(value.quiet_to) ? value.quiet_to : NUDGE_DEFAULTS.quiet_to,
  };
}

// Three nudges as they would read, in each tone. None blames, none addresses a man or a woman.
const EXAMPLES: Record<NudgeTone, readonly string[]> = {
  calm: [
    'إن كان الوقت مناسباً، فدقيقتان من القراءة تكفيان اليوم.',
    'لم يُسجَّل الماء اليوم بعد، ولا بأس، فالتسجيل متاح في أي وقت.',
    'يوم مزدحم؟ خطوة صغيرة واحدة تكفي لإبقاء العادة حيّة.',
  ],
  direct: [
    'القراءة: دقيقتان الآن.',
    'الماء: لم يُسجَّل بعد. تسجيله يأخذ ثانية.',
    'خطوة اليوم: عشر دقائق تركيز، والبداية الآن.',
  ],
};

export const nudgeExamples = (tone: NudgeTone): string[] => [...EXAMPLES[tone]];

const store = syncedStore({
  kv: 'nudges',
  key: 'nudges',
  fallback: (): Nudges => ({ ...NUDGE_DEFAULTS }),
  read: readNudges,
  fromServer: (value): Nudges => readNudges(value),
  toServer: (value: Nudges) => ({ ...value }),
});

/** The nudges in force and a way to change them; the component draws again on every change. */
export function useNudges(): { nudges: Nudges; update(next: Nudges): void } {
  return { nudges: store.use(), update: store.update };
}
