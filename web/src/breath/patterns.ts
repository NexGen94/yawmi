// The six paced-breathing styles and the limits around them (design 9.5, controller ruling 5).
// Every style is an inhale and an exhale only: no hold phase anywhere. The rate of a style is 5 to
// 6.5 breaths a minute, one of four values. Widening any of this needs a safety review, not an edit
// of a constant; the server refuses a value past these limits too (422 `breath_limit`).

// The styles themselves and their check are in breath/styles.ts, which the home page imports alone (the
// rest of this file is the breath page's, and stays out of the first load: tests/chunks.test.ts).
import { PATTERNS, type PatternCode } from './styles';

export { isNamedStyle, isPatternCode, PATTERNS, type PatternCode } from './styles';

/** The two lines under the chosen style: when it fits, and what it may help with. Plain statements
 *  of use, no claim of treatment. PROPOSED TEXT: it waits for the product owner's approval before it
 *  is published (D-157 note 4); the labels up to the colon are the part the page draws stronger. */
export const PATTERN_COPY = {
  calm: ['متى: دقائق يومية قصيرة، أو قبل النوم.', 'قد يساعد على: الشعور بالهدوء والاسترخاء.'],
  focus: ['متى: قبل جلسة عمل أو دراسة.', 'قد يساعد على: صفاء الذهن والتركيز.'],
  sleep: ['متى: مساءً، قبل النوم.', 'قد يساعد على: تهيئة الجسم للهدوء قبل النوم.'],
  energize: ['متى: صباحاً، أو عند الشعور بالخمول.', 'قد يساعد على: الشعور بالنشاط واليقظة.'],
  unwind: ['متى: بعد يوم عمل أو مهمة طويلة.', 'قد يساعد على: الشعور بالاسترخاء وتهدئة الإيقاع.'],
  prepare: ['متى: قبل اجتماع أو مهمة تتطلب ثباتاً.', 'قد يساعد على: الثبات والتركيز.'],
} as const satisfies Record<keyof typeof PATTERNS, readonly [when: string, helps: string]>;

export const RATES = [5, 5.5, 6, 6.5] as const;

export type Rate = (typeof RATES)[number];

/** The two tests are recorded as breath sessions of their own `pattern`. The page now offers the
 *  hold test only: `exhale_test` stays here because the server still accepts it and the records
 *  already made are still read. */
export type TestCode = 'exhale_test' | 'hold_test';

/** The exhale-length test stops by itself here (design 9.5). */
export const EXHALE_MAX_SECONDS = 60;
/** The optional breath-hold test stops by itself here (design 9.5, ruling 5). */
export const HOLD_MAX_SECONDS = 30;

/** The shortest and the longest session, in minutes (design 7.3: `breath_prefs.minutes`). */
export const MIN_MINUTES = 1;
export const MAX_MINUTES = 10;
/** What a session lasts until the person chooses otherwise. */
export const DEFAULT_MINUTES = 5;

/** Always on the page, whatever the state of the data. */
export const SAFETY_TEXT =
  'يُوقَف التمرين عند الدوار أو التنميل. لا يُمارَس أثناء القيادة. وفي حال وجود مرض في القلب أو الرئة، أو حمل، أو اضطراب هلع، يُستشار طبيب.';

/** Above the button of the hold test. */
export const HOLD_NOTE = 'يمكن التوقف في أي لحظة';

export const PATTERN_CODES = Object.keys(PATTERNS) as PatternCode[];
