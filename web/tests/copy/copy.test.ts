import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { ADDRESS, GENDERED_THIRD, CLAIM, CLAIM_FILES, IMPERATIVE, JUDGEMENT, NOT_ADDRESS_KAF, NOT_GENDERED_STATE, NOT_IMPERATIVE, NOT_JUDGEMENT, problem, shortName, sourceFiles, src, strings } from './words';

// The one copy scan of the app (CLAIM in words.ts is the breathing page's alone). It replaces the
// four scans that lived in tests/ai, tests/review, tests/focus and tests/breath, each over its own
// list of files: this one reads every file under src/, so a page nobody named (the morning and
// evening forms were one) is scanned too (Task 20 N-1, Task 21 I-2).

const all = sourceFiles();
const named = all.map((f) => [shortName(f), f] as const);

describe('the copy scan reads the whole app', () => {
  it('reads every source file under src, and a non-trivial number of strings', () => {
    expect(all.length).toBeGreaterThan(200);
    expect(all.flatMap(strings).length).toBeGreaterThan(1500);
  });

  it('reads every page directory, and the files of the day forms among them', () => {
    const scanned = new Set(named.map(([name]) => name));
    for (const dir of readdirSync(join(src, 'pages')).filter((d) => statSync(join(src, 'pages', d)).isDirectory())) {
      expect([...scanned].some((n) => n.startsWith(`pages/${dir}/`)), `pages/${dir}`).toBe(true);
    }
    for (const must of ['pages/day/MorningForm.tsx', 'pages/day/EveningForm.tsx', 'pages/day/ClosureCard.tsx', 'shell/Sidebar.tsx', 'ui/Dialog.tsx', 'app.tsx']) {
      expect(scanned.has(must), must).toBe(true);
    }
  });

  it('has Arabic strings in the two day forms (a scan of nothing would pass)', () => {
    for (const form of ['pages/day/MorningForm.tsx', 'pages/day/EveningForm.tsx']) {
      expect(strings(join(src, form)).length, form).toBeGreaterThan(5);
    }
  });
});

describe('the scan catches what it is for (so a pass means something)', () => {
  it('an imperative, in the masculine and the feminine, whatever the page', () => {
    for (const planted of [
      'اكتب سؤالاً أو اختر واحداً',
      'سجّل مزاجك اليوم',
      'سجل مزاجك اليوم',
      'ولّد مراجعة الأسبوع',
      'ابدأ يومية الصباح',
      'أنشئ عادة',
      'اعرض المزيد',
      'راجع الأسبوع',
      'اكتب ملاحظة',
      'اختر عادة',
      'سجّلي المزاج',
      'ولّدي المراجعة',
      'ابدئي اليوم',
      'استعرض السجل',
      'شغّل التنبيه',
      'ابدأ الجلسة',
      'سجّل عادة',
      'حدّد هدفاً يومياً',
      'أوقف الخطة',
      'مدّد الجلسة',
      'قيّم التركيز',
      'فضّل الخطة',
      'سجّلي عادة',
      'احبس نفسك',
      'ازفر ببطء',
      'تنفّس بعمق',
      'تنفسي ببطء',
      'اشهق ثم ازفر',
      'خذي نفساً',
      'استنشق الهواء',
      'أوقفي التمرين',
      'استمر في الزفير',
      'احفظ اليومية',
      'أغلق اليوم',
      'اسأل',
      'اسألي',
      'اسأل، من أي مكان',
      'استشر طبيباً',
    ]) {
      expect(IMPERATIVE.test(planted), planted).toBe(true);
    }
  });

  it('a second-person form, with a pronoun or a suffix', () => {
    for (const planted of [
      'يمكنك الكتابة',
      'يمكنك التمديد',
      'يمكنكِ التوقف',
      'مزاجك اليوم',
      'كيف كان يومك',
      'أسبوعك',
      'عاداتك',
      'بياناتك',
      'أنت',
      'مراجعة لأسبوعك',
      'احبس نفسك',
      'نفسك',
      'هل تريد المتابعة',
      // V3-08 review: a question in the second person, in the masculine («تبدأ به»)
      'أي جانب تبدأ به؟',
      'ما الذي تريده اليوم',
      'أي وقت تفضّل',
      'ما تحب أن تبني',
      'تبدئين من هنا',
      // round 2: «في وقت تختاره» (the object form; the bare «تختار» stays a third person)
      'تذكير كل يوم في وقت تختاره',
      'في وقت تختارينه',
      // V3-12 review: the customize sheet said «في حسابك فيتبعانك على أجهزتك». The nouns, and a verb or a noun
      // that carries the reader as its attached «ـك» after a dual, a plural or a feminine ending.
      'يُحفظ الترتيب والإظهار في حسابك فيتبعانك على أجهزتك، والكثافة لهذا الجهاز وحده.',
      'في حسابك',
      'على أجهزتك',
      'لحسابك',
      'فيتبعانك',
      'يساعدونك على البدء',
      'على جهازك',
      'تمارينك',
      'في مكانك',
      'حسب رغبتك',
      'عندك',
      'معك',
      // the singular: a verb or a noun with the suffix after any letter
      'فيتبعك',
      'يساعدك',
      'يذكّرك',
      'بريدك',
      'اسمك',
      'هاتفك',
      'رأيكِ',
      'لحسابكَ',
    ]) {
      expect(ADDRESS.test(planted) || IMPERATIVE.test(planted), planted).toBe(true);
    }
  });

  it('a masculine third person standing for the reader', () => {
    for (const planted of ['ومن لديه مرض في القلب', 'جملة بكلمات صاحبها', 'تظهر عند صاحبه']) {
      expect(GENDERED_THIRD.test(planted), planted).toBe(true);
    }
    expect(GENDERED_THIRD.test('وفي حال وجود مرض في القلب، يُستشار طبيب.')).toBe(false);
  });

  it('praise and blame', () => {
    for (const planted of ['أسبوع ممتاز', 'أحسنت', 'رائع', 'مبروك', 'للأسف', 'لم تكمل الجلسة', 'برافو']) {
      expect(JUDGEMENT.test(planted), planted).toBe(true);
    }
  });

  it('a claim about health, on the breathing page', () => {
    expect(CLAIM.test('درجة صحية')).toBe(true);
    expect(CLAIM.test('عدد صحيح')).toBe(false);
  });

  it('spares the nouns, the labels and the impersonal sentences of the app', () => {
    for (const fine of [
      'يمكن عرض المزيد',
      'يمكن التوقف في أي لحظة',
      'السجل',
      'تسجيل المزاج',
      'بدء يومية الصباح',
      'توليد مراجعة الأسبوع',
      'إعادة التوليد',
      'عرض المزيد',
      'مراجعة الأسبوع',
      'ملخص الأشهر',
      'ذلك',
      'تلك',
      'للوعي الذاتي',
      'تسجيل عادة',
      'سُجّلت الدقائق في عادة',
      'تحديد هدف',
      'إيقاف',
      'تمديد',
      'تقييم التركيز',
      'تفضيل',
      'تفعيل',
      'بدء الحبس',
      'اختبار حبس النفس',
      'جلسة تنفّس',
      'يتوقف القياس وحده عند 60 ث',
      'انتهاء الزفير',
      'حبس النفس',
      'بدء',
      // Words that merely end in «ك» (V3-12): the suffix of address is read from its ending, not from the letter.
      'ذلك',
      'كذلك',
      'هناك',
      'وهناك',
      'تلك',
      'مبارك',
      'مشترك',
      'المالك',
      'يُترك',
      'فك',
      'بنك',
      'إدراك',
      'تحريك',
      'يشارك',
      'أملاك',
      'لذلك',
      'بذلك',
      'والمالك',
      'المشترك',
      'تحرّك',
      'يُشارِك',
      'يُحفظ الترتيب والإظهار في الحساب فيظهران على كل الأجهزة، والكثافة لهذا الجهاز وحده.',
    ]) {
      expect(IMPERATIVE.test(fine) || ADDRESS.test(fine) || JUDGEMENT.test(fine), fine).toBe(false);
    }
  });

  it('every word of the «ـك» root list is spared, bare and after a prefix (V3-12)', () => {
    for (const word of NOT_ADDRESS_KAF) {
      for (const form of [word, `و${word}`, `بال${word}`]) expect(ADDRESS.test(form), form).toBe(false);
    }
  });

  it('flags a planted imperative and a planted second person in any file, by name', () => {
    expect(problem('اكتب ملاحظة', 'pages/day/MorningForm.tsx')).toBe('imperative');
    expect(problem('يمكنك التعديل', 'pages/day/EveningForm.tsx')).toBe('second person');
    expect(problem('أسبوع ممتاز', 'pages/review/index.tsx')).toBe('judgement');
    expect(problem('متأخر بمحطة واحدة عن الوتيرة', 'pages/review/WeeklyReview.tsx')).toBe('gendered state');
    expect(problem('التأخر عن الوتيرة: محطة واحدة', 'pages/review/WeeklyReview.tsx')).toBeNull();
    expect(problem('تسجيل عادة', 'pages/day/MorningForm.tsx')).toBeNull();
  });

  it('a gendered state whatever marks sit on it (V3-12: «متقدّم» with a shadda passed)', () => {
    for (const planted of ['متقدم بمحطة', 'متقدّم بمحطة', 'متقدِّم', 'متأخّر عن الوتيرة', 'مُتأخِّر', 'مقصّر', 'مقصر']) {
      expect(problem(planted, 'pages/review/WeeklyReview.tsx'), planted).toBe('gendered state');
    }
    expect(problem('التقدّم على الوتيرة', 'pages/review/WeeklyReview.tsx')).toBeNull();
  });
});

describe('the exceptions are real', () => {
  it.each(NOT_IMPERATIVE.map((n) => [`${n.file}: ${n.text}`, n] as const))('%s is still said by its file (and only that file is spared)', (_label, n) => {
    expect(strings(join(src, n.file)).map((s) => s.trim())).toContain(n.text);
    expect(problem(n.text, n.file)).toBeNull();
    expect(problem(n.text, 'pages/day/MorningForm.tsx')).not.toBeNull();
  });
});

describe('the gendered-state exceptions are real (V3-12)', () => {
  it.each(NOT_GENDERED_STATE.map((n) => [`${n.file}: ${n.text}`, n] as const))('%s is still said by its file, and spared there only', (_label, n) => {
    expect(strings(join(src, n.file)).map((s) => s.trim())).toContain(n.text);
    expect(problem(n.text, n.file)).toBeNull();
    expect(problem(n.text, 'pages/review/WeeklyReview.tsx')).toBe('gendered state');
    expect(problem(`${n.text} بمحطة واحدة`, n.file)).toBe('gendered state');
  });
});

// D-177: «رائع» is the top word of the mood scale, a label the person picks for their own day. Spared there,
// as that exact string in that one file, and still judgement everywhere else.
describe('the judgement exception of the mood scale (D-177)', () => {
  it('is said by the mood scale and spared there only', () => {
    expect(NOT_JUDGEMENT).toEqual([{ file: 'pages/day/MoodScale.tsx', text: 'رائع' }]);
    expect(strings(join(src, 'pages/day/MoodScale.tsx')).map((s) => s.trim())).toContain('رائع');
    expect(problem('رائع', 'pages/day/MoodScale.tsx')).toBeNull();
  });

  it('still flags «رائع» in any other file, and in any other string of the mood scale', () => {
    expect(problem('رائع', 'pages/day/EveningForm.tsx')).toBe('judgement');
    expect(problem('رائع', 'pages/home/index.tsx')).toBe('judgement');
    expect(problem('رائع', 'pages/review/index.tsx')).toBe('judgement');
    expect(problem('يوم رائع', 'pages/day/MoodScale.tsx')).toBe('judgement');
    expect(problem('أحسنت', 'pages/day/MoodScale.tsx')).toBe('judgement');
  });

  it('spares the judgement rule only: the other rules still read that string', () => {
    expect(problem('اكتب رائع', 'pages/day/MoodScale.tsx')).toBe('imperative');
  });
});

describe('the strings of every file', () => {
  it.each(named)('%s has no gendered address and no judgement', (name, file) => {
    const bad = strings(file).filter((s) => problem(s, name) !== null);
    expect(bad).toEqual([]);
  });

  it.each(named.filter(([name]) => CLAIM_FILES.some((c) => name === c || name.startsWith(c))))(
    '%s never calls a result a mark or a health statement',
    (_name, file) => {
      const bad = strings(file).filter((s) => CLAIM.test(s));
      expect(bad).toEqual([]);
    },
  );

  it('the breathing files the claim rule reads are all there', () => {
    const claimed = named.filter(([name]) => CLAIM_FILES.some((c) => name === c || name.startsWith(c)));
    expect(claimed.length).toBeGreaterThan(12);
    expect(readFileSync(claimed[0]![1], 'utf8').length).toBeGreaterThan(0);
  });
});

describe('the meditation files (W14)', () => {
  const meditate = named.filter(([name]) => name.startsWith('meditate/') || name.startsWith('pages/meditate/'));

  it('are read by the scan (a pass means something)', () => {
    expect(meditate.length).toBeGreaterThanOrEqual(8);
    expect(meditate.flatMap(([, file]) => strings(file)).length).toBeGreaterThan(40);
  });

  // The static phrases of the meditation files: no promise of a cure or a feeling, no praise, no address, no
  // reference to a tool the product no longer has. O<number> and 2031 can be a user's own title, so they are
  // looked for in static text only; the fixtures of the tests use G- references.
  // The goal, breath and focus files W14 touched: no static text names an O-code, a year of the plan or a tool
  // the product no longer has (a user's own title may contain them: that is data, not a static string).
  it('the touched goals, breath and focus files hold no static O-code, 2031 or Notion', () => {
    const touched = named.filter(([name]) => /^(pages\/goals\/|goals\/|pages\/breath\/|breath\/|pages\/focus\/)/.test(name));
    expect(touched.length).toBeGreaterThan(30);
    for (const [name, file] of touched) {
      for (const s of strings(file)) expect(/O\d+|2031|Notion/.test(s), `${name}: ${s}`).toBe(false);
    }
  });

  it('meditate_copy_has_no_health_promise', () => {
    const banned = ['يعالج', 'يشفي', 'يخفّف القلق', 'أكملت العلاج', 'أحسنت', 'عزيزي', 'عزيزتي', 'Notion'];
    for (const [name, file] of meditate) {
      const text = readFileSync(file, 'utf8');
      for (const phrase of banned) expect(text.includes(phrase), `${name}: ${phrase}`).toBe(false);
      for (const s of strings(file)) expect(/O\d+|2031/.test(s), `${name}: ${s}`).toBe(false);
    }
  });
});
