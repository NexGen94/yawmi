import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

// The one copy scan of the app (CLAUDE.md, design section 4): no gendered address anywhere a person
// reads. Labels are nouns («تسجيل عادة»), sentences are impersonal, and nothing praises or blames.
// This file is the one list of words. Before Task 24 four tests kept their own copies of it (AI,
// review, focus, breath), and a page that no test named (the day forms) was not scanned at all.

export const src = resolve(import.meta.dirname, '..', '..', 'src');

/** Every file of `src` the scan reads: all TypeScript and TSX but the generated API types. */
export function sourceFiles(dir: string = src): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return (name.endsWith('.ts') || name.endsWith('.tsx')) && !name.endsWith('.d.ts') ? [full] : [];
  });
}

/** The path of a source file as the tests print it: `pages/day/MorningForm.tsx`. */
export function shortName(file: string): string {
  return relative(src, file).split(sep).join('/');
}

/** The text of every string literal and every JSX text line of a source file that has Arabic in it. */
export function strings(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const out: string[] = [];
  for (const m of text.matchAll(/(['"`])((?:\\.|(?!\1).)*)\1/g)) out.push(m[2] ?? '');
  for (const m of text.matchAll(/>\s*([^<>{}\n]*[؀-ۿ][^<>{}\n]*)\s*</g)) out.push(m[1] ?? '');
  for (const m of text.matchAll(/^\s*([^<>{}\n/*]*[؀-ۿ][^<>{}\n]*)$/gm)) out.push(m[1] ?? '');
  return out.filter((s) => /[؀-ۿ]/.test(s));
}

// Imperative verbs of address, masculine then feminine, that a label or a sentence must not start
// with. One group per page that asked for it, so a verb is easy to find and to add.
const IMPERATIVE_VERBS = [
  // The shared base.
  'اكتب|اكتبي|اختر|اختاري|أدخل|ادخل|أدخلي|اضغط|اضغطي|انقر|انقري|تأكد|تأكدي|تحقق|تحققي|جرّب|جرب|جربي|حاول|حاولي',
  // «اسأل» was in the header, the menu, the drawer and a page title before anyone caught it (R-handover M-19).
  'اسأل|اسألي|اسأله|استشر|استشيري|استفسر|استفسري',
  'أعد|أعيدي|اترك|اتركي|اقرأ|اقرئي|ارجع|ارجعي|افتح|افتحي|أغلق|أغلقي|انتظر|انتظري|تابع|تابعي|اضف|أضف|أضيفي|احفظ|احفظي|احذف|احذفي',
  // The review pages: the verbs of their buttons and of the app's core action.
  'سجّل|سجل|سجّلي|سجلي|ولّد|ولدي|ولّدي|ابدأ|ابدئي|أنشئ|أنشئي|اعرض|اعرضي|راجع|راجعي|استعرض|استعرضي|شغّل|شغّلي|شغل|شغلي',
  // The focus page.
  'أنهِ|أنهي|خذ|خذي|استمر|استمري|ركّز|ركز|ركزي|حدّد|حدّدي|أوقف|أوقفي|مدّد|مدّدي|قيّم|قيّمي|فضّل|فضّلي|فعّل|فعّلي',
  // The breathing page.
  'توقف|توقفي|استرح|استريحي|تنفسي|تنفّسي|ازفر|ازفري|اشهق|اشهقي|احبس|احبسي|استنشق|استنشقي',
].join('|');

/** The imperative forms. `تنفّس` alone is also the noun's stem, so it counts only as a whole string. */
export const IMPERATIVE = new RegExp(
  String.raw`(^|[\s«(])(${IMPERATIVE_VERBS})(?=[\s»).,:؟؛،]|$)|^\s*(?:تنفّس|تنفس)(?=[\s»).,:؟؛،]|$)`,
);

/** An Arabic letter or a mark on it (harakat, shadda, tatweel): one letter of a word, with what sits on it. */
const LETTER = '[\u0621-\u064A\u0640\u064B-\u0652]';

/** A word matched whatever marks sit on its letters (V3-12 review: «متقدّم», with a shadda, passed a rule written
 *  as «متقدم»): each letter may carry harakat, a shadda or a tatweel. */
function loose(word: string): string {
  return [...word].map((ch) => `${ch}[\u0640\u064B-\u0652]*`).join('');
}

// Second-person pronouns and verb endings, and the attached suffix on the nouns the app names. A blanket «ـك»
// would also match ذلك, تلك, هناك, مبارك and يُترك, so the suffix is read two ways only: on the nouns of an
// explicit list, and after an ending that a word whose root ends in «ك» does not have (V3-12 review: «في حسابك
// فيتبعانك على أجهزتك» passed the scan): a dual or plural («يتبعانك», «يساعدونك», «تمارينك») or a feminine «ـة»
// that turns into «ـت» before the suffix («أجهزتك», «رغبتك»).
const ADDRESS_SUFFIX = `${LETTER}+(?:ان|ون|ين)كِ?|${LETTER}{2,}تكِ?`;

const ADDRESS_WORDS = [
  'أنت|أنتِ|لك|لكِ|عليك|عليكِ|ضدك|ضدّك|بإمكانك|يمكنك|يمكنكِ|تستطيع|تستطيعين|هل تريد|هل تريدين',
  // Prepositions that carry the reader («عندك», «معك»).
  'عندك|عندكِ|معك|معكِ|منك|منكِ|عنك|عنكِ|إليك|إليكِ|فيك|فيكِ|بك|بكِ',
  // Present verbs of address that the app's own third person never says (V3-08 review: «أي جانب تبدأ به؟»).
  // «تحتاج» and the bare «تختار» are left out: «الأيام المحددة تحتاج يوماً» is a third person; «وقت تختاره» is not.
  'تبدأ به|تبدئين|تريد|تريده|تريدين|تحب|تحبين|تفضّل|تفضل|تفضلين|تفضّلين|تختاره|تختارينه|تختارها|تختارينها',
  '[لبوف]?(?:مزاجك|يومك|يوميتك|يومياتك|أسبوعك|عاداتك|عادتك|بياناتك|أهدافك|هدفك|ملاحظاتك|مراجعتك|وقتك|أيامك|مشاعرك|جلستك|تركيزك|نفسك|نفسكِ|رسالتك|رؤيتك|خطتك|شهرك|سؤالك|أسئلتك|إجابتك|كلماتك|حسابك|حسابكِ|جهازك|جهازكِ|أجهزتك|أجهزتكِ)',
  ADDRESS_SUFFIX,
].join('|');
export const ADDRESS = new RegExp(String.raw`(^|[\s«(])(${ADDRESS_WORDS})(?=[\s»).,:؟؛،]|$)`);

/** A masculine third person standing for «the reader»: «ومن لديه» and «صاحبها» say a man's name for
 *  everyone (R-handover M-19). Impersonal forms («وفي حال وجود», «يُستشار») are the way out. */
export const GENDERED_THIRD = /(^|[\s«(])(?:ومن لديه|من لديه|ومن كان|صاحبها|صاحبه|بكلمات صاحبها)(?=[\s»).,:؟؛،]|$)/;

/** A sentence that opens with a masculine state of the reader («متأخر بمحطة…», V3-09 review): it says a man for
 *  everyone and reads as a verdict. A noun of the state is the way out («التأخر عن الوتيرة: …»). */
export const GENDERED_STATE = new RegExp(
  String.raw`^\s*(?:${['متأخر', 'متقدم', 'مقصر'].map(loose).join('|')})(?=[\s»).,:؟؛،]|$)`,
);

/** Praise and blame: the app says what happened and nothing more. */
export const JUDGEMENT = /(^|[\s«(])(ممتاز|رائع|أحسنت|أحسنتِ|مبروك|برافو|فاشل|كسول|تقصير|مقصّر|إهمال|للأسف|لم تُكمل|لم تكمل)(?=[\s»).,:؟؛،]|$)/;

/** The breathing page alone: a mark, a rating, or a claim about health. The tests give a personal
 *  number and nothing more (design 4.1, ruling 5). */
export const CLAIM = /درجة|صحي(?!ح)|صحة|تشخيص|علاج|مرضي|طبيعي|غير طبيعي|ممتاز|ضعيف/;

/** The files `CLAIM` applies to. */
export const CLAIM_FILES = ['breath/', 'pages/breath/', 'charts/BreathBubble.tsx', 'pages/settings/TargetsSection.tsx', 'meditate/', 'pages/meditate/'];

/** Strings that look like an imperative but are a noun or a past form, by file: «تحقق هدف الفترة»
 *  is «the goal of the period was met», «سجل التعديلات» is «the edit log». Each entry is tied to the
 *  file that says it, and the test fails when the file stops saying it, so the list cannot rot. */
export const NOT_IMPERATIVE: readonly { file: string; text: string }[] = [
  { file: 'habits/HabitRow.tsx', text: 'تحقق هدف الفترة' },
  { file: 'pages/habits/detail.tsx', text: 'تحقق هدف الفترة' },
  { file: 'pages/habits/PeriodMarks.tsx', text: 'تحقق' },
  // «ما تحقق»: «what was reached», the heading of the reached milestones of «إنجازاتي» (V3-08).
  { file: 'pages/habits/achievements.tsx', text: 'ما تحقق' },
  { file: 'pages/goals/detail.tsx', text: 'سجل التعديلات' },
  // The exact D-106 string of the focus page (م10): an imperative, allowed as the one D-106 exception. It is an
  // optional link to the breathing page, never a gate.
  { file: 'pages/focus/index.tsx', text: 'تنفّس أولاً' },
];

/** Strings spared the judgement rule only (the other rules still read them), as one exact string in one file. */
export const NOT_JUDGEMENT: readonly { file: string; text: string }[] = [
  // D-177: a label the person picks for their own day, not praise from the app (the top step of the mood scale).
  { file: 'pages/day/MoodScale.tsx', text: 'رائع' },
];

/** Strings spared the gendered-state rule only, as one exact string in one file: «متقدّم» there is not the reader. */
export const NOT_GENDERED_STATE: readonly { file: string; text: string }[] = [
  // The count of goals ahead of their pace on the cycle card, beside «على الوتيرة» and «خلف الوتيرة» (V3-12).
  { file: 'pages/goals/CycleCard.tsx', text: 'متقدّم' },
  // «Advanced»: the fold of the habit editor that holds the older period, the exact target and the schedule.
  { file: 'pages/habits/editor.tsx', text: 'متقدّم' },
];

/** The first problem found in a string of `file` (a path from `src`), or `null`. */
export function problem(text: string, file: string): string | null {
  if (NOT_IMPERATIVE.some((n) => n.file === file && n.text === text.trim())) return null;
  if (IMPERATIVE.test(text)) return 'imperative';
  if (ADDRESS.test(text)) return 'second person';
  if (GENDERED_THIRD.test(text)) return 'gendered third person';
  if (GENDERED_STATE.test(text) && !NOT_GENDERED_STATE.some((n) => n.file === file && n.text === text.trim())) return 'gendered state';
  if (JUDGEMENT.test(text) && !NOT_JUDGEMENT.some((n) => n.file === file && n.text === text.trim())) return 'judgement';
  return null;
}
