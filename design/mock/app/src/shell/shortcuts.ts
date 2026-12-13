/* The keyboard shortcuts that exist, one list for the dialog («؟») and the settings page. Nothing is
   listed that the shell does not do. `single`: a one-key shortcut (the setting «اختصارات الحرف الواحد»
   turns it off); `then`: pressed one after the other, not together. */
export interface Shortcut { keys: string[]; does: string; single?: boolean; then?: boolean; alt?: boolean }
/** the word between two keys: «ثم» (a sequence), «أو» (alternatives), «+» (a chord) */
export const keySep = (s: Shortcut) => (s.then ? 'ثم' : s.alt ? 'أو' : '+')
export const SHORTCUT_GROUPS: { title: string; items: Shortcut[] }[] = [
  {
    title: 'التنقل',
    items: [
      { keys: ['G', 'H'], does: 'الرئيسية', single: true, then: true },
      { keys: ['G', 'D'], does: 'اليوم', single: true, then: true },
      { keys: ['G', 'C'], does: 'التقويم', single: true, then: true },
      { keys: ['G', 'A'], does: 'العادات', single: true, then: true },
      { keys: ['G', 'T'], does: 'المهام', single: true, then: true },
      { keys: ['G', 'O'], does: 'الأهداف', single: true, then: true },
    ],
  },
  {
    title: 'الفعل',
    items: [
      { keys: ['N'], does: 'تسجيل عادة', single: true },
      { keys: ['Ctrl', 'K'], does: 'لوحة الأوامر والإضافة السريعة، من أي مكان' },
      { keys: ['Ctrl', 'J'], does: 'اسأل، من أي مكان' },
      { keys: ['/'], does: 'اسأل، خارج الحقول', single: true },
      { keys: ['Alt', 'Z'], does: 'تراجع عن آخر فعل ما دام تنبيهه ظاهراً' },
      { keys: ['؟'], does: 'هذه النافذة', single: true },
      { keys: ['Esc'], does: 'إغلاق النافذة أو اللوحة' },
    ],
  },
  {
    title: 'التقويم',
    items: [
      { keys: ['←', '→'], does: 'يوم بعد يوم (اليمين هو الأقدم)', alt: true },
      { keys: ['↑', '↓'], does: 'أسبوع إلى الوراء أو الأمام', alt: true },
      { keys: ['PageUp', 'PageDown'], does: 'الشهر السابق أو التالي', alt: true },
      { keys: ['Home', 'End'], does: 'أول الأسبوع وآخره', alt: true },
      { keys: ['Enter'], does: 'تحديد اليوم' },
    ],
  },
]
/** The flat list the settings page shows. */
export const SHORTCUTS_ALL: Shortcut[] = SHORTCUT_GROUPS.flatMap((g) => g.items)
