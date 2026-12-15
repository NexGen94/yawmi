/* «يومي» V3-00 — screens: الرئيسية، اليوم، يومية الصباح، يومية المساء، هذا الأسبوع. Overlays: تخصيص، إضافة سريعة، المفضلة، البحث (جوال). */
(function () {
  'use strict';
  var ic = Y.ic, n = Y.n, ui = Y.ui;

  function kpi(go, label, icon, pct, val, of, sub, aria, extra) {
    return '<a class="kpi' + (extra || '') + '" href="?screen=' + go + '" data-go="' + go + '" role="listitem" aria-label="' + aria + '"><div class="kpi-in">' + Y.ring(pct, icon) +
      '<div class="kpi-t"><span class="kpi-label">' + label + '</span><span class="kpi-value num">' + val + ' <small>' + of + '</small></span><span class="kpi-sub">' + sub + '</span></div></div></a>';
  }
  function kpis() {
    var mood = '<a class="kpi" href="?screen=review&tab=mood" data-go="review&tab=mood" role="listitem" aria-label="المزاج: 4 من 5، جيد"><div class="kpi-in"><div class="ring-wrap"><svg class="ring" viewBox="0 0 52 52" aria-hidden="true">' +
      '<circle class="trk seg" cx="26" cy="26" r="22" pathLength="100" stroke-dasharray="17 3" stroke-dashoffset="-1.5"/>' +
      '<circle class="val acc" cx="26" cy="26" r="22" pathLength="100" stroke-dasharray="17 3 17 3 17 3 17 43" stroke-dashoffset="-1.5"/></svg>' + ic('face4') + '</div>' +
      '<div class="kpi-t"><span class="kpi-label">المزاج</span><span class="kpi-value num">4 <small>من 5</small></span><span class="kpi-sub">جيد · سُجّل ' + n('08:10') + '</span></div></div></a>';
    return '<div class="kpis" role="list" aria-label="مؤشرات اليوم">' +
      kpi('tasks', 'المهام', 'tasks', 25, '2', 'من 8', n('6 متبقية · 1 متأخرة'), 'المهام: 2 من 8، 6 متبقية') +
      kpi('habits', 'العادات', 'repeat', 44, '4', 'من 9', '7 أيام: <span class="num ltr">74%</span>', 'العادات: 4 من 9') +
      kpi('sessions', 'التركيز', 'timer', 42, '50', 'من 120 د', n('درجة أمس 72'), 'التركيز: 50 من 120 دقيقة') + mood +
      kpi('sessions&mode=breath', 'التنفّس والتأمل', 'wind', 53, '8', 'من 15 د', n('تنفّس 5 د · تأمل 3 د'), 'التنفّس والتأمل: 8 من 15 دقيقة', ' wide') + '</div>';
  }
  function tasksCard(id, opt) {
    var t = D.tasks, open = t.filter(function (x) { return !x.done; });
    return '<section class="card" aria-labelledby="' + id + '"><div class="card-head"><h2 class="card-title" id="' + id + '">مهام اليوم <span class="count">' + n('2 من 8') + '</span></h2>' +
      '<button class="icon-btn" type="button" aria-label="خيارات القائمة">' + ic('more') + '</button></div>' +
      '<ul class="tasks">' + open.map(function (x) { return ui.taskRow(x, { plain: true }); }).join('') + '</ul>' +
      '<button class="done-fold" type="button" aria-expanded="false">' + ic('down', 'ic-sm') + 'منجزة (' + n(2) + ')</button>' +
      '<div class="card-foot"><a class="link" href="?screen=tasks" data-go="tasks">عرض الكل (' + n(8) + ')' + ic('fwd', 'ic-sm') + '</a>' +
      '<button class="btn btn-quiet btn-sm" type="button" data-open="new=task">' + ic('plus', 'ic-sm') + 'مهمة جديدة</button></div></section>';
  }

  /* ---------------- الرئيسية ---------------- */
  Y.screens.home = { render: function (s) {
    var plan = [['15:00', 'حجز موعد صيانة السيارة', 'مهمة'], ['17:00', 'طبيب الأسنان', 'عيادة الحي'], ['20:00', 'الاتصال بالأهل للاطمئنان', 'مهمة'], ['21:30', 'يومية المساء', 'تذكير']];
    return '<section class="screen" aria-labelledby="ph">' +
      ui.head({ eyebrow: 'صباح الخير', title: 'الثلاثاء، 15 ديسمبر',
        sub: '<span>اليوم ' + n(16) + ' من الدورة</span><span class="sep">|</span><span>يومية الصباح محفوظة</span>',
        actions: '<button class="btn btn-ghost m-ic" type="button" data-open="customize" aria-label="تخصيص الرئيسية">' + ic('sliders') + '<span class="lbl">تخصيص</span></button>' +
          '<button class="btn btn-primary" type="button" data-open="run=focus">' + ic('play') + 'بدء تركيز ' + n(50) + ' دقيقة</button>' }) +
      kpis() +
      '<div class="grid-2 home">' + tasksCard('ht-h') + ui.habitsCard({ id: 'home' }) + '</div>' +
      '<div class="grid-2 even">' +
        '<section class="card" aria-labelledby="hp-h"><div class="card-head"><h2 class="card-title" id="hp-h">خطة اليوم</h2><span class="soon">الموعد التالي بعد ساعتين و' + n(50) + ' دقيقة</span></div>' +
          '<div class="appt-main"><div class="appt-time"><b class="num">13:30</b><span class="num">حتى 14:15</span></div><div class="appt-body"><div class="appt-title">اجتماع مراجعة الربع الرابع</div>' +
          '<div class="appt-meta"><span>' + ic('video', 'ic-xs') + 'عن بُعد</span><span>' + ic('users', 'ic-xs') + n('4 مشاركين') + '</span></div></div></div>' +
          plan.map(function (p) { return '<div class="later"><b class="num">' + p[0] + '</b><span>' + p[1] + '</span><span class="muted">· ' + p[2] + '</span></div>'; }).join('') +
          '<div class="card-foot" style="margin-top:12px"><a class="link" href="?screen=day" data-go="day">خط اليوم' + ic('fwd', 'ic-sm') + '</a>' +
          '<button class="btn btn-ghost btn-sm" type="button" data-toast="فُتح رابط الاجتماع">' + ic('ext', 'ic-sm') + 'فتح رابط الاجتماع</button></div></section>' +
        '<section class="card" aria-labelledby="hg-h"><div class="card-head"><h2 class="card-title" id="hg-h">الأهداف <span class="count">الدورة الثانية</span></h2>' +
          '<span class="pill warm">' + ic('clock', 'ic-xs') + 'هدف واحد متأخر عن الوتيرة</span></div>' +
          D.goals.slice(0, 4).map(goalRow).join('') +
          '<div class="card-foot"><a class="link" href="?screen=goals" data-go="goals">كل الأهداف' + ic('fwd', 'ic-sm') + '</a><a class="link" href="?screen=mission" data-go="mission">رسالتي ورؤيتي' + ic('fwd', 'ic-sm') + '</a></div></section>' +
      '</div>' +
      '<section class="card section" aria-labelledby="hw-h"><div class="card-head"><h2 class="card-title" id="hw-h">هذا الأسبوع <span class="count">' + n('13 – 19 ديسمبر') + '</span></h2>' +
        '<a class="link" href="?screen=week" data-go="week">صفحة الأسبوع' + ic('fwd', 'ic-sm') + '</a></div>' + ui.weekStrip() +
        '<div class="week-sum"><span>' + ic('repeat', 'ic-sm') + 'العادات <b class="num ltr">74%</b> في آخر ' + n(7) + ' أيام</span><span>' + ic('timer', 'ic-sm') + 'التركيز <b>' + n('4 س 25 د') + '</b></span><span>' + ic('shield', 'ic-sm') + 'يوم سماح متاح</span></div></section>' +
      '</section>';
  } };
  function goalRow(g) {
    var next = g.ms.filter(function (m) { return !m.done; })[0];
    return '<div class="goal-row"><span class="ms' + (g.state === 'behind' ? ' warm' : '') + '" aria-hidden="true"></span><div class="g-body"><div class="g-t">' + n(g.title) + '</div>' +
      '<div class="g-m"><span>' + g.area + '</span>' + (next ? '<span>التالي: ' + n(next.t) + (next.due ? ' · ' + n(next.due) : '') + '</span>' : '') + (g.state === 'behind' ? '<span class="pill warm">متأخر عن الوتيرة</span>' : '') + '</div></div>' +
      '<div class="g-p"><span class="num ltr">' + g.p + '%</span><span class="bar' + (g.state === 'behind' ? ' warm' : '') + '"><i style="--p:' + g.p + '%"></i></span></div></div>';
  }
  Y.ui.goalRow = goalRow;

  /* ---------------- اليوم ---------------- */
  function timeline() {
    var hrs = '';
    for (var i = 0; i < 18; i++) hrs += '<div class="tl-hour" style="--h:' + i + '"><span class="num">' + (i + 6 < 10 ? '0' : '') + (i + 6) + ':00</span></div>';
    var iconOf = { habit: 'circle', task: 'square', session: 'timer', event: 'cal', rest: 'leaf' };
    var ev = D.timeline.map(function (e) {
      var cls = 'tl-ev ' + (e.kind === 'session' ? 'session' : e.kind === 'event' ? 'event' : e.kind === 'rest' ? 'rest' : '') + (e.d < .6 ? ' short' : '') +
        (e.done ? ' done' : '') + (e.current ? ' current' : '') + (e.next ? ' next' : '');
      var body = e.m ? '<div><div class="ev-t">' + n(e.t) + '</div><div class="ev-m">' + n(e.m) + '</div></div>' : '<span class="ev-t">' + n(e.t) + '</span>';
      return '<div class="' + cls + '" style="--s:' + e.s + ';--d:' + e.d + '">' + ic(iconOf[e.kind], 'ic-sm') + body + (e.done ? ic('check', 'ic-sm okmark') : '') + '</div>';
    }).join('');
    return '<section class="card tl-card" aria-labelledby="tl-h"><div class="card-head" style="margin-bottom:6px"><h2 class="card-title" id="tl-h">خط اليوم</h2>' +
      '<a class="link" href="?screen=calendar" data-go="calendar">التقويم' + ic('fwd', 'ic-sm') + '</a></div>' +
      '<div class="legend" aria-label="مفتاح الأشكال"><span>' + ic('circle', 'ic-xs') + 'عادة</span><span>' + ic('square', 'ic-xs') + 'مهمة</span><span>' + ic('cal', 'ic-xs') + 'موعد</span><span>' + ic('timer', 'ic-xs') + 'جلسة</span><span>' + ic('leaf', 'ic-xs') + 'راحة</span></div>' +
      live('') +
      '<div class="tl-scroll" data-tl-scroll tabindex="0" aria-label="ساعات اليوم من 06:00 إلى 23:00"><div class="tl">' + hrs + ev +
      '<div class="tl-now" style="--s:' + D.nowAt + '" aria-hidden="true"></div><div class="tl-now-label num" style="--s:' + D.nowAt + '">10:40</div></div></div></section>';
  }
  function live(extra) {
    return '<div class="live' + extra + '"' + (extra ? ' aria-hidden="true"' : ' aria-live="polite"') + '><div class="live-row"><span class="pip" aria-hidden="true"></span><b>الآن ' + n('10:40') + '</b><span class="t">تركيز: مراجعة ميزانية ديسمبر</span></div>' +
      '<div class="live-row"><span class="pip next" aria-hidden="true"></span><b>التالي ' + n('13:30') + '</b><span class="t">اجتماع مراجعة الربع الرابع</span></div></div>';
  }
  Y.screens.day = {
    render: function (s) {
      var late = D.tasks.filter(function (x) { return x.when === 'late'; });
      var due = D.tasks.filter(function (x) { return x.when === 'today' && !x.done; });
      return '<section class="screen" aria-labelledby="ph">' + ui.msw('today') +
        ui.head({ eyebrow: 'الثلاثاء، 15 ديسمبر · اليوم ' + n(16) + ' من الدورة', title: 'اليوم',
          below: '<div class="day-links"><a class="day-link" href="?screen=morning" data-go="morning">' + ic('sunrise', 'ic-sm') + 'يومية الصباح<span class="pill ok">' + ic('check', 'ic-xs') + 'محفوظة</span></a>' +
            '<a class="day-link" href="?screen=evening" data-go="evening">' + ic('moon', 'ic-sm') + 'يومية المساء<span class="pill open">مفتوحة</span></a>' +
            '<a class="day-link" href="?screen=sessions&mode=breath" data-go="sessions&mode=breath">' + ic('wind', 'ic-sm') + 'تنفّس قبل الاجتماع</a></div>',
          actions: '<button class="btn btn-primary" type="button" data-open="run=focus">' + ic('play') + 'بدء تركيز ' + n(50) + ' دقيقة</button>' }) +
        live(' m-live') +
        '<div class="day-grid"><div class="stack">' +
          '<section class="card" aria-labelledby="dt-h"><div class="card-head"><h2 class="card-title" id="dt-h">مهام اليوم <span class="count">' + n('2 من 8') + '</span></h2>' +
            '<a class="link" href="?screen=tasks" data-go="tasks">كل المهام' + ic('fwd', 'ic-sm') + '</a></div>' +
            '<div class="section-label"><span>متأخرة (' + n(1) + ')</span><button class="btn btn-quiet btn-sm" type="button" data-toast="نُقلت المهام المتأخرة إلى اليوم">نقل الكل إلى اليوم</button></div>' +
            '<ul class="tasks">' + late.map(function (x) { return ui.taskRow(x); }).join('') + '</ul>' +
            '<div class="section-label"><span>مستحقة اليوم (' + n(5) + ')</span><span class="muted">المتاح قبل الاجتماع: ساعتان و' + n(50) + ' د</span></div>' +
            '<ul class="tasks">' + due.map(function (x) { return ui.taskRow(x); }).join('') + '</ul>' +
            '<label class="quick-add">' + ic('plus') + '<span class="sr">إضافة مهمة سريعة</span><input type="text" placeholder="إضافة مهمة سريعة…"></label>' +
            '<button class="done-fold" type="button" aria-expanded="false" style="margin-top:6px">' + ic('down', 'ic-sm') + 'منجزة اليوم (' + n(2) + ')</button></section>' +
          ui.habitsCard({ id: 'day' }) +
        '</div>' + timeline() + '</div></section>';
    },
    after: function (root) {
      /* Timeline opens at the 09:00 line with a small gap above it, below the now/next strip, so no block is cut at the top */
      var sc = root.querySelector('[data-tl-scroll]');
      if (sc) sc.scrollTop = 14 + 3 * 60 - 12;
    }
  };

  /* ---------------- يومية الصباح ---------------- */
  Y.screens.morning = { render: function (s) {
    var prio = ['مراجعة ميزانية ديسمبر', 'تحضير عرض اجتماع الأربعاء', 'إرسال عرض المشروع للفريق'];
    var sug = s.suggest ? '<div class="suggest-box" role="status"><b>' + ic('spark', 'ic-sm') + ' اقتراح من مساعد يومي</b><p style="margin-top:4px">من مهام اليوم ومواعيده: «تحضير عرض اجتماع الأربعاء» أولاً قبل الاجتماع، ثم «مراجعة ميزانية ديسمبر»، ثم «إرسال عرض المشروع» المتأخر. يُراجَع قبل الاعتماد.</p>' +
      '<div class="row" style="margin-top:8px"><button class="btn btn-primary btn-sm" type="button" data-set="suggest=" data-toast="اعتُمد الترتيب المقترح">اعتماد الترتيب</button><button class="btn btn-quiet btn-sm" type="button" data-set="suggest=">إغلاق</button></div></div>' : '';
    return '<section class="screen" aria-labelledby="ph">' + ui.msw('today') +
      ui.head({ back: 'day', eyebrow: 'الثلاثاء، 15 ديسمبر', title: 'يومية الصباح', sub: '<span class="saved">' + ic('check', 'ic-xs') + 'محفوظة تلقائياً ' + n('07:42') + '</span>' }) +
      '<div class="grid-2 even">' +
      '<div class="stack">' +
        '<section class="card" aria-labelledby="mp-h"><div class="card-head"><h2 class="card-title" id="mp-h">أولويات اليوم <span class="count">حتى ' + n(3) + '</span></h2>' +
          '<button class="btn btn-ghost btn-sm" type="button" data-set="suggest=1">' + ic('spark', 'ic-sm') + 'اقتراح أولويات</button></div>' +
          prio.map(function (p, i) { return '<div class="prio"><span class="p-n num">' + (i + 1) + '</span><label class="sr" for="pr' + i + '">الأولوية ' + (i + 1) + '</label><input class="input" id="pr' + i + '" value="' + p + '"></div>'; }).join('') + sug +
        '</section>' +
        '<section class="card" aria-labelledby="mt-h"><div class="card-head"><h2 class="card-title" id="mt-h">مهام اليوم <span class="count">' + n('6 مفتوحة') + '</span></h2><a class="link" href="?screen=tasks" data-go="tasks">المهام' + ic('fwd', 'ic-sm') + '</a></div>' +
          '<ul class="tasks">' + D.tasks.filter(function (x) { return !x.done; }).slice(0, 4).map(function (x) { return ui.taskRow(x, { plain: true }); }).join('') + '</ul></section>' +
        '<section class="card" aria-labelledby="mf-h"><div class="card-head"><h2 class="card-title" id="mf-h">دقائق التركيز المخططة</h2></div>' +
          '<div class="opts" role="radiogroup" aria-label="دقائق التركيز">' + [30, 60, 90, 120, 175].map(function (m) { return '<button class="opt" type="button" role="radio" aria-checked="' + (m === 120) + '">' + n(m + ' د') + '</button>'; }).join('') + '</div>' +
          '<p class="note-line" style="margin-top:10px">' + ic('info', 'ic-xs') + 'متوسط آخر ' + n(7) + ' أيام ' + n(98) + ' دقيقة. والوقت المتاح اليوم قبل الاجتماع ساعتان و' + n(50) + ' دقيقة.</p></section>' +
      '</div><div class="stack">' +
        '<section class="card" aria-labelledby="me-h"><div class="card-head"><h2 class="card-title" id="me-h">الحماس لليوم</h2></div>' +
          '<div class="scale" role="radiogroup" aria-label="الحماس من 1 إلى 5">' + ['منخفض', 'دون المتوسط', 'متوسط', 'جيد', 'عالٍ'].map(function (l, i) { return '<button type="button" role="radio" aria-checked="' + (i === 3) + '"><b class="num">' + (i + 1) + '</b><span>' + l + '</span></button>'; }).join('') + '</div></section>' +
        '<section class="card" aria-labelledby="mg-h"><div class="card-head"><h2 class="card-title" id="mg-h">الامتنان</h2><span class="muted" style="font-size:var(--fs-cap)">ثلاثة أسطر</span></div><div class="grat">' +
          ['صحة تسمح بالمشي صباحاً', 'مكالمة طيبة مع الوالدة أمس', 'فريق عمل متعاون في المشروع'].map(function (g, i) { return '<div class="g-line"><span class="num">' + (i + 1) + '</span><label class="sr" for="gr' + i + '">سطر ' + (i + 1) + '</label><input class="input" id="gr' + i + '" value="' + g + '"></div>'; }).join('') + '</div></section>' +
        '<details class="disclosure card flat" style="padding:0"><summary>' + ic('book', 'ic-sm') + 'يومية حرة' + ic('down', 'ic-sm') + '</summary><div class="d-body"><label class="sr" for="mj">يومية حرة</label><textarea class="textarea" id="mj" rows="4" placeholder="ما الذي في البال هذا الصباح؟"></textarea></div></details>' +
      '</div></div>' +
      '<div class="dock glass"><span class="d-t">' + ic('check', 'ic-sm') + 'محفوظة · ' + n('3 أولويات') + ' و' + n('120 دقيقة') + ' تركيزاً مخططاً</span>' +
        '<div class="d-a"><button class="btn btn-primary" type="button" data-open="run=focus">' + ic('play') + 'بدء تركيز ' + n(50) + ' دقيقة</button></div></div>' +
      '</section>';
  } };

  /* ---------------- يومية المساء ---------------- */
  Y.screens.evening = { render: function () {
    var faces = [['face1', 'صعب'], ['face2', 'منخفض'], ['face3', 'متوسط'], ['face4', 'جيد'], ['face5', 'رائع']];
    var feel = ['امتنان', 'هدوء', 'رضا', 'حماس', 'تعب', 'ضغط', 'قلق', 'تفاؤل'];
    var pc = [['مراجعة ميزانية ديسمبر', 'أولوية 1 · جارية في التركيز', 'open'], ['تحضير عرض اجتماع الأربعاء', 'أولوية 2', 'open'], ['إرسال عرض المشروع للفريق', 'أولوية 3 · متأخرة منذ أمس', 'open'], ['ترتيب البريد الوارد', 'أُنجزت ' + '08:05', 'done']];
    return '<section class="screen" aria-labelledby="ph">' + ui.msw('today') +
      ui.head({ back: 'day', eyebrow: 'الثلاثاء، 15 ديسمبر', title: 'يومية المساء', sub: '<span>مفتوحة حتى منتصف الليل</span><span class="sep">|</span><span class="saved">' + ic('check', 'ic-xs') + 'تُحفظ تلقائياً</span>' }) +
      '<div class="grid-2 even"><div class="stack">' +
        '<section class="card" aria-labelledby="em-h"><div class="card-head"><h2 class="card-title" id="em-h">المزاج</h2><span class="muted" style="font-size:var(--fs-cap)">سُجّل صباحاً: جيد</span></div>' +
          '<div class="faces" role="radiogroup" aria-label="المزاج">' + faces.map(function (f, i) { return '<button type="button" role="radio" aria-checked="' + (i === 3) + '">' + ic(f[0]) + f[1] + '</button>'; }).join('') + '</div>' +
          '<div class="section-label" style="margin-top:14px">المشاعر <span class="muted">اختيار أكثر من واحد</span></div>' +
          '<div class="opts" data-multi>' + feel.map(function (f, i) { return '<button class="opt" type="button" aria-pressed="' + (i === 0 || i === 4) + '">' + f + '</button>'; }).join('') + '</div></section>' +
        '<section class="card" aria-labelledby="ea-h"><div class="card-head"><h2 class="card-title" id="ea-h">الإنجاز</h2></div><label class="sr" for="ea">ما الذي أُنجز اليوم؟</label>' +
          '<textarea class="textarea" id="ea" rows="4" placeholder="ما الذي أُنجز اليوم، ولو كان صغيراً؟"></textarea></section>' +
        '<section class="card tint" aria-labelledby="eo-h"><div class="card-head"><h2 class="card-title sm" id="eo-h">' + ic('history', 'ic-sm') + ' في مثل هذا اليوم</h2></div>' +
          '<div class="memory"><span class="m-date">' + n('15 نوفمبر 2026') + '</span>«أول عرض داخلي اليوم. كان التحضير طويلاً، لكن الأسئلة كانت أسهل من المتوقع.»</div></section>' +
      '</div><div class="stack">' +
        '<section class="card" aria-labelledby="ec-h"><div class="card-head"><h2 class="card-title" id="ec-h">إغلاق المهام والأولويات</h2><span class="count num">' + n('1 من 4') + '</span></div>' +
          pc.map(function (p) {
            var d = p[2] === 'done';
            return '<div class="prio-check"><button class="check" type="button" role="checkbox" aria-checked="' + d + '" aria-label="إنجاز: ' + p[0] + '"><span class="box">' + ic('check') + '</span></button>' +
              '<div class="pc-t"><b>' + p[0] + '</b><span>' + n(p[1]) + '</span></div>' + (d ? '' : '<button class="btn btn-ghost btn-sm" type="button" data-toast="نُقلت إلى الغد">إلى الغد</button>') + '</div>';
          }).join('') + '</section>' +
        '<section class="card" aria-labelledby="et-h"><div class="card-head"><h2 class="card-title" id="et-h">غداً</h2></div>' +
          '<div class="later"><b class="num">10:00</b><span>عرض المشروع للإدارة</span></div><div class="later"><b class="num">—</b><span>كتابة ملخص كتاب «قوة العادات»</span></div>' +
          '<p class="note-line" style="margin-top:10px">' + ic('info', 'ic-xs') + 'تُضاف المهام المنقولة إلى قائمة الغد بعد إغلاق اليوم.</p></section>' +
      '</div></div>' +
      '<div class="dock glass"><span class="d-t">' + ic('check', 'ic-sm') + 'محفوظة · المزاج والمشاعر</span><div class="d-a"><button class="btn btn-primary" type="button" data-toast="أُغلق اليوم. ليلة هادئة">' + ic('moon') + 'إغلاق اليوم</button></div></div>' +
      '</section>';
  } };

  /* ---------------- هذا الأسبوع ---------------- */
  Y.screens.week = { render: function () {
    var names = ['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];
    var rows = [];
    D.habitGroups.forEach(function (g) { g.habits.forEach(function (h) { rows.push(h); }); });
    var tbl = '<table class="wk-table"><caption class="sr">العادات في أيام الأسبوع</caption><thead><tr><th scope="col">العادة</th>' +
      names.map(function (d, i) { return '<th scope="col"><span class="d-l">' + d + '</span><span class="d-s" aria-hidden="true">' + d.charAt(0) + '</span><br><span class="num">' + (13 + i) + '</span></th>'; }).join('') + '<th scope="col" style="text-align:end">المنجز من الهدف</th></tr></thead><tbody>' +
      rows.map(function (h) {
        var wk = D.habitWeek[h.id], done = wk.filter(function (v) { return v === 1; }).length;
        return '<tr><td><div class="hb-n">' + n(h.title) + '</div></td>' + wk.map(function (v, i) {
          var c = v === 1 ? 'done' : v === 'r' ? 'rest' : v === 'f' ? 'future' : v === 0 ? 'miss' : 'part';
          var lab = v === 1 ? 'أُنجزت' : v === 'r' ? 'راحة' : v === 'f' ? 'لم يحن' : v === 0 ? 'فاتت' : 'جزئياً';
          return '<td><span class="dotc ' + c + (i === 2 ? ' today' : '') + '" role="img" aria-label="' + names[i] + ': ' + lab + '"' + (c === 'part' ? ' style="--p:' + Math.round(v * 100) + '%"' : '') + '>' + (v === 1 ? ic('check') : '') + '</span></td>';
        }).join('') + '<td class="sum"><b class="num">' + done + ' من 6</b><span>بقي ' + n(6 - done) + '</span></td></tr>';
      }).join('') + '</tbody></table>';
    var tasksByDay = [['الأربعاء 16', ['كتابة ملخص كتاب «قوة العادات»', 'تحديث السيرة الذاتية بالمشاريع الأخيرة']], ['الخميس 17', ['إرسال أسئلة المكالمة للمرشد المهني']], ['السبت 19', ['مراجعة الأسبوع']]];
    return '<section class="screen" aria-labelledby="ph">' + ui.msw('today') +
      ui.head({ eyebrow: 'الأسبوع ' + n(51) + ' · اليوم ' + n(16) + ' من الدورة', title: 'هذا الأسبوع', sub: n('13 – 19 ديسمبر') + '<span class="sep">|</span>' + 'الجمعة يوم راحة',
        actions: '<div class="wk-nav"><button class="icon-btn" type="button" aria-label="الأسبوع السابق" data-toast="الأسبوع السابق">' + ic('back') + '</button><button class="btn btn-ghost btn-sm" type="button">هذا الأسبوع</button><button class="icon-btn" type="button" aria-label="الأسبوع التالي" data-toast="الأسبوع التالي">' + ic('fwd') + '</button></div>' }) +
      '<section class="card section" aria-label="أيام الأسبوع">' + ui.weekStrip({ sel: 15 }) +
        '<div class="week-sum"><span>' + ic('repeat', 'ic-sm') + 'العادات <b class="num ltr">74%</b></span><span>' + ic('timer', 'ic-sm') + 'التركيز <b>' + n('4 س 25 د') + '</b> من ' + n('10 س') + '</span><span>' + ic('tasks', 'ic-sm') + 'المهام <b class="num">11 من 19</b></span><span>' + ic('shield', 'ic-sm') + 'يوم سماح متاح من ' + n(2) + '</span></div></section>' +
      '<div class="grid-2">' +
        '<section class="card" aria-labelledby="wh-h"><div class="card-head"><h2 class="card-title" id="wh-h">العادات × الأيام</h2><a class="link" href="?screen=habits" data-go="habits">العادات' + ic('fwd', 'ic-sm') + '</a></div><div class="x-scroll" style="overflow-x:auto">' + tbl + '</div></section>' +
        '<div class="stack">' +
          '<section class="card" aria-labelledby="wt-h"><div class="card-head"><h2 class="card-title" id="wt-h">المهام القادمة هذا الأسبوع</h2></div>' +
            tasksByDay.map(function (d) { return '<div class="section-label"><span>' + n(d[0]) + '</span></div><ul class="tasks">' + d[1].map(function (t, i) { return '<li class="task"><button class="check" type="button" role="checkbox" aria-checked="false" aria-label="إنجاز: ' + t + '"><span class="box">' + ic('check') + '</span></button><button class="t-body" type="button" data-open="task=t3"><span class="t-title">' + n(t) + '</span></button></li>'; }).join('') + '</ul>'; }).join('') + '</section>' +
          '<section class="card" aria-labelledby="wg-h"><div class="card-head"><h2 class="card-title" id="wg-h">محطات الأهداف</h2></div>' +
            '<div class="due-row"><span class="ms warm"></span><div class="dr-b"><b>عرض أمام الإدارة</b><span>إتقان العروض التقديمية · الأربعاء ' + n(16) + '</span></div><span class="pill warm">بعد يوم</span></div>' +
            '<div class="due-row"><span class="ms warm"></span><div class="dr-b"><b>' + n('20 كتاباً') + '</b><span>قراءة ' + n(24) + ' كتاباً · الأحد ' + n(20) + '</span></div><span class="pill open">' + n('19 من 20') + '</span></div>' +
            '<div class="card-foot"><a class="link" href="?screen=goals" data-go="goals">الأهداف' + ic('fwd', 'ic-sm') + '</a><a class="link" href="?screen=review" data-go="review">مراجعة الأسبوع (السبت)' + ic('fwd', 'ic-sm') + '</a></div></section>' +
        '</div></div></section>';
  } };

  /* ---------------- Overlays ---------------- */
  Y.overlays.customize = function () {
    var rows = [['المؤشرات', 'خمسة مؤشرات اليوم', 1, 1], ['مهام اليوم', '', 1, 1], ['عادات اليوم', '', 1, 1], ['خطة اليوم', 'الموعد التالي وما بعده', 0, 1], ['الأهداف', 'أقرب أربعة', 0, 1], ['هذا الأسبوع', '', 0, 1], ['رسالتي ورؤيتي', 'سطر الرسالة', 0, 0], ['التنفّس السريع', 'دقيقة واحدة', 0, 0]];
    return '<div class="drawer w420" role="dialog" aria-modal="true" aria-labelledby="cz-h" data-overlay="customize"><div class="dr-head"><div><h2 id="cz-h" tabindex="-1">تخصيص الرئيسية</h2><div class="dr-sub">الترتيب والإظهار لهذا الجهاز وغيره</div></div>' +
      '<button class="icon-btn" type="button" data-close="customize" aria-label="إغلاق">' + ic('x') + '</button></div><div class="dr-body"><div>' +
      rows.map(function (r, i) {
        return '<div class="cz-row' + (r[3] ? '' : ' off') + '"><button class="icon-btn grip" type="button" aria-label="سحب لإعادة ترتيب ' + r[0] + '">' + ic('grip') + '</button><div class="cz-t"><b class="cz-n">' + r[0] + '</b>' + (r[1] ? '<span>' + r[1] + '</span>' : '') + '</div>' +
          (r[2] ? '<span class="cz-lock" title="بطاقة أساسية">' + ic('lock', 'ic-sm') + '<span class="sr">بطاقة أساسية لا تُخفى</span></span>' :
            '<button class="icon-btn" type="button" aria-label="رفع ' + r[0] + '"' + (i === 3 ? ' disabled' : '') + '>' + ic('up', 'ic-sm') + '</button><button class="icon-btn" type="button" aria-label="' + (r[3] ? 'إخفاء ' : 'إظهار ') + r[0] + '">' + ic(r[3] ? 'eye' : 'eyeoff', 'ic-sm') + '</button>') + '</div>';
      }).join('') + '</div>' +
      '<div><div class="field-label" style="margin-bottom:8px">الكثافة على الجوال</div><div class="seg" role="group" aria-label="الكثافة"><button type="button" aria-pressed="true">مريحة</button><button type="button" aria-pressed="false">مضغوطة</button></div></div>' +
      '<p class="note-line">' + ic('lock', 'ic-xs') + 'المؤشرات والمهام والعادات ثابتة في الأعلى، ويتغيّر ما تحتها.</p></div>' +
      '<div class="dr-foot"><button class="btn btn-quiet" type="button" data-toast="استُعيد الترتيب الافتراضي">' + ic('undo', 'ic-sm') + 'استعادة الافتراضي</button><span class="grow"></span><button class="btn btn-primary" type="button" data-close="customize">تم</button></div></div>';
  };
  Y.overlays.fav = function () {
    return '<div class="drawer w420" role="dialog" aria-modal="true" aria-labelledby="fv-h" data-overlay="fav"><div class="dr-head"><div><h2 id="fv-h" tabindex="-1">المفضلة <span class="muted num">(' + D.favorites.length + ')</span></h2><div class="dr-sub">تُحفظ حتى ' + n(50) + '، وتعرض القائمة أول ' + n(10) + '</div></div>' +
      '<button class="icon-btn" type="button" data-close="fav" aria-label="إغلاق">' + ic('x') + '</button></div><div class="dr-body" style="gap:4px">' +
      D.favorites.map(function (f, i) {
        return '<div class="cz-row"><button class="icon-btn grip" type="button" aria-label="إعادة ترتيب ' + f.t + '">' + ic('grip') + '</button><a class="cz-t" href="?screen=' + f.s + '" data-go="' + f.s + '"><b class="cz-n">' + n(f.t) + '</b><span>' + ({ tasks: 'مهمة', goal: 'هدف', habit: 'عادة', journal: 'يومية', session: 'جلسة', page: 'صفحة' })[f.k] + (i >= 10 ? ' · خارج القائمة' : '') + '</span></a>' +
          '<button class="icon-btn star-btn" type="button" aria-pressed="true" aria-label="إزالة ' + f.t + ' من المفضلة">' + ic('star', 'ic-sm') + '</button></div>';
      }).join('') + '</div></div>';
  };
  Y.overlays.quick = function () {
    var tiles = [['listplus', 'مهمة', 'new=task'], ['calplus', 'موعد', 'new=event'], ['ccheck', 'تسجيل عادة', null, 'habits'], ['timer', 'جلسة تركيز', 'run=focus'], ['pen', 'يومية المساء', null, 'evening'], ['spark', 'سؤال للمساعد', 'ask']];
    return '<div class="drawer w420" role="dialog" aria-modal="true" aria-labelledby="qa-h" data-overlay="quick"><div class="dr-head"><h2 id="qa-h" tabindex="-1">إضافة سريعة</h2><button class="icon-btn" type="button" data-close="quick" aria-label="إغلاق">' + ic('x') + '</button></div>' +
      '<div class="dr-body"><label class="quick-add" style="margin:0">' + ic('plus') + '<span class="sr">مهمة سريعة</span><input type="text" placeholder="مهمة سريعة لليوم…" autofocus></label><div class="qa-grid">' +
      tiles.map(function (t) { return '<button class="qa-tile" type="button"' + (t[2] ? ' data-open="' + t[2] + '"' : ' data-go="' + t[3] + '"') + '>' + ic(t[0]) + t[1] + '</button>'; }).join('') + '</div></div></div>';
  };
  Y.overlays.search = function () {
    return '<div class="drawer" role="dialog" aria-modal="true" aria-labelledby="sr-h" data-overlay="search"><div class="dr-head"><h2 id="sr-h">بحث</h2><button class="icon-btn" type="button" data-close="search" aria-label="إغلاق">' + ic('x') + '</button></div>' +
      '<div class="dr-body"><label class="search-field" style="height:48px">' + ic('search', 'ic-sm') + '<span class="sr">بحث</span><input type="search" value="عرض" autofocus></label>' +
      '<div class="sheet-list">' +
      [['square', 'إرسال عرض المشروع للفريق', 'متأخرة', 'tasks&task=t1'], ['square', 'تحضير عرض اجتماع الأربعاء', 'اليوم', 'tasks&task=t3'], ['cal', 'عرض المشروع للإدارة', 'الأربعاء 16', 'calendar'], ['target', 'إتقان العروض التقديمية', '60%', 'goals']].map(function (r) {
        return '<button class="pop-item" type="button" data-go="' + r[3] + '">' + ic(r[0]) + '<span class="pi-t">' + r[1] + '</span><span class="pi-m">' + n(r[2]) + '</span></button>';
      }).join('') + '</div></div></div>';
  };
})();
