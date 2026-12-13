/* Group «المراجعة واسأل والإعدادات» (Phase 5): المراجعة (الأسبوع، والسجل، والمزاج)، و«اسأل» (الصفحة،
   والورقة في 390، والدرج في 768 و1440، والموافقة، والجواب بمصادره، والذاكرة)، والإعدادات بمجموعاتها
   الأربع، وحالة «نسخة جديدة متاحة». `layers.ask` is the body the shell puts in the sheet and the drawer. */
import type { PageDef } from '@/router/types'
import type { ShellLayers } from '@/router/router'
import AskPage from './AskPage'
import { AskBody } from './AskPanel'
import ReviewPage from './ReviewPage'
import SettingsPage from './SettingsPage'

export const routes: PageDef[] = [
  {
    id: 'review', path: 'review', title: 'المراجعة', group: 'review-ask-settings', nav: 'review', order: 1, component: ReviewPage,
    index: [
      { label: 'المراجعة · الأسبوع', to: 'review', note: '«توليد مراجعة الأسبوع» يطلب الموافقة أول مرة، ثم الفقرة بمصادرها' },
      { label: 'المراجعة · السجل', to: 'review?tab=journal', note: 'خط زمني مجمّع بالأسبوع، واليوم في أوله' },
      { label: 'المراجعة · المزاج', to: 'review?tab=mood', note: '7 أيام أو 30 يوماً، والترابط، وشبكة السنة' },
    ],
  },
  {
    id: 'ask', path: 'ask', title: 'اسأل', group: 'review-ask-settings', nav: 'ask', hideAsk: true, order: 2, component: AskPage,
    index: [
      { label: 'اسأل · الصفحة', to: 'ask', note: 'الورقة (390) والدرج (768، 1440) من الزر الدائري أو Ctrl+J: المحتوى نفسه' },
      { label: 'اسأل · الموافقة أول مرة', to: 'ask?q=2', note: 'سؤال جاهز قبل الموافقة: الموافقة خطوة داخل اللوحة' },
      { label: 'اسأل · الجواب بمصادره', to: 'ask?q=2&consent=1', note: 'سطران، «من أيام»، بطاقات المصدر، «أسئلة أخرى»، «حفظ في الذاكرة»' },
    ],
  },
  {
    id: 'settings', path: 'settings', title: 'الإعدادات', group: 'review-ask-settings', nav: 'settings', order: 3, component: SettingsPage,
    index: [
      { label: 'الإعدادات · أنا', to: 'settings', note: 'رسالتي ورؤيتي، والأهداف الرقمية' },
      { label: 'الإعدادات · التذكيرات', to: 'settings?section=reminders' },
      { label: 'الإعدادات · الإشعارات مفعّلة', to: 'settings?section=reminders&push=on', note: '«إيقاف الإشعارات على هذا الجهاز» مع التأكيد' },
      { label: 'الإعدادات · الذكاء', to: 'settings?section=ai', note: 'الموافقة، وأسلوب الرد، والعدسات، والذاكرة وإعادة ضبطها' },
      { label: 'الإعدادات · الجهاز والعرض', to: 'settings?section=device' },
      { label: 'تنبيه «نسخة جديدة متاحة»', to: 'settings?section=device&update=1', note: 'يشغّل شريط القشرة، وسطره في «هذا الجهاز»' },
    ],
  },
]

export const layers: Partial<ShellLayers> = { ask: AskBody }
