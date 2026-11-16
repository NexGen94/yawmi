/* Group «الجلسات» (Phase 5): التركيز بكل مراحله، والتنفّس بكل مراحله، والتأمل (جولة المزايا).
   The idle pages keep the full shell; a running session owns the screen ('immersive'). */
import type { PageDef } from '@/router/types'
import BreathPage from './BreathPage'
import BreathSession from './BreathSession'
import FocusPage from './FocusPage'
import FocusSession from './FocusSession'
import MeditatePage from './MeditatePage'
import MeditateSession from './MeditateSession'

/* «4-7-8» after Arabic letters reads «8-7-4» without an isolate (see the title in mock.ts) */
const R478 = '\u20664-7-8\u2069'

export const routes: PageDef[] = [
  {
    id: 'focus', path: 'focus', title: 'التركيز', group: 'sessions', nav: 'focus', order: 1, component: FocusPage,
    index: [
      { label: 'التركيز · الخمول', to: 'focus', note: 'المدد، والمفضلة، و«بدء»، ودرجة اليوم، والساعات، والخطط' },
      { label: 'التركيز · بخطة من المفضلة', to: 'focus?plan=fp-write', note: 'سطر الخطة وسطر الهدف' },
      { label: 'التركيز · من هدف', to: 'focus?goal=g-o4-1', note: '«بدء تركيز» من تفاصيل الهدف' },
    ],
  },
  {
    id: 'focus/session', path: 'focus/session', title: 'جلسة التركيز', group: 'sessions', nav: 'focus', chrome: 'immersive', order: 2, component: FocusSession,
    index: [
      { label: 'التركيز · جارٍ', to: 'focus/session?demo=run', note: 'الحلقة والعدّاد، والنبتة، و«إنهاء»' },
      { label: 'التركيز · تجاوز الوقت', to: 'focus/session?demo=overflow', note: 'العدّاد يصعد، و«تمديد 5 دقائق»' },
      { label: 'التركيز · الختام', to: 'focus/session?demo=wrapup', note: 'التقييم، والخطوة التالية، و«حفظ الجلسة»' },
      { label: 'التركيز · ختام بعد ساعة من المقرر', to: 'focus/session?demo=long', note: '«حفظ بالمدة المقررة»' },
    ],
  },
  {
    id: 'breath', path: 'breath', title: 'التنفّس', group: 'sessions', nav: 'breath', aurora: 'breath', order: 3, component: BreathPage,
    index: [
      { label: 'التنفّس · الأساليب الخمسة', to: 'breath', note: 'الكرة، والأسلوب المقترح لهذه الساعة، و«بدء»، وعبارة الأمان، والبطاقات الخمس بقوة الدليل، والأسبوع، والاختباران' },
      { label: 'التنفّس · التنهّد الدوري', to: 'breath?method=cyclic-sigh', note: 'شهيقان ثم زفير طويل، وثوانٍ إرشادية مكتوب أنها إرشادية' },
      { label: 'التنفّس · الزفير الممتد', to: 'breath?method=long-exhale', note: 'أسلوب بلا حبس: عبارة الأمان الأساسية' },
      { label: 'التنفّس · تمرين الصندوق', to: 'breath?method=box', note: 'حبسان: سطر الحبس على البطاقة وعبارة الحبس تحت «بدء»' },
      { label: `التنفّس · تنفس ${R478}`, to: 'breath?method=four-seven-eight', note: 'حبس سبع ثوانٍ، ودليل ضعيف مسمّى بصراحة' },
    ],
  },
  {
    id: 'breath/session', path: 'breath/session', title: 'جلسة التنفّس', group: 'sessions', nav: 'breath', aurora: 'breath', chrome: 'immersive', order: 4, component: BreathSession,
    index: [
      { label: 'التنفّس · الجلسة', to: 'breath/session?demo=run', note: 'الكرة تتبع أطوار الأسلوب بثوانيها، والكلمة والعدّاد والدورة' },
      { label: 'التنفّس · التنهّد الدوري في الشهيق القصير', to: 'breath/session?demo=sigh', note: 'المراحل الثلاث: شهيق، وشهيق قصير، وزفير، بكلمتها وعدّادها' },
      { label: 'التنفّس · داخل الحبس', to: 'breath/session?demo=hold', note: `تنفس ${R478} في طور الحبس: الكرة ساكنة والعدّاد ينزل` },
      { label: 'التنفّس · بعد الجلسة', to: 'breath/session?demo=checkin', note: 'جلسة كاملة بدوراتها، والسؤال وخياراته الثلاثة و«تجاوز»' },
      { label: 'التنفّس · بعد جلسة موقوفة', to: 'breath/session?demo=early', note: 'أُوقفت قبل نهايتها: «لم تكتمل» ولا تُحسب في الأسبوع' },
    ],
  },
  {
    id: 'meditate', path: 'meditate', title: 'التأمل', group: 'sessions', nav: 'meditate', order: 5, component: MeditatePage,
    index: [
      { label: 'التأمل · الخمول', to: 'meditate', note: 'الرقم الكبير، والمدد الأربع و«مدة أخرى»، وجرس الفاصل، والصوت، وسطر العادة، و«بدء»، والأمان، والأسبوع' },
      { label: 'التأمل · كيف أتأمل؟', to: 'meditate?howto=1', note: 'الخطوات الست المصوّرة، والأخطاء الشائعة، والمدة، والأمان، والمصادر' },
      { label: 'التأمل · عادة اليوم غير مسجلة', to: 'meditate?demo=fresh', note: 'العادة «0 من 10»: إتمام جلسة 10 دقائق يؤشّرها مع «تراجع»' },
    ],
  },
  {
    id: 'meditate/session', path: 'meditate/session', title: 'جلسة التأمل', group: 'sessions', nav: 'meditate', chrome: 'immersive', aurora: 'none', order: 6, component: MeditateSession,
    index: [
      { label: 'التأمل · التهيئة', to: 'meditate/session?demo=settle', note: 'عدّ 10 ثوانٍ، وسطر الجلسة، و«بدء الآن»' },
      { label: 'التأمل · الجلسة', to: 'meditate/session?demo=run', note: 'المتبقي رقماً كبيراً، وخط السكون وعلامة الجرس، والسطر الثابت' },
      { label: 'التأمل · بعد الجلسة', to: 'meditate/session?demo=checkin', note: 'السؤال الواحد وأجوبته الثلاثة و«تجاوز»' },
      { label: 'التأمل · صعب أو مزعج', to: 'meditate/session?demo=checkin-hard', note: 'الجواب الثالث: سطر الأمان الهادئ و«حفظ الجلسة»' },
    ],
  },
]
