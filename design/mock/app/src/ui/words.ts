/* Arabic words the whole mock shares: ONE counted-noun helper (1 · 2 · 3–10 · 11+), and ONE list of
   month names. Before Phase 6 there were four copies of «minutesWord», two of «daysWord» and three of
   the months, and strings such as «1 أيام» or «2 جلسات» slipped through (06-review-design م-4).
   Use: countWord(3, 'يوم') → «3 أيام» · countWord(2, 'جلسة') → «جلستان» · countWord(2, 'دقيقة', 'acc')
   → «دقيقتين» («بدء التنفّس دقيقتين») · minutesWord(15) → «15 دقيقة». */

/** The forms of one counted noun. `one` is said with its number word («يوم واحد»). */
interface NounForms {
  one: string
  oneAcc?: string
  two: string
  twoAcc: string
  /** 3 to 10: the plural */
  few: string
  /** 11 and over (and fractions): the singular, accusative where it shows («يوماً») */
  many: string
}

const N = (one: string, two: string, twoAcc: string, few: string, many: string, oneAcc?: string): NounForms => ({ one, oneAcc, two, twoAcc, few, many })

export const NOUNS = {
  'دقيقة': N('دقيقة واحدة', 'دقيقتان', 'دقيقتين', 'دقائق', 'دقيقة'),
  'ثانية': N('ثانية واحدة', 'ثانيتان', 'ثانيتين', 'ثوانٍ', 'ثانية'),
  'ساعة': N('ساعة واحدة', 'ساعتان', 'ساعتين', 'ساعات', 'ساعة'),
  'يوم': N('يوم واحد', 'يومان', 'يومين', 'أيام', 'يوماً', 'يوماً واحداً'),
  'أسبوع': N('أسبوع واحد', 'أسبوعان', 'أسبوعين', 'أسابيع', 'أسبوعاً', 'أسبوعاً واحداً'),
  'جلسة': N('جلسة واحدة', 'جلستان', 'جلستين', 'جلسات', 'جلسة'),
  'مرة': N('مرة واحدة', 'مرتان', 'مرتين', 'مرات', 'مرة'),
  'بطاقة': N('بطاقة واحدة', 'بطاقتان', 'بطاقتين', 'بطاقات', 'بطاقة'),
  'عادة': N('عادة واحدة', 'عادتان', 'عادتين', 'عادات', 'عادة'),
  'تذكير': N('تذكير واحد', 'تذكيران', 'تذكيرين', 'تذكيرات', 'تذكيراً', 'تذكيراً واحداً'),
  'هدف كبير': N('هدف كبير واحد', 'هدفان كبيران', 'هدفين كبيرين', 'أهداف كبيرة', 'هدفاً كبيراً', 'هدفاً كبيراً واحداً'),
  'هدف': N('هدف واحد', 'هدفان', 'هدفين', 'أهداف', 'هدفاً', 'هدفاً واحداً'),
  'محطة': N('محطة واحدة', 'محطتان', 'محطتين', 'محطات', 'محطة'),
  'مصدر': N('مصدر واحد', 'مصدران', 'مصدرين', 'مصادر', 'مصدراً', 'مصدراً واحداً'),
  'أولوية': N('أولوية واحدة', 'أولويتان', 'أولويتين', 'أولويات', 'أولوية'),
  'نفس': N('نفس واحد', 'نفسان', 'نفسين', 'أنفاس', 'نفساً', 'نفساً واحداً'),
  'تسجيل': N('تسجيل واحد', 'تسجيلان', 'تسجيلين', 'تسجيلات', 'تسجيلاً', 'تسجيلاً واحداً'),
  'بند': N('بند واحد', 'بندان', 'بندين', 'بنود', 'بنداً', 'بنداً واحداً'),
  'سطر': N('سطر واحد', 'سطران', 'سطرين', 'أسطر', 'سطراً', 'سطراً واحداً'),
  'صف': N('صف واحد', 'صفان', 'صفين', 'صفوف', 'صفاً', 'صفاً واحداً'),
  // features round: tasks, notes and entries
  'مهمة': N('مهمة واحدة', 'مهمتان', 'مهمتين', 'مهام', 'مهمة'),
  'ملاحظة': N('ملاحظة واحدة', 'ملاحظتان', 'ملاحظتين', 'ملاحظات', 'ملاحظة'),
  'دورة': N('دورة واحدة', 'دورتان', 'دورتين', 'دورات', 'دورة'),
  /** a late item (محطة، مهمة، عادة: all feminine): «متأخرتان»، «5 متأخرات»، «12 متأخرة» */
  'متأخرة': N('متأخرة واحدة', 'متأخرتان', 'متأخرتين', 'متأخرات', 'متأخرة'),
} satisfies Record<string, NounForms>

export type Noun = keyof typeof NOUNS

/** «يوم واحد»، «يومان»، «3 أيام»، «11 يوماً»، «101 يوم»، «14.3 دقيقة». `acc` for a duration or an
 *  object («بدء تركيز دقيقتين»، «مضى يومين» is wrong, so pass it only where the grammar asks). A noun
 *  not in the table is written after the number as it is. */
/** The Arabic plural category of a count (CLDR via Intl.PluralRules): one · two · few (3–10, also 103…) · many (11–99, also 111…) · other. */
const AR_PLURAL = new Intl.PluralRules('ar')
export const arCategory = (n: number) => AR_PLURAL.select(n)

export function countWord(n: number, noun: Noun | string, gram: 'nom' | 'acc' = 'nom'): string {
  const f = (NOUNS as Record<string, NounForms>)[noun]
  if (!f) return `${n} ${noun}`
  if (!Number.isInteger(n)) return `${n} ${f.many}`
  if (n === 1) return gram === 'acc' ? (f.oneAcc ?? f.one) : f.one
  if (n === 2) return gram === 'acc' ? f.twoAcc : f.two
  if (n === 0) return `0 ${f.few}`
  const cat = arCategory(n)
  if (cat === 'few') return `${n} ${f.few}`
  if (cat === 'many') return `${n} ${f.many}`
  return `${n} ${noun}` // other: 100, 101, 102…
}

/** «متأخرة يوماً واحداً»: the ONE wording of lateness, for a task and a milestone («محطة») alike, both
 *  feminine (data/tasks.ts relativeDue and the mock's late milestones read it). */
export const lateWord = (days: number) => `متأخرة ${countWord(days, 'يوم', 'acc')}`

/** The noun alone after a number written apart from it (a big stat number and its unit, «+5»):
 *  3–10 the plural («دقائق»)، 11+ the singular («يوماً»)، 1 and 2 the plain singular («دقيقة»). */
export function unitAfter(n: number, noun: Noun | string): string {
  const f = (NOUNS as Record<string, NounForms>)[noun]
  if (!f) return noun
  const last = n % 100
  if (!Number.isInteger(n)) return f.many
  if (last >= 3 && last <= 10) return f.few
  if (n >= 11 && !(n >= 100 && last <= 2)) return f.many
  return noun
}

/** «دقيقة واحدة»، «دقيقتان»، «5 دقائق»، «15 دقيقة». */
export const minutesWord = (n: number, gram: 'nom' | 'acc' = 'nom') => countWord(n, 'دقيقة', gram)

/** The weekdays in full, Sunday first (the calendar's spoken names). */
export const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'] as const

/** The Gregorian months, one list for every page. */
export const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'] as const

/** «قوة العادة» in words (م1، W8): a growing scale, never a verdict. The EMA strength moves a little
 *  with one missed day (Lally 2010), so the words say where the habit is, not how the person did.
 *  No «ضعيفة»، no red: the lowest tier is «تتشكّل». */
export function strengthWord(s: number): string {
  const n = Math.round(s)
  if (n >= 85) return `ثابتة بنسبة ${n}%`
  if (n >= 70) return `قوية بنسبة ${n}%`
  if (n >= 50) return `تتقوّى بنسبة ${n}%`
  if (n > 0) return `تتشكّل بنسبة ${n}%`
  return 'جديدة: تتكوّن مع الأيام'
}
