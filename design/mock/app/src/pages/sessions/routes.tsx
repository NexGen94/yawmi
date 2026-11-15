/* Group «الجلسات» (Phase 5): التركيز بكل مراحله، والتنفّس بكل مراحله، والتأمل (جولة المزايا).
   The idle pages keep the full shell; a running session owns the screen ('immersive'). */
import type { PageDef } from '@/router/types'
import BreathPage from './BreathPage'
import BreathSession from './BreathSession'
import FocusPage from './FocusPage'
import FocusSession from './FocusSession'
import { Placeholder } from '@/shell'

/* (features round, N6) «التأمل», the third session: registered as placeholders so the switch, the tab
   bar, the rail, the side panel and the session bar work end to end; the meditation task replaces both
   components (MeditatePage, MeditateSession) and adds the demo entries to `index`. */
function MeditatePlaceholder() {
  return <Placeholder title="التأمل" note="مؤقت بجرس، وشرح «كيف أتأمل؟»، وسؤال واحد بعد الجلسة." />
}
function MeditateSessionPlaceholder() {
  return <Placeholder title="جلسة التأمل" back="meditate" crumbs={[{ label: 'التأمل', to: 'meditate' }, { label: 'الجلسة' }]} note="الجلسة تبدأ من صفحة التأمل." />
}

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
      { label: 'التنفّس · الأساليب الأربعة', to: 'breath', note: 'الكرة، والأسلوب المقترح لهذه الساعة، و«بدء»، وعبارة الأمان، والبطاقات الأربع، والأسبوع، والاختباران' },
      { label: 'التنفّس · الزفير الممتد', to: 'breath?method=long-exhale', note: 'أسلوب بلا حبس: عبارة الأمان الأساسية' },
      { label: 'التنفّس · تمرين الصندوق', to: 'breath?method=box', note: 'حبسان: سطر الحبس على البطاقة وعبارة الحبس تحت «بدء»' },
      { label: 'التنفّس · تنفس 4-7-8', to: 'breath?method=four-seven-eight', note: 'حبس سبع ثوانٍ، ودليل ضعيف مسمّى بصراحة' },
    ],
  },
  {
    id: 'breath/session', path: 'breath/session', title: 'جلسة التنفّس', group: 'sessions', nav: 'breath', aurora: 'breath', chrome: 'immersive', order: 4, component: BreathSession,
    index: [
      { label: 'التنفّس · الجلسة', to: 'breath/session?demo=run', note: 'الكرة تتبع أطوار الأسلوب بثوانيها، والكلمة والعدّاد والدورة' },
      { label: 'التنفّس · داخل الحبس', to: 'breath/session?demo=hold', note: 'تنفس 4-7-8 في طور الحبس: الكرة ساكنة والعدّاد ينزل' },
      { label: 'التنفّس · بعد الجلسة', to: 'breath/session?demo=checkin', note: 'جلسة كاملة بدوراتها، والسؤال وخياراته الثلاثة و«تجاوز»' },
      { label: 'التنفّس · بعد جلسة موقوفة', to: 'breath/session?demo=early', note: 'أُوقفت قبل نهايتها: «لم تكتمل» ولا تُحسب في الأسبوع' },
    ],
  },
  {
    id: 'meditate', path: 'meditate', title: 'التأمل', group: 'sessions', nav: 'meditate', order: 5, component: MeditatePlaceholder,
    index: [{ label: 'التأمل', to: 'meditate', note: 'صفحة مؤقتة حتى تُبنى صفحة التأمل' }],
  },
  {
    id: 'meditate/session', path: 'meditate/session', title: 'جلسة التأمل', group: 'sessions', nav: 'meditate', chrome: 'immersive', aurora: 'none', order: 6, component: MeditateSessionPlaceholder,
    index: [{ label: 'التأمل · الجلسة', to: 'meditate/session', note: 'صفحة مؤقتة حتى تُبنى الجلسة' }],
  },
]
