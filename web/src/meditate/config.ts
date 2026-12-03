// What a meditation session is made of (design W14, H-13 section 4): the lengths offered, the limits the
// server also checks, the interval bell and the words of the page. The words live here so one scan
// (tests/copy) reads them all: nothing in them treats, promises or praises.

/** The chips of the length, in minutes. */
export const DURATIONS = [5, 10, 15, 20] as const;
/** What a session lasts until the person chooses otherwise. */
export const DEFAULT_MINUTES = 10;
/** «مدة أخرى»: from one minute to half an hour. The server accepts up to an hour (0 to 3600 seconds). */
export const MIN_MINUTES = 1;
export const MAX_MINUTES = 30;
/** The settling before the minutes start; it is not counted. */
export const SETTLE_SECONDS = 10;
/** The one practice the web offers: silent meditation (H-13's example). The server holds it as free text. */
export const PRACTICE = 'silent';
/** No calm session is longer than an hour (the server refuses more). */
export const MAX_SECONDS = 3600;
/** The seconds a session must reach to be a session at all: under it nothing happened. */
export const MIN_RECORDED_SECONDS = 1;

export type BellChoice = 'none' | 'half' | 'every5';

export const BELLS: readonly { value: BellChoice; label: string }[] = [
  { value: 'none', label: 'بلا' },
  { value: 'half', label: 'عند المنتصف' },
  { value: 'every5', label: 'كل 5 دقائق' },
];

/** The interval bells of a session, in seconds from its start. The bell at the start and the one at the
 *  end are always there and are not in this list; «كل 5 دقائق» needs a session longer than five minutes. */
export function bellMarks(minutes: number, bell: BellChoice): number[] {
  const total = minutes * 60;
  if (bell === 'half') return minutes >= 2 ? [total / 2] : [];
  if (bell === 'every5') {
    const marks: number[] = [];
    for (let t = 300; t < total; t += 300) marks.push(t);
    return marks;
  }
  return [];
}

/** Shown under the start and on the page in every state. */
export const SAFETY_TEXT =
  'التأمل تمرين للانتباه. يمكن التوقف في أي لحظة. وإن تكرر الانزعاج، أو مع صدمة نفسية أو قلق شديد، يُستحسن استشارة مختص.';

export const POSTURE = 'الجلوس باستقامة، واليدان مرتخيتان، والعينان مغمضتان أو نظرة هادئة.';
export const CUE = 'النفَس كما هو. عند الشرود: العودة بلطف.';

export const CHECKIN = {
  intro: 'الشرود جزء من التمرين، وكل عودة إلى النفَس تُحتسب.',
  question: 'كيف كان الذهن في هذه الجلسة؟',
  note: 'لا إجابة صحيحة هنا، وكل الأجوبة تُحتسب جلسة تأمل. يُحفظ الجواب مع الجلسة.',
  /** Under the third answer: said calmly, with a way out and no diagnosis. */
  hard: 'قد يحدث ذلك أحياناً. يمكن الاكتفاء بجلسات أقصر أو التوقف. وإن تكرر الانزعاج يُستحسن التحدث إلى مختص.',
  skip: 'تجاوز السؤال',
  offline: 'بلا اتصال: الجلسة وجوابها يُحفظان على هذا الجهاز، ويُرسلان عند عودة الاتصال.',
} as const;

/** The answers, in the mock's words, mapped onto the server's closed set `feeling`. */
export const ANSWERS = [
  { label: 'هادئ أغلب الوقت', feeling: 'calmer' },
  { label: 'يشرد ويعود', feeling: 'same' },
  { label: 'صعب أو مزعج', feeling: 'tense' },
] as const;
