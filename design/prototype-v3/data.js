/* «يومي» V3-00 — one shared, in-memory data set for one person. Every screen reads these records and derives its
   counts from them, so a task created, completed or moved shows the same everywhere. Nothing leaves the page.
   Fixed clock: Tuesday 15 December 2026, 10:40. Gregorian dates only. Neutral wording, no gendered address. */
var D = window.D = {
  now: { day: 'الثلاثاء', date: '15 ديسمبر', full: 'الثلاثاء، 15 ديسمبر', year: 2026, time: '10:40', min: 640, cycleDay: 16, cycleLen: 90, cycle: 'الدورة الثانية' },
  TODAY: 15,
  /* Week starts Sunday 13 December. Day names follow the standard spelling «الاثنين». */
  WD: ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'],
  WDS: ['أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'],

  goals: [
    { id: 'g1', title: 'إتقان العروض التقديمية', short: 'إتقان العروض', area: 'العمل', icon: 'brief', p: 60, due: 'مارس 2027', state: 'ok',
      ms: [{ t: 'ثلاثة عروض داخلية', done: true }, { t: 'عرض أمام الإدارة', due: '16 ديسمبر', warm: true }, { t: 'عرض خارجي', due: 'فبراير' }] },
    { id: 'g2', title: 'ادخار 2027', short: 'ادخار 2027', area: 'المال', icon: 'archive', p: 35, due: 'ديسمبر 2027', state: 'ok',
      ms: [{ t: 'ميزانية شهرية ثابتة', done: true }, { t: 'مراجعة ربعية', due: 'يناير' }] },
    { id: 'g3', title: 'شهادة التحول الرقمي', short: 'شهادة التحول الرقمي', area: 'التطور المهني', icon: 'cap', p: 40, due: 'يونيو 2027', state: 'ok',
      ms: [{ t: 'اختيار البرنامج', done: true }, { t: 'إنهاء الوحدة الأولى', due: 'يناير' }, { t: 'الاختبار', due: 'يونيو', later: true }] },
    { id: 'g4', title: 'قراءة 24 كتاباً في 2026', short: 'قراءة 24 كتاباً', area: 'التعلّم', icon: 'book', p: 79, due: '31 ديسمبر', state: 'behind', note: '19 من 24 · المتوقع 23',
      ms: [{ t: '20 كتاباً', due: '20 ديسمبر', warm: true }, { t: '24 كتاباً', due: '31 ديسمبر' }] },
    { id: 'g5', title: 'المشي 6,000 خطوة يومياً', short: 'المشي اليومي', area: 'الصحة', icon: 'feet', p: 70, due: 'مستمر', state: 'ok',
      ms: [{ t: '30 يوماً متتالية', due: 'يناير' }] },
    { id: 'g6', title: 'لقاء عائلي أسبوعي', short: 'لقاء عائلي', area: 'العلاقات', icon: 'users', p: 85, due: 'مستمر', state: 'ok',
      ms: [{ t: '10 أسابيع متتالية', done: true }] }
  ],

  /* All tasks in one list. day = day of December (14 = yesterday, so late), null = no date. done = time it was completed. */
  tasks: [
    { id: 't1', title: 'إرسال عرض المشروع للفريق', day: 14, dur: 20, goal: 'g1', list: 'العمل', prio: 'high',
      steps: [{ t: 'مراجعة الشرائح الأخيرة', done: true }, { t: 'كتابة رسالة قصيرة للفريق', done: false }], notes: [] },
    { id: 't2', title: 'مراجعة ميزانية ديسمبر', day: 15, dur: 30, goal: 'g2', list: 'المنزل', prio: 'high',
      steps: [{ t: 'جمع أرقام نوفمبر وديسمبر', done: true }, { t: 'مقارنة البنود بالخطة الشهرية', done: false }, { t: 'تحديد ثلاثة بنود للتقليل', done: false }],
      notes: [{ t: 'الفاتورة الكبيرة هذا الشهر من صيانة المكيف، وتُحسب مرة واحدة.', at: 'أمس 21:10' }, { t: 'يُراجَع بند الاشتراكات: ثلاثة لم تُستعمل منذ شهرين.', at: 'اليوم 10:32' }] },
    { id: 't3', title: 'تحضير عرض اجتماع الأربعاء', day: 15, dur: 45, goal: 'g1', list: 'العمل',
      steps: [{ t: 'كتابة المحاور الثلاثة', done: true }, { t: 'تجهيز الشرائح', done: false }], notes: [{ t: 'العرض عشر دقائق ثم أسئلة.', at: 'الاثنين 14 18:40' }] },
    { id: 't4', title: 'حجز موعد صيانة السيارة', day: 15, dur: 10, at: '15:00', list: 'شخصي', steps: [], notes: [] },
    { id: 't5', title: 'الاتصال بالأهل للاطمئنان', day: 15, dur: 15, at: '20:00', list: 'شخصي', steps: [], notes: [] },
    { id: 't6', title: 'شراء مستلزمات المنزل', day: 15, dur: 20, list: 'المنزل', steps: [{ t: 'منظفات', done: false }, { t: 'قهوة', done: false }], notes: [] },
    { id: 't7', title: 'ترتيب البريد الوارد', day: 15, dur: 15, done: '08:05', list: 'العمل', steps: [], notes: [] },
    { id: 't8', title: 'تجديد اشتراك النادي', day: 15, dur: 5, done: '07:50', list: 'شخصي', steps: [], notes: [] },
    { id: 'u1', title: 'كتابة ملخص كتاب «قوة العادات»', day: 16, at: '15:00', dur: 40, goal: 'g4', list: 'تعلّم', steps: [], notes: [] },
    { id: 'u2', title: 'تحديث السيرة الذاتية بالمشاريع الأخيرة', day: 16, dur: 60, goal: 'g3', list: 'العمل', steps: [], notes: [] },
    { id: 'u3', title: 'إرسال أسئلة المكالمة للمرشد المهني', day: 17, dur: 15, list: 'العمل', steps: [], notes: [] },
    { id: 'u4', title: 'دفع فاتورة الكهرباء', day: 20, dur: 5, list: 'المنزل', steps: [], notes: [] },
    { id: 'u5', title: 'التسجيل في ورشة إدارة المنتجات الرقمية', day: 21, dur: 15, goal: 'g3', list: 'تعلّم', steps: [], notes: [] },
    { id: 'n1', title: 'تنظيم صور الهاتف في ألبومات', day: null, dur: 30, list: 'شخصي', steps: [], notes: [] },
    { id: 'n2', title: 'اختيار كتاب يناير', day: null, dur: 10, goal: 'g4', list: 'تعلّم', steps: [], notes: [] },
    { id: 'n3', title: 'ترتيب رف الكتب', day: null, dur: 25, list: 'المنزل', steps: [], notes: [] }
  ],
  doneYesterday: [{ id: 'd1', title: 'تحديث خطة العرض', done: '18:20' }, { id: 'd2', title: 'إرسال تقرير نوفمبر', done: '11:05' }, { id: 'd3', title: 'شراء هدية للأخ', done: '19:40' }],
  /* Tasks finished earlier in the week, for the week totals (11 of 19 with today's 2 of 8) */
  weekBase: { done: 9, total: 11 },

  /* Appointments and planned sessions. t = start, dur = hours. k: ev (appointment) · ses (session). */
  events: [
    { id: 'e1', day: 1, t: '09:00', dur: 1, x: 'مراجعة أهداف الدورة', k: 'ev' },
    { id: 'e2', day: 7, t: '09:00', dur: 1, x: 'اجتماع الفريق الأسبوعي', k: 'ev', rep: 'كل أسبوع في اليوم نفسه' },
    { id: 'e3', day: 9, t: '18:00', dur: 2, x: 'زيارة الأهل', k: 'ev' },
    { id: 'e4', day: 12, t: '10:00', dur: 1, x: 'مراجعة الأسبوع', k: 'ses' },
    { id: 'e5', day: 13, t: '09:00', dur: 1, x: 'تركيز عميق', k: 'ses' },
    { id: 'e6', day: 14, t: '09:00', dur: 1, x: 'اجتماع الفريق الأسبوعي', k: 'ev', rep: 'كل أسبوع في اليوم نفسه', alert: '15 دقيقة' },
    { id: 'e7', day: 14, t: '10:30', dur: 2, x: 'تركيز: العرض', k: 'ses' },
    { id: 'e8', day: 15, t: '09:00', dur: .84, x: 'تركيز عميق: عرض الأربعاء', k: 'ses', done: true },
    { id: 'e9', day: 15, t: '13:30', dur: .75, end: '14:15', x: 'اجتماع مراجعة الربع الرابع', k: 'ev', warm: true, m: 'عن بُعد · 4 مشاركين' },
    { id: 'e10', day: 15, t: '17:00', dur: .75, x: 'طبيب الأسنان', k: 'ev', m: 'عيادة الحي' },
    { id: 'e11', day: 16, t: '10:00', dur: 1.5, x: 'عرض المشروع للإدارة', k: 'ev' },
    { id: 'e30', day: 18, t: '', dur: 0, x: 'ملتقى التحول الرقمي', k: 'ev', allday: true, m: 'الرياض', alert: '1 يوم' },
    { id: 'e12', day: 17, t: '09:30', dur: .75, x: 'مكالمة المرشد المهني', k: 'ev' },
    { id: 'e13', day: 17, t: '19:00', dur: 2, x: 'عشاء عائلي', k: 'ev' },
    { id: 'e14', day: 19, t: '10:00', dur: 1, x: 'مراجعة الأسبوع', k: 'ses' },
    { id: 'e15', day: 21, t: '09:00', dur: 1, x: 'اجتماع الفريق الأسبوعي', k: 'ev' },
    { id: 'e16', day: 22, t: '16:00', dur: 2, x: 'ورشة إدارة المنتجات الرقمية', k: 'ev' },
    { id: 'e17', day: 24, t: '18:30', dur: 2, x: 'لقاء الأصدقاء', k: 'ev' },
    { id: 'e18', day: 28, t: '09:00', dur: 1, x: 'اجتماع الفريق الأسبوعي', k: 'ev' },
    { id: 'e19', day: 31, t: '20:00', dur: 1, x: 'مراجعة السنة 2026', k: 'ses' }
  ],
  /* Tasks already closed on earlier days, shown in the month view only */
  hist: [{ day: 3, x: 'قراءة: فصلان' }, { day: 10, x: 'تسليم تقرير نوفمبر' }, { day: 14, t: '16:00', x: 'تحديث خطة العرض' }],

  /* Today: 9 habits, 4 done */
  habitGroups: [
    { name: 'الصباح', now: false, habits: [
      { id: 'h1', title: 'تمارين الإطالة 10 دقائق', icon: 'activity', done: true, kind: 'check', strength: 92, streak: 21 },
      { id: 'h2', title: 'كتابة 3 أشياء للامتنان', icon: 'pen', done: true, kind: 'check', strength: 88, streak: 34 },
      { id: 'h3', title: 'بلا هاتف في أول ساعة', icon: 'phone', done: true, kind: 'check', strength: 71, streak: 2 }
    ]},
    { name: 'الضحى', now: true, habits: [
      { id: 'h4', title: 'قراءة 20 صفحة', icon: 'book', kind: 'count', v: 12, of: 20, step: 5, unit: 'صفحات', strength: 78, streak: 12, goal: 'g4', time: '09:30 – 12:00', remind: '10:00' },
      { id: 'h5', title: 'شرب 8 أكواب ماء', icon: 'drop', kind: 'count', v: 5, of: 8, step: 1, unit: 'كوب', strength: 64, streak: 0, time: 'طوال اليوم' },
      { id: 'h6', title: 'المشي 6,000 خطوة', icon: 'feet', kind: 'count', v: 3200, of: 6000, step: 1000, unit: 'خطوة', fmt: true, strength: 69, streak: 0, goal: 'g5', time: 'بعد العصر' },
      { id: 'h7', title: 'تعلّم الإنجليزية 15 دقيقة', icon: 'lang', done: true, kind: 'check', strength: 81, streak: 9 }
    ]},
    { name: 'المساء', now: false, habits: [
      { id: 'h8', title: 'بلا شاشات بعد 10 مساءً', icon: 'monitor', kind: 'check', sub: 'يبدأ 22:00', strength: 52, streak: 0 },
      { id: 'h9', title: 'النوم قبل 11 مساءً', icon: 'bed', kind: 'check', sub: 'سلسلة 5 أيام', strength: 74, streak: 5 }
    ]}
  ],
  /* Week dots: 1 done, fraction partial, 0 missed, r rest, f future. Today (index 2) is computed from the live habit. */
  habitWeek: {
    h1: [1, 1, 1, 'f', 'f', 'r', 'f'], h2: [1, 1, 1, 'f', 'f', 'r', 'f'], h3: [1, 0, 1, 'f', 'f', 'r', 'f'],
    h4: [1, 1, .6, 'f', 'f', 'r', 'f'], h5: [1, .7, .6, 'f', 'f', 'r', 'f'], h6: [1, .8, .5, 'f', 'f', 'r', 'f'],
    h7: [1, 1, 1, 'f', 'f', 'r', 'f'], h8: [1, 0, 0, 'f', 'f', 'r', 'f'], h9: [1, 1, 0, 'f', 'f', 'r', 'f']
  },
  /* Week Sun 13 – Sat 19 (Friday 18 is the rest day). Today's habit share is computed. */
  week: [
    { d: 13, p: 82, focus: 95, ev: '' },
    { d: 14, p: 67, focus: 120, ev: '' },
    { d: 15, today: true, ev: 'موعدان' },
    { d: 16, ev: 'عرض', future: true },
    { d: 17, ev: 'موعدان', future: true },
    { d: 18, rest: true, ev: 'راحة', future: true },
    { d: 19, ev: 'مراجعة', future: true }
  ],

  /* Today's timeline, parts that are not tasks or appointments: s = hours after 06:00, d = hours */
  timeline: [
    { s: .5, d: .34, kind: 'habit', t: 'يومية الصباح', done: true },
    { s: 1, d: .25, kind: 'habit', t: 'تمارين الإطالة', done: true },
    { s: 2, d: .5, kind: 'task', t: 'ترتيب البريد الوارد', done: true },
    { s: 6.25, d: .75, kind: 'rest', t: 'استراحة الغداء' },
    { s: 10, d: .75, kind: 'habit', t: 'المشي 6,000 خطوة' },
    { s: 15, d: .34, kind: 'habit', t: 'يومية المساء' },
    { s: 16, d: .5, kind: 'rest', t: 'تهيئة النوم بلا شاشات' }
  ],
  nowAt: 4.667,

  /* Minutes so far today; finished sessions add to these */
  focus: { today: 50, goal: 120, score: 72, sessions: [{ from: '09:00', to: '09:50', t: 'عرض الأربعاء', min: 50 }] },
  mind: { breath: 5, med: 3, goal: 15 },

  /* Favourites: each opens its own record */
  favorites: [
    { t: 'مراجعة ميزانية ديسمبر', k: 'tasks', icon: 'square', go: 'tasks&task=t2' },
    { t: 'إتقان العروض التقديمية', k: 'goal', icon: 'target', go: 'goals&goal=g1' },
    { t: 'قراءة 20 صفحة', k: 'habit', icon: 'repeat', go: 'habit&habit=h4' },
    { t: 'يومية المساء', k: 'journal', icon: 'moon', go: 'evening' },
    { t: 'تركيز 50 دقيقة', k: 'session', icon: 'timer', go: 'sessions' },
    { t: 'تنفّس: تهدئة', k: 'session', icon: 'wind', go: 'sessions&mode=breath&method=calm' },
    { t: 'شهادة التحول الرقمي', k: 'goal', icon: 'target', go: 'goals&goal=g3' },
    { t: 'المشي 6,000 خطوة', k: 'habit', icon: 'repeat', go: 'habit&habit=h6' },
    { t: 'رسالتي ورؤيتي', k: 'page', icon: 'compass', go: 'mission' },
    { t: 'مراجعة الأسبوع', k: 'page', icon: 'chart', go: 'review' },
    { t: 'تحضير عرض اجتماع الأربعاء', k: 'tasks', icon: 'square', go: 'tasks&task=t3' },
    { t: 'تأمل 10 دقائق', k: 'session', icon: 'leaf', go: 'sessions&mode=meditate' },
    { t: 'شرب 8 أكواب ماء', k: 'habit', icon: 'repeat', go: 'habit&habit=h5' },
    { t: 'ادخار 2027', k: 'goal', icon: 'target', go: 'goals&goal=g2' }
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

/* ---------- Selectors: every count on every screen comes from here ---------- */
(function () {
  var T = D.TODAY;
  D.wdOf = function (d) { return D.WD[((d - 13) % 7 + 7) % 7]; };
  D.isRest = function (d) { return ((d - 13) % 7 + 7) % 7 === 5; };
  D.dayName = function (d) { return d === T ? 'اليوم' : d === T + 1 ? 'غداً' : d === T - 1 ? 'أمس' : D.wdOf(d) + ' ' + d; };
  D.dateLabel = function (d) { return D.wdOf(d) + ' ' + d; };
  D.findTask = function (id) { for (var i = 0; i < D.tasks.length; i++) if (D.tasks[i].id === id) return D.tasks[i]; return null; };
  D.goal = function (id) { for (var i = 0; i < D.goals.length; i++) if (D.goals[i].id === id) return D.goals[i]; return null; };
  D.allHabits = function () { var a = []; D.habitGroups.forEach(function (g) { g.habits.forEach(function (h) { h.group = g.name; a.push(h); }); }); return a; };
  D.habit = function (id) { var a = D.allHabits(); for (var i = 0; i < a.length; i++) if (a[i].id === id) return a[i]; return null; };
  D.habitDone = function (h) { return h.kind === 'count' ? h.v >= h.of : !!h.done; };
  D.habitToday = function (h) { return h.kind === 'count' ? Math.min(1, h.v / h.of) : (h.done ? 1 : 0); };
  D.habitStats = function () { var a = D.allHabits(), dn = a.filter(D.habitDone).length; return { done: dn, total: a.length, pct: Math.round(dn / a.length * 100) }; };
  /* today's list = late (an earlier day, open) + due today */
  D.todayTasks = function () { return D.tasks.filter(function (t) { return t.day != null && (t.day === T || (t.day < T && !t.done)); }); };
  D.late = function () { return D.tasks.filter(function (t) { return t.day != null && t.day < T && !t.done; }); };
  D.dueToday = function () { return D.tasks.filter(function (t) { return t.day === T && !t.done; }); };
  D.doneToday = function () { return D.tasks.filter(function (t) { return t.day === T && t.done; }); };
  D.upcoming = function () { return D.tasks.filter(function (t) { return t.day != null && t.day > T && !t.done; }).sort(function (a, b) { return a.day - b.day; }); };
  D.nodate = function () { return D.tasks.filter(function (t) { return t.day == null && !t.done; }); };
  D.taskStats = function () {
    var all = D.todayTasks(), done = all.filter(function (t) { return t.done; }).length, late = D.late().length;
    var open = all.filter(function (t) { return !t.done; });
    return { total: all.length, done: done, open: open.length, late: late, mins: open.reduce(function (a, t) { return a + (t.dur || 0); }, 0),
      weekDone: D.weekBase.done + done, weekTotal: D.weekBase.total + all.length };
  };
  /* timed events only; all-day ones sit in their own group (D.allDayOn), never at 00:00 */
  D.eventsOn = function (d) { return D.events.filter(function (e) { return e.day === d && !e.allday; }).sort(function (a, b) { return a.t < b.t ? -1 : 1; }); };
  D.allDayOn = function (d) { return D.events.filter(function (e) { return e.day === d && e.allday; }); };
  /* what was chosen in «جديد»: repeat and alert, shown on the saved item */
  D.extrasOf = function (r) { var a = []; if (r.rep) a.push(r.rep); if (r.alert) a.push('تنبيه قبل ' + r.alert); return a.join(' · '); };
  D.tasksOn = function (d) { return D.tasks.filter(function (t) { return t.day === d; }); };
  D.toMin = function (hm) { var p = String(hm).split(':'); return +p[0] * 60 + +(p[1] || 0); };
  D.hm = function (m) { m = Math.round(m); var h = Math.floor(m / 60) % 24, mm = m % 60; return (h < 10 ? '0' : '') + h + ':' + (mm < 10 ? '0' : '') + mm; };
  D.dur = function (m) { m = Math.round(m); var h = Math.floor(m / 60), mm = m % 60; return h ? h + ' س' + (mm ? ' ' + mm + ' د' : '') : mm + ' د'; };
  /* pace of the cycle: share of this cycle's milestones done against share of its days gone */
  D.pace = function () {
    var ms = []; D.goals.forEach(function (g) { g.ms.forEach(function (m) { if (!m.later) ms.push(m); }); });
    var dn = ms.filter(function (m) { return m.done; }).length;
    return { done: dn, total: ms.length, act: Math.round(dn / ms.length * 100), exp: Math.round(D.now.cycleDay / D.now.cycleLen * 100) };
  };
})();
