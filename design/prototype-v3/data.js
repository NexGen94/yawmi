/* «يومي» V3-00 — one shared data set for one person, so every screen shows the same numbers.
   Fixed clock: Tuesday 15 December 2026, 10:40. Gregorian dates only. Neutral wording, no gendered address. */
var D = window.D = {
  now: { day: 'الثلاثاء', date: '15 ديسمبر', full: 'الثلاثاء، 15 ديسمبر', year: 2026, time: '10:40', cycleDay: 16, cycleLen: 90, cycle: 'الدورة الثانية' },

  /* Today: 8 tasks, 2 done, 1 late */
  tasks: [
    { id: 't1', title: 'إرسال عرض المشروع للفريق', when: 'late', late: 'منذ أمس', dur: 20, goal: 'إتقان العروض', list: 'العمل', prio: 'high' },
    { id: 't2', title: 'مراجعة ميزانية ديسمبر', when: 'today', dur: 30, goal: 'ادخار 2027', list: 'المنزل', prio: 'high', focus: true },
    { id: 't3', title: 'تحضير عرض اجتماع الأربعاء', when: 'today', dur: 45, goal: 'إتقان العروض', list: 'العمل' },
    { id: 't4', title: 'حجز موعد صيانة السيارة', when: 'today', dur: 10, at: '15:00', list: 'شخصي' },
    { id: 't5', title: 'الاتصال بالأهل للاطمئنان', when: 'today', dur: 15, at: '20:00', list: 'شخصي' },
    { id: 't6', title: 'شراء مستلزمات المنزل', when: 'today', dur: 20, list: 'المنزل' },
    { id: 't7', title: 'ترتيب البريد الوارد', when: 'today', dur: 15, done: '08:05', list: 'العمل' },
    { id: 't8', title: 'تجديد اشتراك النادي', when: 'today', dur: 5, done: '07:50', list: 'شخصي' }
  ],
  upcoming: [
    { id: 'u1', title: 'كتابة ملخص كتاب «قوة العادات»', day: 'غداً', date: 'الأربعاء 16', dur: 40, goal: 'قراءة 24 كتاباً', list: 'تعلّم' },
    { id: 'u2', title: 'تحديث السيرة الذاتية بالمشاريع الأخيرة', day: 'غداً', date: 'الأربعاء 16', dur: 60, goal: 'شهادة التحول الرقمي', list: 'العمل' },
    { id: 'u3', title: 'إرسال أسئلة المكالمة للمرشد المهني', day: 'لاحقاً', date: 'الخميس 17', dur: 15, list: 'العمل' },
    { id: 'u4', title: 'دفع فاتورة الكهرباء', day: 'لاحقاً', date: 'الأحد 20', dur: 5, list: 'المنزل' },
    { id: 'u5', title: 'التسجيل في ورشة إدارة المنتجات الرقمية', day: 'لاحقاً', date: 'الإثنين 21', dur: 15, goal: 'شهادة التحول الرقمي', list: 'تعلّم' }
  ],
  nodate: [
    { id: 'n1', title: 'تنظيم صور الهاتف في ألبومات', dur: 30, list: 'شخصي' },
    { id: 'n2', title: 'اختيار كتاب يناير', dur: 10, goal: 'قراءة 24 كتاباً', list: 'تعلّم' },
    { id: 'n3', title: 'ترتيب رف الكتب', dur: 25, list: 'المنزل' }
  ],

  /* Today: 9 habits, 4 done */
  habitGroups: [
    { name: 'الصباح', now: false, habits: [
      { id: 'h1', title: 'تمارين الإطالة 10 دقائق', icon: 'activity', done: true, kind: 'check' },
      { id: 'h2', title: 'كتابة 3 أشياء للامتنان', icon: 'pen', done: true, kind: 'check' },
      { id: 'h3', title: 'بلا هاتف في أول ساعة', icon: 'phone', done: true, kind: 'check' }
    ]},
    { name: 'الضحى', now: true, habits: [
      { id: 'h4', title: 'قراءة 20 صفحة', icon: 'book', kind: 'count', v: 12, of: 20, step: 5, unit: 'صفحات', stepLabel: '+5' },
      { id: 'h5', title: 'شرب 8 أكواب ماء', icon: 'drop', kind: 'count', v: 5, of: 8, step: 1, unit: 'كوب', stepLabel: '+1' },
      { id: 'h6', title: 'المشي 6,000 خطوة', icon: 'feet', kind: 'count', v: 3200, of: 6000, step: 1000, unit: 'خطوة', stepLabel: '+1k', fmt: true },
      { id: 'h7', title: 'تعلّم الإنجليزية 15 دقيقة', icon: 'lang', done: true, kind: 'check' }
    ]},
    { name: 'المساء', now: false, habits: [
      { id: 'h8', title: 'بلا شاشات بعد 10 مساءً', icon: 'monitor', kind: 'check', sub: 'يبدأ 22:00' },
      { id: 'h9', title: 'النوم قبل 11 مساءً', icon: 'bed', kind: 'check', sub: 'سلسلة 5 أيام' }
    ]}
  ],
  /* Week dots for the habits page and the week table: 1 done, .5 partial, 0 missed, r rest, f future */
  habitWeek: {
    h1: [1, 1, 1, 'f', 'f', 'r', 'f'], h2: [1, 1, 1, 'f', 'f', 'r', 'f'], h3: [1, 0, 1, 'f', 'f', 'r', 'f'],
    h4: [1, 1, .6, 'f', 'f', 'r', 'f'], h5: [1, .7, .6, 'f', 'f', 'r', 'f'], h6: [1, .8, .5, 'f', 'f', 'r', 'f'],
    h7: [1, 1, 1, 'f', 'f', 'r', 'f'], h8: [1, 0, 0, 'f', 'f', 'r', 'f'], h9: [1, 1, 0, 'f', 'f', 'r', 'f']
  },
  /* Week Sun 13 – Sat 19 (Friday 18 is the rest day) */
  week: [
    { n: 'الأحد', d: 13, p: 82, focus: 95, ev: '' },
    { n: 'الإثنين', d: 14, p: 67, focus: 120, ev: '' },
    { n: 'الثلاثاء', d: 15, p: 44, focus: 50, today: true, ev: 'موعدان' },
    { n: 'الأربعاء', d: 16, ev: 'عرض', future: true },
    { n: 'الخميس', d: 17, ev: 'موعدان', future: true },
    { n: 'الجمعة', d: 18, rest: true, ev: 'راحة', future: true },
    { n: 'السبت', d: 19, ev: 'مراجعة', future: true }
  ],

  /* Today's timeline: s = start hour from 06:00, d = duration in hours */
  timeline: [
    { s: .5, d: .34, kind: 'habit', t: 'يومية الصباح', done: true },
    { s: 1, d: .25, kind: 'habit', t: 'تمارين الإطالة', done: true },
    { s: 2, d: .5, kind: 'task', t: 'ترتيب البريد الوارد', done: true },
    { s: 3, d: 1, kind: 'session', t: 'تركيز عميق: عرض الأربعاء', m: '09:00 – 10:00 · 50 د', done: true },
    { s: 4.5, d: .84, kind: 'session', t: 'تركيز: مراجعة ميزانية ديسمبر', m: 'جارية · متبقٍ 40 د', current: true },
    { s: 6.25, d: .75, kind: 'rest', t: 'استراحة الغداء' },
    { s: 7.5, d: .75, kind: 'event', t: 'اجتماع مراجعة الربع الرابع', m: 'التالي · عن بُعد · 4 مشاركين', next: true },
    { s: 9, d: .25, kind: 'task', t: 'حجز موعد صيانة السيارة' },
    { s: 10, d: .75, kind: 'habit', t: 'المشي 6,000 خطوة' },
    { s: 11, d: .75, kind: 'event', t: 'طبيب الأسنان', m: 'عيادة الحي' },
    { s: 14, d: .25, kind: 'task', t: 'الاتصال بالأهل' },
    { s: 15, d: .34, kind: 'habit', t: 'يومية المساء' },
    { s: 16, d: .5, kind: 'rest', t: 'تهيئة النوم بلا شاشات' }
  ],
  nowAt: 4.667,

  /* December 2026 events, keyed by day of month */
  monthEvents: {
    1: [{ t: '09:00', x: 'مراجعة أهداف الدورة', k: 'ev' }],
    3: [{ x: 'قراءة: فصلان', k: 'task' }],
    7: [{ t: '09:00', x: 'اجتماع الفريق الأسبوعي', k: 'ev' }],
    9: [{ t: '18:00', x: 'زيارة الأهل', k: 'ev' }],
    10: [{ x: 'تسليم تقرير نوفمبر', k: 'task' }],
    12: [{ t: '10:00', x: 'مراجعة الأسبوع', k: 'ses' }],
    14: [{ t: '09:00', x: 'اجتماع الفريق الأسبوعي', k: 'ev' }, { x: 'تحديث خطة العرض', k: 'task' }],
    15: [{ t: '13:30', x: 'مراجعة الربع الرابع', k: 'ev warm' }, { t: '17:00', x: 'طبيب الأسنان', k: 'ev' }, { t: '10:30', x: 'تركيز 50 د', k: 'ses' }],
    16: [{ t: '10:00', x: 'عرض المشروع للإدارة', k: 'ev' }, { x: 'ملخص «قوة العادات»', k: 'task' }],
    17: [{ t: '09:30', x: 'مكالمة المرشد المهني', k: 'ev' }, { t: '19:00', x: 'عشاء عائلي', k: 'ev' }],
    19: [{ t: '10:00', x: 'مراجعة الأسبوع', k: 'ses' }],
    20: [{ x: 'دفع فاتورة الكهرباء', k: 'task' }],
    21: [{ t: '09:00', x: 'اجتماع الفريق الأسبوعي', k: 'ev' }],
    22: [{ t: '16:00', x: 'ورشة إدارة المنتجات الرقمية', k: 'ev' }],
    24: [{ t: '18:30', x: 'لقاء الأصدقاء', k: 'ev' }],
    28: [{ t: '09:00', x: 'اجتماع الفريق الأسبوعي', k: 'ev' }],
    31: [{ t: '20:00', x: 'مراجعة السنة 2026', k: 'ses' }]
  },

  goals: [
    { id: 'g1', title: 'إتقان العروض التقديمية', area: 'العمل', icon: 'brief', p: 60, due: 'مارس 2027', state: 'ok',
      ms: [{ t: 'ثلاثة عروض داخلية', done: true }, { t: 'عرض أمام الإدارة', due: '16 ديسمبر', warm: true }, { t: 'عرض خارجي', due: 'فبراير' }] },
    { id: 'g2', title: 'ادخار 2027', area: 'المال', icon: 'archive', p: 35, due: 'ديسمبر 2027', state: 'ok',
      ms: [{ t: 'ميزانية شهرية ثابتة', done: true }, { t: 'مراجعة ربعية', due: 'يناير' }] },
    { id: 'g3', title: 'شهادة التحول الرقمي', area: 'التطور المهني', icon: 'cap', p: 40, due: 'يونيو 2027', state: 'ok',
      ms: [{ t: 'اختيار البرنامج', done: true }, { t: 'إنهاء الوحدة الأولى', due: 'يناير' }, { t: 'الاختبار', due: 'يونيو' }] },
    { id: 'g4', title: 'قراءة 24 كتاباً في 2026', area: 'التعلّم', icon: 'book', p: 79, due: '31 ديسمبر', state: 'behind', note: '19 من 24 · المتوقع 23',
      ms: [{ t: '20 كتاباً', due: '20 ديسمبر', warm: true }, { t: '24 كتاباً', due: '31 ديسمبر' }] },
    { id: 'g5', title: 'المشي 6,000 خطوة يومياً', area: 'الصحة', icon: 'feet', p: 70, due: 'مستمر', state: 'ok',
      ms: [{ t: '30 يوماً متتالية', due: 'يناير' }] },
    { id: 'g6', title: 'لقاء عائلي أسبوعي', area: 'العلاقات', icon: 'users', p: 85, due: 'مستمر', state: 'ok',
      ms: [{ t: '10 أسابيع متتالية', done: true }] }
  ],

  favorites: [
    { t: 'مراجعة ميزانية ديسمبر', k: 'tasks', icon: 'square', s: 'tasks' },
    { t: 'إتقان العروض التقديمية', k: 'goal', icon: 'target', s: 'goals' },
    { t: 'قراءة 20 صفحة', k: 'habit', icon: 'repeat', s: 'habit' },
    { t: 'يومية المساء', k: 'journal', icon: 'moon', s: 'evening' },
    { t: 'تركيز 50 دقيقة', k: 'session', icon: 'timer', s: 'sessions' },
    { t: 'تنفّس: تهدئة', k: 'session', icon: 'wind', s: 'sessions&mode=breath' },
    { t: 'شهادة التحول الرقمي', k: 'goal', icon: 'target', s: 'goals' },
    { t: 'المشي 6,000 خطوة', k: 'habit', icon: 'repeat', s: 'habit' },
    { t: 'رسالتي ورؤيتي', k: 'page', icon: 'compass', s: 'mission' },
    { t: 'مراجعة الأسبوع', k: 'page', icon: 'chart', s: 'review' },
    { t: 'تحضير عرض اجتماع الأربعاء', k: 'tasks', icon: 'square', s: 'tasks' },
    { t: 'تأمل 10 دقائق', k: 'session', icon: 'leaf', s: 'sessions&mode=meditate' },
    { t: 'شرب 8 أكواب ماء', k: 'habit', icon: 'repeat', s: 'habit' },
    { t: 'ادخار 2027', k: 'goal', icon: 'target', s: 'goals' }
  ],

  /* Breathing: the six styles in web/src/breath, then cyclic sighing as the seventh. Neutral wording, no medical claims. */
  breath: [
    { id: 'calm', name: 'تهدئة', ratio: '2:3', rate: 6, when: 'دقائق يومية قصيرة، أو قبل النوم.', may: 'الشعور بالهدوء والاسترخاء.' },
    { id: 'focus', name: 'تركيز', ratio: '1:1', rate: 6, when: 'قبل جلسة عمل أو دراسة.', may: 'صفاء الذهن والتركيز.' },
    { id: 'sleep', name: 'تهيئة للنوم', ratio: '1:2', rate: 5, when: 'مساءً، قبل النوم.', may: 'تهيئة الجسم للهدوء قبل النوم.' },
    { id: 'energize', name: 'تنشيط الصباح', ratio: '1:1', rate: 6.5, when: 'صباحاً، أو عند الشعور بالخمول.', may: 'الشعور بالنشاط واليقظة.' },
    { id: 'unwind', name: 'بعد العمل', ratio: '2:3', rate: 5.5, when: 'بعد يوم عمل أو مهمة طويلة.', may: 'الشعور بالاسترخاء وتهدئة الإيقاع.' },
    { id: 'prepare', name: 'قبل موقف مهم', ratio: '1:2', rate: 6, when: 'قبل اجتماع أو مهمة تتطلب ثباتاً.', may: 'الثبات والتركيز.' },
    { id: 'sigh', name: 'التنهّد الدوري', ratio: '4·1·8', rate: 4.6, phases: true, when: 'في استراحة قصيرة، أو عند الشعور بالضيق.', may: 'الشعور بالارتياح وإبطاء الإيقاع.' }
  ],
  breathSafety: 'يُوقَف التمرين عند الدوار أو التنميل. لا يُمارَس أثناء القيادة. وفي حال وجود مرض في القلب أو الرئة، أو حمل، أو اضطراب هلع، يُستشار طبيب.',

  mission: 'أن أعيش يومي بوعي، وأبني مهارة تنفع الناس، وأترك أثراً طيباً في أهلي وعملي.',
  vision: 'في 2031 أقود مشاريع تحوّل رقمي تخدم آلاف الناس،\nبصحة تسمح بالمشي والرياضة كل يوم،\nووقت كافٍ للأهل والأصدقاء،\nوعادات ثابتة تحفظ تركيزي وهدوئي.'
};
