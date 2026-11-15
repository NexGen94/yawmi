/* «التأمل» (features round, N6): the values and words of the meditation page, verbatim from
   docs/research/meditation.md (§3.4 durations, §4.2–4.7, §5 copy). Fake and neutral; listed in the
   task report so the controller can fold what is shared into mock.ts. The habit and its target come
   from mock.ts (HABITS «meditate»): one source for 10 minutes and the weekly 70. */
import { HABITS } from '@/data/mock'

export const MEDITATE_HABIT = 'meditate'
const habit = HABITS.find((h) => h.code === MEDITATE_HABIT)!
/** «جلسة تأمل 10 دقائق» */
export const MEDITATE_HABIT_TITLE = habit.title
/** The habit's daily target, in minutes (10). */
export const MEDITATE_TARGET = habit.target

/** The four duration chips (R12), the default (the habit's target) and the «مدة أخرى» range. */
export const MEDITATE_MINUTES = [5, 10, 15, 20] as const
export const MEDITATE_DEFAULT_MINUTES = MEDITATE_TARGET
export const MEDITATE_MIN_MINUTES = 1
export const MEDITATE_MAX_MINUTES = 30
/** The weekly goal is the habit's target × 7 (70), not a new setting. */
export const MEDITATE_WEEK_TARGET = MEDITATE_TARGET * 7
/** Seconds of the settling phase before the minutes start (Insight Timer «Warm Up»). */
export const MEDITATE_SETTLE_SECONDS = 10

export type MeditateBell = 'none' | 'half' | 'every5'
export const MEDITATE_BELLS: { id: MeditateBell; label: string }[] = [
  { id: 'none', label: 'بلا' },
  { id: 'half', label: 'عند المنتصف' },
  { id: 'every5', label: 'كل 5 دقائق' },
]
/** «جرس عند المنتصف» for the session's head. */
export const BELL_WORD: Record<MeditateBell, string> = { none: 'بلا جرس فاصل', half: 'جرس عند المنتصف', every5: 'جرس كل 5 دقائق' }

/** The interval bells of a session, in seconds from its start (the start and end bells are always
 *  there and are not in this list). Every 5 minutes needs a session longer than 5 minutes. */
export function bellMarks(minutes: number, bell: MeditateBell): number[] {
  const total = minutes * 60
  if (bell === 'half') return minutes >= 2 ? [total / 2] : []
  if (bell === 'every5') {
    const out: number[] = []
    for (let t = 300; t < total; t += 300) out.push(t)
    return out
  }
  return []
}

/* ---------- words (research §5) ---------- */
export const MEDITATE_SAFETY = 'التأمل تمرين انتباه وليس علاجاً. يمكن التوقف في أي لحظة. وعند تكرر الانزعاج، أو مع صدمة نفسية أو قلق شديد، يُستحسن استشارة مختص.'
export const MEDITATE_BELL_TIP = 'جرس خفيف عند البدء وعند النهاية دائماً.'
export const MEDITATE_SOUND_LABEL = 'صوت الجرس'
export const MEDITATE_SOUND_HINT = 'عند الإيقاف تبقى علامة الجرس على الخط.'
export const MEDITATE_FIRST_TIP = '5 دقائق بداية كافية، ويمكن الزيادة تدريجياً.'
export const MEDITATE_POSTURE = 'الجلوس باستقامة، واليدان مرتخيتان، والعينان مغمضتان أو نظرة هادئة.'
export const MEDITATE_CUE = 'النفَس كما هو. عند الشرود: العودة بلطف.'
export const MEDITATE_BUSY = 'جلسة جارية الآن. تُنهى أولاً.'
export const MEDITATE_OFFLINE = 'الجلسة تعمل بلا اتصال وتُحفظ على هذا الجهاز. حفظ الاختيارات للمرة القادمة ينتظر الاتصال.'

export const MEDITATE_CHECKIN = {
  normal: 'الشرود جزء من التمرين، وكل عودة إلى النفَس تُحتسب.',
  question: 'كيف كان الذهن في هذه الجلسة؟',
  options: ['هادئ أغلب الوقت', 'يشرد ويعود', 'صعب أو مزعج'] as const,
  note: 'لا إجابة صحيحة هنا، وكل الأجوبة تُحتسب جلسة تأمل. تُحفظ ملاحظة شخصية مع الجلسة.',
  hard: 'قد يحدث ذلك أحياناً. يمكن تقصير الجلسات أو التوقف. وإن تكرر الانزعاج يُستحسن التحدث إلى مختص.',
  skip: 'تجاوز السؤال',
  offline: 'بلا اتصال: الجلسة وجوابها يُحفظان على هذا الجهاز، ويُرسلان عند عودة الاتصال.',
}
/** The answer that shows the calm safety note. */
export const MEDITATE_HARD = MEDITATE_CHECKIN.options[2]

/* ---------- «كيف أتأمل؟» (research §4.3) ---------- */
export type StepIcon = 'seat' | 'spine' | 'hand' | 'anchor' | 'return' | 'open'
export const MEDITATE_GUIDE_INTRO = 'طريقة أساسية لتأمل الانتباه إلى النفَس، تلخّص إرشادات برامج صحية وجامعية.'
export const MEDITATE_STEPS: { icon: StepIcon; title: string; text: string }[] = [
  { icon: 'seat', title: 'مقعد ثابت', text: 'الجلوس على كرسي أو وسادة بثبات. عند الجلوس على كرسي تكون القدمان مستويتين على الأرض.' },
  { icon: 'spine', title: 'ظهر مستقيم بلا تصلّب', text: 'الظهر منتصب دون شدّ، والكتفان مرتخيتان، والذقن مائلة قليلاً إلى الداخل. العينان مغمضتان، وإن لم يكن ذلك مريحاً فنظرة هادئة إلى نقطة قريبة على الأرض.' },
  { icon: 'hand', title: 'يدان مستريحتان', text: 'اليدان على الفخذين أو في الحضن، براحة مرتخية بلا شدّ في الأصابع.' },
  { icon: 'anchor', title: 'النفَس مرساة', text: 'توجيه الانتباه إلى النفَس كما هو، عند طرف الأنف أو في حركة البطن، موضعاً واحداً طوال الجلسة. بلا تحكّم في النفَس ولا تعميق له.' },
  { icon: 'return', title: 'عند شرود الذهن', text: 'الشرود طبيعي وجزء من التمرين، لا فشل. الملاحظة، ثم تسمية هادئة مثل «تفكير»، ثم العودة إلى النفَس. تتكرر العودة مرات كثيرة، وكل عودة تُحتسب.' },
  { icon: 'open', title: 'الختام', text: 'عند جرس النهاية: فتح العينين ببطء، وملاحظة الأصوات والجسم، ثم سكون قصير قبل العودة إلى اليوم.' },
]
/** Under step 4. */
export const MEDITATE_VS_BREATH = 'الفرق عن التنفّس: في التنفّس إيقاع محدد يُتَّبع، وفي التأمل يُترك النفَس على طبيعته ويُلاحَظ فقط.'
export const MEDITATE_MISTAKES: { lead: string; text: string }[] = [
  { lead: 'محاولة التحكم في النفَس', text: 'يُترك طبيعياً ويُلاحَظ فقط.' },
  { lead: 'الحكم على الجلسة بأنها جيدة أو سيئة', text: 'الشرود لا يعني فشلاً.' },
  { lead: 'مطاردة ذهن فارغ', text: 'لا يُطلب إيقاف الأفكار، بل ملاحظتها ثم العودة.' },
]
export const MEDITATE_DURATION_NOTE = 'البداية من 5 إلى 10 دقائق يومياً شائعة، ويمكن البدء بدقيقة أو دقيقتين، ثم الزيادة تدريجياً.'
/** Names only (no external link in the mock: research §7 q11). */
export const MEDITATE_SOURCES = ['Torbay NHS', 'UCLA MARC', 'NHS', 'NCCIH', 'Mindful.org']
