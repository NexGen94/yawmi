/* «يومي» V3-00 — screens: التقويم، المهام، العادات، تفاصيل العادة، إنجازاتي، الأهداف. Overlays: جديد (موعد / مهمة)، تفاصيل المهمة. */
(function () {
  'use strict';
  var ic = Y.ic, n = Y.n, ui = Y.ui;
  var WD = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

  /* ---------------- التقويم ---------------- */
  function dayPanel() {
    return '<aside class="card" aria-labelledby="dp-h"><div class="card-head"><h2 class="card-title" id="dp-h">الثلاثاء ' + n(15) + ' ديسمبر <span class="count">اليوم</span></h2>' +
      '<button class="icon-btn" type="button" data-open="new=event" aria-label="جديد في هذا اليوم">' + ic('plus') + '</button></div>' +
      '<div class="dp-sec"><div class="dp-h">' + ic('cal', 'ic-xs') + 'المواعيد</div>' +
        '<div class="dp-ev warm"><span class="dp-time num">13:30</span><div><div class="dp-t">اجتماع مراجعة الربع الرابع</div><div class="dp-m">عن بُعد · ' + n('4 مشاركين') + ' · حتى ' + n('14:15') + '</div></div></div>' +
        '<div class="dp-ev"><span class="dp-time num">17:00</span><div><div class="dp-t">طبيب الأسنان</div><div class="dp-m">عيادة الحي</div></div></div></div>' +
      '<div class="dp-sec"><div class="dp-h">' + ic('timer', 'ic-xs') + 'الجلسات</div><div class="later"><b class="num">09:00</b><span>تركيز عميق · ' + n('50 د') + '</span><span class="pill ok">' + ic('check', 'ic-xs') + 'تمّت</span></div><div class="later"><b class="num">10:30</b><span>تركيز: مراجعة الميزانية</span><span class="pill warm">جارية</span></div></div>' +
      '<div class="dp-sec"><div class="dp-h">' + ic('square', 'ic-xs') + 'مهام مجدولة</div><div class="later"><b class="num">15:00</b><span>حجز موعد صيانة السيارة</span></div><div class="later"><b class="num">20:00</b><span>الاتصال بالأهل</span></div></div>' +
      '<div class="dp-sec"><div class="dp-h">' + ic('repeat', 'ic-xs') + 'العادات</div><div class="h-prog"><span class="bar"><i style="--p:44%"></i></span><span class="h-count num">4 من 9</span></div></div>' +
      '<div class="card-foot" style="margin-top:14px"><a class="link" href="?screen=day" data-go="day">فتح اليوم' + ic('fwd', 'ic-sm') + '</a></div></aside>';
  }
  function month() {
    var h = '<div class="month" role="grid" aria-label="ديسمبر 2026"><div role="row" style="display:contents">' + WD.map(function (d) { return '<div class="mh" role="columnheader">' + d + '</div>'; }).join('') + '</div>';
    var days = [[29, 1], [30, 1]];
    for (var i = 1; i <= 31; i++) days.push([i, 0]);
    days.push([1, 2], [2, 2]);
    var dots = { 1: 'ddds', 2: 'dddd', 3: 'ddsm', 5: 'dddd', 6: 'ddds', 7: 'dddd', 8: 'dddm', 9: 'ddds', 10: 'dddd', 12: 'ddds', 13: 'dddd', 14: 'ddsm' };
    days.forEach(function (d, idx) {
      var col = idx % 7, out = d[1] !== 0, day = d[0];
      var rest = col === 5, today = !out && day === 15;
      var ev = !out ? (D.monthEvents[day] || []) : [];
      var cls = 'mc' + (out ? ' out' : '') + (rest ? ' rest' : '') + (today ? ' today sel' : '');
      var lab = (out ? '' : day + ' ديسمبر') + (rest ? '، راحة' : '') + (ev.length ? '، ' + ev.length + ' عناصر' : '');
      h += '<button class="' + cls + '" type="button" role="gridcell" aria-label="' + (lab || day) + '"' + (today ? ' aria-current="date" aria-selected="true"' : '') + '>' +
        '<span class="mc-d"><span class="n num">' + day + '</span>' + (rest && !out ? '<span class="rest-tag">راحة</span>' : '') + '</span>' +
        ev.slice(0, 2).map(function (e) { return '<span class="ce ' + e.k + '">' + (e.t ? '<span class="t num">' + e.t + '</span>' : '') + '<span>' + n(e.x) + '</span></span>'; }).join('') +
        (ev.length > 2 ? '<span class="ce more">+' + n(ev.length - 2) + ' أخرى</span>' : '') +
        (dots[day] && !out ? '<span class="mc-dots" aria-hidden="true">' + dots[day].split('').map(function (c) { return '<i class="' + (c === 'd' ? '' : c) + '"></i>'; }).join('') + '</span>' : '') +
        '</button>';
    });
    return h + '</div>';
  }
  function weekGrid() {
    var hours = '<div class="hours">';
    for (var i = 7; i <= 22; i++) hours += '<div class="hl num">' + (i < 10 ? '0' : '') + i + ':00</div>';
    hours += '</div>';
    var cols = {
      0: [[2, 1, 'ses', 'تركيز عميق', '09:00'], [9, 1, 'task', 'تحديث خطة العرض', '16:00']],
      1: [[2, 1, 'ev', 'اجتماع الفريق الأسبوعي', '09:00'], [3.5, 2, 'ses', 'تركيز: العرض', '10:30']],
      2: [[2, 1, 'ses', 'تركيز عميق', '09:00'], [3.5, .84, 'ses', 'تركيز: الميزانية', '10:30'], [6.5, .75, 'warm', 'مراجعة الربع الرابع', '13:30'], [8, .5, 'task', 'صيانة السيارة', '15:00'], [10, .75, 'ev', 'طبيب الأسنان', '17:00'], [13, .5, 'task', 'الاتصال بالأهل', '20:00']],
      3: [[3, 1.5, 'ev', 'عرض المشروع للإدارة', '10:00'], [8, 1, 'task', 'ملخص «قوة العادات»', '15:00']],
      4: [[2.5, .75, 'ev', 'مكالمة المرشد المهني', '09:30'], [12, 2, 'ev', 'عشاء عائلي', '19:00']],
      5: [],
      6: [[3, 1, 'ses', 'مراجعة الأسبوع', '10:00']]
    };
    var h = '<div class="wkg" role="grid" aria-label="أسبوع 13 – 19 ديسمبر"><div class="wh" aria-hidden="true"></div>' +
      WD.map(function (d, i) { return '<div class="wh' + (i === 2 ? ' today' : '') + (i === 5 ? ' rest' : '') + '" role="columnheader">' + d + '<b class="num">' + (13 + i) + '</b></div>'; }).join('') + hours;
    for (var c = 0; c < 7; c++) {
      h += '<div class="col' + (c === 5 ? ' rest' : '') + (c === 2 ? ' today' : '') + '">' +
        cols[c].map(function (e) { return '<div class="wb ' + e[2] + (e[1] <= .5 ? ' short' : '') + '" style="--s:' + e[0] + ';--d:' + e[1] + '"><b>' + n(e[3]) + '</b><span class="num">' + e[4] + '</span></div>'; }).join('') +
        (c === 2 ? '<div class="wkg-now" style="--s:3.667" aria-hidden="true"></div>' : '') + '</div>';
    }
    return h + '</div>';
  }
  Y.screens.calendar = { render: function (s) {
    var wk = s.view === 'week';
    return '<section class="screen" aria-labelledby="ph">' + ui.msw('today') +
      ui.head({ title: 'التقويم', sub: n('ديسمبر 2026') + '<span class="sep">|</span>الأسبوع يبدأ الأحد · الجمعة راحة',
        actions: '<button class="btn btn-primary" type="button" data-open="new=event">' + ic('plus') + 'جديد</button>' }) +
      '<div class="cal-tools"><div class="cal-month"><button class="icon-btn" type="button" aria-label="' + (wk ? 'الأسبوع السابق' : 'الشهر السابق') + '" data-toast="السابق">' + ic('back') + '</button>' +
        '<h2>' + (wk ? n('13 – 19 ديسمبر') : n('ديسمبر 2026')) + '</h2><button class="icon-btn" type="button" aria-label="' + (wk ? 'الأسبوع التالي' : 'الشهر التالي') + '" data-toast="التالي">' + ic('fwd') + '</button></div>' +
        '<button class="btn btn-ghost btn-sm" type="button">اليوم</button><span class="spacer"></span>' +
        '<div class="seg" role="group" aria-label="العرض"><button type="button" data-set="view=week" aria-pressed="' + wk + '">أسبوع</button><button type="button" data-set="view=" aria-pressed="' + !wk + '">شهر</button><button type="button" data-toast="عرض الأجندة خارج هذه العينة" aria-pressed="false">أجندة</button></div></div>' +
      '<div class="cal-legend" aria-label="مفتاح الأشكال"><span><i class="lg-ev"></i>موعد</span><span><i class="lg-task"></i>مهمة</span><span><i class="lg-ses"></i>جلسة</span><span><i class="lg-done"></i>عادة منجزة</span><span><i class="lg-sched"></i>عادة مجدولة</span><span><i class="lg-miss"></i>فاتت</span><span><i class="lg-rest"></i>راحة</span></div>' +
      '<div class="grid-2 aside-360" style="margin-top:12px"><div>' + (wk ? weekGrid() : month()) +
        '<div class="cal-sum">' + ic('chart', 'ic-sm') + '<span>هذا الشهر: <b>' + n('14 موعداً') + '</b></span><span>تركيز <b>' + n('22 س') + '</b></span><span>العادات <b class="num ltr">71%</b></span><span>أيام الراحة <b class="num">4</b></span></div></div>' +
        dayPanel() + '</div></section>';
  } };

  /* ---------------- المهام ---------------- */
  function findTask(id) {
    var all = D.tasks.concat(D.upcoming, D.nodate);
    for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
    return D.tasks[1];
  }
  Y.screens.tasks = {
    ownLoading: true,
    render: function (s) {
      var tab = s.tab || 'today', empty = s.state === 'empty', loading = s.state === 'loading';
      var cnt = empty ? { today: 0, upcoming: 0, nodate: 0 } : { today: 8, upcoming: 5, nodate: 3 };
      var scopes = [['today', 'اليوم', cnt.today], ['upcoming', 'القادمة', cnt.upcoming], ['nodate', 'بلا موعد', cnt.nodate], ['done', 'المنجزة', null]];
      var main;
      if (loading) {
        var r = ''; for (var i = 0; i < 6; i++) r += '<div class="skel-row"><span class="skel skel-c"></span><div style="flex:1"><div class="skel skel-line" style="width:' + (45 + (i * 17) % 40) + '%"></div><div class="skel skel-line" style="width:25%;height:9px"></div></div></div>';
        main = '<section class="card" aria-busy="true"><span class="sr">جارٍ تحميل المهام</span><div class="skel skel-line" style="width:22%;height:14px"></div>' + r + '</section>';
      } else if (empty) {
        main = '<section class="card"><div class="empty">' +
          '<span class="e-ico">' + ic('inbox', 'ic-xl') + '</span><h3>لا مهام لليوم</h3><p>يوم خفيف. يمكن إضافة مهمة من الحقل أعلاه، أو سحب مهمة من «القادمة» إلى اليوم.</p>' +
          '<div class="row"><button class="btn btn-primary" type="button" data-open="new=task">' + ic('plus') + 'مهمة جديدة</button><button class="btn btn-ghost" type="button" data-set="tab=upcoming">عرض القادمة</button></div></div></section>';
      } else {
        var sec = function (title, list, o, extra) { return '<div class="section-label"><span>' + title + ' (' + n(list.length) + ')</span>' + (extra || '') + '</div><ul class="tasks">' + list.map(function (t) { return ui.taskRow(t, o); }).join('') + '</ul>'; };
        var body = '';
        if (tab === 'today') {
          body = sec('متأخرة', D.tasks.filter(function (t) { return t.when === 'late'; }), {}, '<button class="btn btn-quiet btn-sm" type="button" data-toast="نُقلت إلى اليوم">نقل إلى اليوم</button>') +
            sec('اليوم', D.tasks.filter(function (t) { return t.when === 'today' && !t.done; })) +
            '<button class="done-fold" type="button" aria-expanded="true">' + ic('down', 'ic-sm') + 'منجزة اليوم (' + n(2) + ')</button><ul class="tasks">' + D.tasks.filter(function (t) { return t.done; }).map(function (t) { return ui.taskRow(t); }).join('') + '</ul>';
        } else if (tab === 'upcoming') {
          body = sec('غداً', D.upcoming.filter(function (t) { return t.day === 'غداً'; }), { date: true }) + sec('لاحقاً', D.upcoming.filter(function (t) { return t.day === 'لاحقاً'; }), { date: true });
        } else if (tab === 'nodate') {
          body = sec('بلا موعد', D.nodate, { today: true });
        } else {
          body = sec('أُنجزت اليوم', D.tasks.filter(function (t) { return t.done; })) + sec('أُنجزت أمس', [{ id: 'd1', title: 'تحديث خطة العرض', done: '18:20' }, { id: 'd2', title: 'إرسال تقرير نوفمبر', done: '11:05' }, { id: 'd3', title: 'شراء هدية لأخي', done: '19:40' }]);
        }
        main = '<section class="card">' + body + '</section>';
      }
      var goals = [['كل الأهداف', empty ? 0 : 8], ['إتقان العروض', 2], ['ادخار 2027', 1], ['شهادة التحول الرقمي', 2], ['قراءة 24 كتاباً', 2], ['بلا هدف', 4]];
      return '<section class="screen" aria-labelledby="ph">' + ui.msw('progress') +
        ui.head({ title: 'المهام', sub: empty ? 'لا شيء مفتوح اليوم' : n('6 مفتوحة اليوم') + '<span class="sep">|</span>' + n('1 متأخرة') + '<span class="sep">|</span>' + n('2 منجزة'),
          actions: '<button class="btn btn-ghost m-ic" type="button" aria-label="ترتيب وتصفية">' + ic('filter') + '<span class="lbl">ترتيب</span></button><button class="btn btn-primary" type="button" data-open="new=task">' + ic('plus') + 'مهمة جديدة</button>' }) +
        '<div class="filters section"><div class="seg seg-lg" role="tablist" aria-label="نطاق المهام">' + scopes.map(function (x) {
          return '<button type="button" role="tab" data-set="tab=' + (x[0] === 'today' ? '' : x[0]) + '" aria-selected="' + (tab === x[0]) + '">' + x[1] + (x[2] != null ? ' <span class="cnt num">' + x[2] + '</span>' : '') + '</button>';
        }).join('') + '</div></div>' +
        '<label class="quick-add" style="margin-top:12px">' + ic('plus') + '<span class="sr">إضافة مهمة</span><input type="text" placeholder="إضافة مهمة إلى اليوم… مثلاً: الاتصال بالبنك غداً 10 صباحاً">' +
          '<span class="qa-chips"><button class="opt" type="button">' + ic('cal', 'ic-xs') + 'اليوم</button><button class="opt" type="button">' + ic('target', 'ic-xs') + 'هدف</button></span></label>' +
        '<div class="grid-2 aside">' + main +
          '<div class="stack"><section class="card" aria-labelledby="ts-h"><div class="card-head"><h2 class="card-title sm" id="ts-h">الملخص</h2></div>' +
            '<div class="kv" style="--n:2"><div><b class="num">' + (empty ? 0 : 6) + '</b><span>مفتوحة اليوم</span></div><div><b class="num">' + (empty ? 0 : 1) + '</b><span>متأخرة</span></div><div><b class="num">' + (empty ? 0 : 2) + '</b><span>منجزة اليوم</span></div><div><b class="num">' + (empty ? '0' : '11') + ' <small>من ' + (empty ? 0 : 19) + '</small></b><span>هذا الأسبوع</span></div></div>' +
            '<p class="note-line" style="margin-top:12px">' + ic('clock', 'ic-xs') + 'المجموع المقدّر لليوم ' + n(empty ? '0 د' : '2 س 20 د') + '، والمتاح قبل الاجتماع ' + n('2 س 50 د') + '.</p></section>' +
          '<section class="card" aria-labelledby="tg-h"><div class="card-head"><h2 class="card-title sm" id="tg-h">حسب الهدف</h2></div><div class="opts" role="radiogroup" aria-label="تصفية حسب الهدف" style="flex-direction:column;align-items:stretch">' +
            goals.map(function (g, i) { return '<button class="opt" type="button" role="radio" aria-checked="' + (i === 0) + '" style="justify-content:space-between"><span>' + n(g[0]) + '</span><span class="num muted">' + (empty ? 0 : g[1]) + '</span></button>'; }).join('') + '</div></section></div>' +
        '</div></section>';
    }
  };

  /* ---------------- العادات ---------------- */
  Y.screens.habits = { render: function () {
    var names = ['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];
    var strength = { h1: 92, h2: 88, h3: 71, h4: 78, h5: 64, h6: 69, h7: 81, h8: 52, h9: 74 };
    var streak = { h1: 21, h2: 34, h3: 2, h4: 12, h5: 0, h6: 0, h7: 9, h8: 0, h9: 5 };
    var groups = D.habitGroups.map(function (g) {
      return '<div class="h-group"><div class="h-group-head">' + (g.now ? '<span class="tag-now">الآن</span>' : '') + g.name + '<span class="muted">' + n(g.habits.filter(function (h) { return h.done; }).length + ' من ' + g.habits.length) + '</span></div><ul class="habit-grid" style="grid-template-columns:minmax(0,1fr)">' +
        g.habits.map(function (h) {
          var wk = D.habitWeek[h.id];
          return '<li class="habit"><span class="h-ico">' + ic(h.icon) + '</span><a class="h-body" href="?screen=habit" data-go="habit"><div class="h-title">' + n(h.title) + '</div>' +
            '<div class="h-sub">' + (streak[h.id] ? 'سلسلة ' + n(streak[h.id] + ' يوماً') : 'بداية جديدة اليوم') + ' · القوة ' + n(strength[h.id]) + '</div></a>' +
            '<div class="hm" aria-hidden="true" style="display:flex;gap:4px">' + wk.slice(0, 3).map(function (v) { var c = v === 1 ? 'done' : v === 0 ? 'miss' : 'part'; return '<span class="dotc ' + c + '" style="width:16px;height:16px' + (c === 'part' ? ';--p:' + Math.round(v * 100) + '%' : '') + '"></span>'; }).join('') + '</div>' +
            (h.kind === 'count' ? '<button class="step-btn" type="button" data-step="' + h.id + '" aria-label="إضافة إلى ' + h.title + '"><span class="num ltr">' + h.stepLabel + '</span></button>' :
              '<button class="check" type="button" role="checkbox" aria-checked="' + !!h.done + '" aria-label="إنجاز: ' + h.title + '"><span class="box">' + ic('check') + '</span></button>') + '</li>';
        }).join('') + '</ul></div>';
    }).join('');
    var rows = [];
    D.habitGroups.forEach(function (g) { g.habits.forEach(function (h) { rows.push(h); }); });
    var hm = '<div class="hm" role="table" aria-label="العادات هذا الأسبوع"><div class="hm-row head" role="row"><span></span>' + names.map(function (d) { return '<span role="columnheader">' + d.slice(0, 1) + '</span>'; }).join('') + '</div>' +
      rows.map(function (h) {
        return '<div class="hm-row" role="row"><span class="hm-n" role="rowheader">' + n(h.title) + '</span>' + D.habitWeek[h.id].map(function (v, i) {
          var c = v === 1 ? 'done' : v === 'r' ? 'rest' : v === 'f' ? 'future' : v === 0 ? 'miss' : 'part';
          return '<span role="cell"><span class="dotc ' + c + (i === 2 ? ' today' : '') + '"' + (c === 'part' ? ' style="--p:' + Math.round(v * 100) + '%"' : '') + '></span></span>';
        }).join('') + '</div>';
      }).join('') + '</div>';
    return '<section class="screen" aria-labelledby="ph">' + ui.msw('progress') +
      ui.head({ title: 'العادات', sub: n('4 من 9 اليوم') + '<span class="sep">|</span>' + 'آخر ' + n(7) + ' أيام <span class="num ltr">74%</span>',
        actions: '<a class="btn btn-ghost" href="?screen=achievements" data-go="achievements">' + ic('award') + 'إنجازاتي</a><button class="btn btn-primary" type="button" data-toast="محرر العادة خارج هذه العينة">' + ic('plus') + 'عادة جديدة</button>' }) +
      '<div class="filters section"><div class="seg" role="group" aria-label="العرض"><button type="button" aria-pressed="true">اليوم</button><button type="button" aria-pressed="false">كل العادات <span class="cnt num">11</span></button><button type="button" aria-pressed="false">مؤرشفة <span class="cnt num">2</span></button></div></div>' +
      '<div class="grid-2" style="grid-template-columns:minmax(0,1.45fr) minmax(340px,1fr)"><section class="card habits-card" aria-label="عادات اليوم">' + groups + '</section>' +
        '<div class="stack"><section class="card" aria-labelledby="ho-h"><div class="card-head"><h2 class="card-title sm" id="ho-h">نظرة على العادات</h2><span class="count">' + n('13 – 19 ديسمبر') + '</span></div>' +
          '<div class="kv" style="--n:2;margin-bottom:14px"><div><b class="num">4 <small>من 9</small></b><span>اليوم</span></div><div><b class="num ltr">74%</b><span>آخر 7 أيام</span></div><div><b class="num">34</b><span>أطول سلسلة حالية</span></div><div><b class="num">1 <small>من 2</small></b><span>أيام السماح المتاحة</span></div></div>' + hm +
          '<div class="cal-legend" style="margin-top:12px"><span><i class="lg-done"></i>أُنجزت</span><span><i class="lg-sched"></i>جزئياً</span><span><i class="lg-miss"></i>فاتت</span><span><i class="lg-rest"></i>راحة</span></div></section>' +
          '<section class="card tint" aria-labelledby="hn-h"><div class="card-head"><h2 class="card-title sm" id="hn-h">' + ic('trend', 'ic-sm') + ' ملاحظة الأسبوع</h2></div><p class="note-line" style="font-size:var(--fs-sm);color:var(--ink-2)">العادات المسائية أضعف هذا الأسبوع: «بلا شاشات بعد 10» فاتت يومين متتاليين. قد يساعد تذكير قبلها بنصف ساعة.</p></section></div>' +
      '</div></section>';
  } };

  /* ---------------- تفاصيل العادة ---------------- */
  Y.screens.habit = { render: function () {
    var yr = '';
    for (var w = 0; w < 53; w++) for (var d = 0; d < 7; d++) {
      var idx = w * 7 + d, past = idx < 349 - 2, cls = '';
      if (d === 5) cls = 'r';
      else if (past) { var v = (idx * 37 + w * 11) % 10; cls = idx < 40 ? (v > 6 ? 'l1' : '') : v > 8 ? '' : v > 6 ? 'l2' : v > 3 ? 'l3' : 'l4'; }
      yr += '<i class="' + cls + '"></i>';
    }
    var bars = [['أحد', 86], ['إثنين', 78], ['ثلاثاء', 74], ['أربعاء', 81], ['خميس', 62], ['جمعة', 0], ['سبت', 55]];
    return '<section class="screen" aria-labelledby="ph">' + ui.msw('progress') +
      ui.head({ back: 'habits', eyebrow: 'عادة · الضحى', title: 'قراءة 20 صفحة', sub: 'كل يوم عدا الجمعة<span class="sep">|</span>هدف: قراءة ' + n(24) + ' كتاباً<span class="sep">|</span>منذ ' + n('3 سبتمبر 2026'),
        actions: '<button class="btn btn-ghost m-ic" type="button" data-toast="محرر العادة خارج هذه العينة" aria-label="تعديل العادة">' + ic('edit') + '<span class="lbl">تعديل</span></button><button class="btn btn-primary" type="button" data-step="h4">' + ic('plus') + 'إضافة ' + n(5) + ' صفحات</button>' }) +
      '<div class="grid-2" style="grid-template-columns:minmax(0,1fr) minmax(0,1.6fr)"><div class="stack">' +
        '<section class="card" aria-labelledby="hd-h"><div class="card-head"><h2 class="card-title" id="hd-h">اليوم</h2><span class="tag-now">الآن</span></div>' +
          '<div class="focus-start" style="grid-template-columns:auto minmax(0,1fr)"><div class="ring-wrap big"><svg class="ring" viewBox="0 0 52 52" aria-hidden="true"><circle class="trk" cx="26" cy="26" r="22"/><circle class="val" cx="26" cy="26" r="22" pathLength="100" stroke-dasharray="60 100"/></svg><div class="ring-c"><b class="num">12</b><span>من ' + n(20) + ' صفحة</span></div></div>' +
          '<div class="fs-r"><div class="row"><button class="step-btn" type="button" data-step="h4"><span class="num ltr">+1</span></button><button class="step-btn" type="button" data-step="h4"><span class="num ltr">+5</span></button><button class="btn btn-ghost btn-sm" type="button" data-toast="سُجّلت العادة منجزة">' + ic('check', 'ic-sm') + 'اكتملت</button></div>' +
          '<p class="note-line">' + ic('book', 'ic-xs') + 'الكتاب الحالي: «قوة العادات» · صفحة ' + n(214) + ' من ' + n(371) + '</p></div></div></section>' +
        '<section class="card" aria-labelledby="hs-h"><div class="card-head"><h2 class="card-title" id="hs-h">القوة</h2><b class="num" style="font-size:24px">78</b></div><div class="bar lg"><i style="--p:78%"></i></div>' +
          '<p class="note-line" style="margin-top:10px">' + ic('info', 'ic-xs') + 'تزيد مع كل يوم منجز وتقلّ ببطء مع الفوائت، فلا يمحوها يوم واحد. وأيام الراحة لا تُحسب.</p>' +
          '<div class="kv" style="--n:3;margin-top:12px"><div><b class="num">12</b><span>السلسلة الحالية</span></div><div><b class="num">31</b><span>الأطول</span></div><div><b class="num">11 <small>من 13</small></b><span>هذا الشهر</span></div></div></section>' +
        '<section class="card" aria-labelledby="hpl-h"><div class="card-head"><h2 class="card-title" id="hpl-h">الخطة</h2><button class="btn btn-quiet btn-sm" type="button" data-toast="محرر العادة خارج هذه العينة">تعديل</button></div>' +
          '<div class="set-row"><div class="sr-t"><b>الهدف اليومي</b><span>' + n('20 صفحة') + '، بخطوة ' + n(5) + '</span></div></div><div class="set-row"><div class="sr-t"><b>الأيام</b><span>الأحد إلى السبت، عدا الجمعة</span></div></div>' +
          '<div class="set-row"><div class="sr-t"><b>الوقت</b><span>الضحى، ' + n('09:30 – 12:00') + '</span></div></div><div class="set-row"><div class="sr-t"><b>التذكير</b><span>' + n('10:00') + '، مرة واحدة</span></div><button class="switch" type="button" role="switch" aria-checked="true" aria-label="التذكير"></button></div></section>' +
      '</div><div class="stack">' +
        '<section class="card" aria-labelledby="hy-h"><div class="card-head"><h2 class="card-title" id="hy-h">خريطة السنة <span class="count">' + n(2026) + '</span></h2><span class="count">' + n('214 يوماً منجزاً') + '</span></div>' +
          '<div class="yr-wrap"><div class="yr" role="img" aria-label="خريطة أيام القراءة في 2026">' + yr + '</div></div>' +
          '<div class="yr-legend"><span>أقل</span><i style="background:var(--surface-2)"></i><i style="background:var(--s1)"></i><i style="background:var(--s2)"></i><i style="background:var(--s3)"></i><i style="background:var(--s4)"></i><span>أكثر</span><span style="margin-inline-start:12px"><i style="background:repeating-linear-gradient(135deg,var(--surface-3) 0 2px,transparent 2px 4px)"></i> راحة</span></div></section>' +
        '<div class="grid-2 even" style="margin-top:0"><section class="card" aria-labelledby="hpt-h"><div class="card-head"><h2 class="card-title sm" id="hpt-h">الأنماط</h2><span class="count">نسبة الإنجاز حسب اليوم</span></div>' +
          '<div class="bars7" role="img" aria-label="أعلى إنجاز يوم الأحد، وأضعفه يوم السبت">' + bars.map(function (b, i) { return '<div class="b' + (b[1] >= 80 ? ' hi' : '') + (i === 2 ? ' today' : '') + (b[1] === 0 ? ' zero' : '') + '"><em class="num">' + (b[1] ? b[1] + '%' : '—') + '</em><i style="--p:' + Math.max(b[1], 3) + '%"></i><span>' + b[0] + '</span></div>'; }).join('') + '</div>' +
          '<p class="note-line" style="margin-top:10px">' + ic('trend', 'ic-xs') + 'السبت أضعف الأيام. والجمعة يوم راحة.</p></section>' +
        '<section class="card" aria-labelledby="hl-h"><div class="card-head"><h2 class="card-title sm" id="hl-h">السجل</h2></div>' +
          [['اليوم', '12 من 20 · جارية'], ['الإثنين 14', '20 من 20'], ['الأحد 13', '25 من 20'], ['السبت 12', '20 من 20'], ['الجمعة 11', 'راحة']].map(function (l) { return '<div class="log-row"><span class="lr-d">' + n(l[0]) + '</span><span class="lr-v">' + n(l[1]) + '</span></div>'; }).join('') + '</section></div>' +
        '<section class="card" aria-labelledby="hnt-h"><div class="card-head"><h2 class="card-title sm" id="hnt-h">الملاحظات</h2></div><div class="thread-n">' +
          '<div class="note"><p>القراءة بعد الفطور أسهل من المساء. نُقلت إلى الضحى.</p><div class="n-m"><span>' + n('2 نوفمبر') + '</span><button type="button">تعديل</button></div></div>' +
          '<div class="n-compose"><label class="sr" for="hn">ملاحظة جديدة</label><textarea id="hn" rows="1" placeholder="ملاحظة عن هذه العادة…"></textarea><button class="icon-btn send" type="button" aria-label="حفظ الملاحظة">' + ic('send', 'ic-sm flip') + '</button></div></div></section>' +
      '</div></div></section>';
  } };

  /* ---------------- إنجازاتي ---------------- */
  Y.screens.achievements = { render: function () {
    var got = [['award', 'أول سلسلة 30 يوماً', 'كتابة الامتنان · 18 نوفمبر'], ['timer', '50 ساعة تركيز', 'منذ بداية الخطة · 9 ديسمبر'], ['book', '19 كتاباً هذا العام', 'آخرها «قوة العادات»'], ['users', '10 أسابيع من اللقاء العائلي', 'دون انقطاع']];
    var lock = [['award', 'سلسلة 60 يوماً', 'الأقرب: كتابة الامتنان، بقي 26 يوماً'], ['timer', '100 ساعة تركيز', 'بقي 48 ساعة تقريباً'], ['target', 'إغلاق أول هدف في الدورة', 'الأقرب: لقاء عائلي أسبوعي، 85%']];
    var row = function (a, l) { return '<div class="ach' + (l ? ' locked' : '') + '"><span class="a-ico">' + ic(l ? 'lock' : a[0]) + '</span><div class="a-t"><b>' + n(a[1]) + '</b><span>' + n(a[2]) + '</span></div>' + (l ? '' : ic('check', 'ic-sm')) + '</div>'; };
    return '<section class="screen" aria-labelledby="ph">' + ui.msw('progress') +
      ui.head({ back: 'habits', title: 'إنجازاتي', sub: n('4 محققة') + '<span class="sep">|</span>' + n('3 قريبة') + '<span class="sep">|</span>بلا نقاط ولا ترتيب بين الناس' }) +
      '<div class="grid-2 even"><div class="stack">' +
        '<section class="card" aria-labelledby="ag-h"><div class="card-head"><h2 class="card-title" id="ag-h">ما تحقق</h2></div>' + got.map(function (a) { return row(a); }).join('') + '</section>' +
        '<section class="card" aria-labelledby="agr-h"><div class="card-head"><h2 class="card-title" id="agr-h">أيام السماح</h2><span class="count">يومان كل أسبوع</span></div>' +
          '<div class="grace"><div class="g-day"><b>متاح</b><span>يُستعمل تلقائياً إن فات يوم، فلا تنقطع السلسلة</span></div><div class="g-day used"><b>استُعمل الإثنين ' + n(14) + '</b><span>بلا شاشات بعد 10 مساءً</span></div></div>' +
          '<p class="note-line" style="margin-top:10px">' + ic('shield', 'ic-xs') + 'السماح يحفظ السلسلة ولا يُحسب إنجازاً. ويتجدد صباح كل أحد.</p></section>' +
      '</div><div class="stack">' +
        '<section class="card" aria-labelledby="al-h"><div class="card-head"><h2 class="card-title" id="al-h">لم يحن بعد</h2></div>' + lock.map(function (a) { return row(a, true); }).join('') + '</section>' +
        '<section class="card" aria-labelledby="an-h"><div class="card-head"><h2 class="card-title" id="an-h">القادم</h2></div>' +
          '<div class="due-row"><span class="ms warm"></span><div class="dr-b"><b>' + n('20 كتاباً') + '</b><span>قراءة ' + n(24) + ' كتاباً · بقي كتاب واحد</span></div><span class="pill warm">' + n('5 أيام') + '</span></div>' +
          '<div class="due-row"><span class="ms"></span><div class="dr-b"><b>سلسلة ' + n(14) + ' يوماً</b><span>قراءة ' + n(20) + ' صفحة · الحالية ' + n(12) + '</span></div><span class="pill open">' + n('يومان') + '</span></div>' +
          '<div class="due-row"><span class="ms"></span><div class="dr-b"><b>' + n('30 يوماً') + ' من المشي</b><span>المشي ' + n('6,000') + ' خطوة</span></div><span class="pill open">يناير</span></div></section>' +
      '</div></div></section>';
  } };

  /* ---------------- الأهداف ---------------- */
  function roadmap() {
    var months = ['نوفمبر', 'ديسمبر', 'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر'];
    var tracks = [
      ['brief', 'العمل', 'إتقان العروض', [[0, 5, 60, 'إتقان العروض التقديمية']], [[1.5, 1], [3.3, 0]]],
      ['cap', 'التطور المهني', 'شهادة التحول الرقمي', [[0.6, 7.4, 40, 'شهادة التحول الرقمي']], [[1, 1], [2.9, 0], [7.5, 0]]],
      ['book', 'التعلّم', 'القراءة', [[0, 2, 79, 'قراءة 24 كتاباً في 2026', 1]], [[1.65, 0], [2, 0]]],
      ['archive', 'المال', 'الادخار', [[0, 12, 35, 'ادخار 2027']], [[2.9, 0], [5.9, 0]]],
      ['users', 'العلاقات والصحة', 'عادات مستمرة', [[0, 12, 85, 'لقاء عائلي أسبوعي'], [0, 12, 70, 'المشي 6,000 خطوة', 0, 46]], []]
    ];
    var pct = function (m) { return (m / 12 * 100).toFixed(2) + '%'; };
    return '<div class="road card" style="padding:0"><div class="road-scroll" tabindex="0" aria-label="خارطة الأهداف على 12 شهراً"><div class="road-in">' +
      '<div class="road-head"><span>المسار</span>' + months.map(function (m, i) { return '<span' + (i === 1 ? ' class="q"' : '') + '>' + m + (i === 2 ? ' ' + n(2027) : '') + '</span>'; }).join('') + '</div>' +
      tracks.map(function (t) {
        return '<div class="road-track"><div class="rt-name">' + ic(t[0], 'ic-sm') + '<span>' + t[1] + '<small>' + t[2] + '</small></span></div><div class="rt-lane"' + (t[3].length > 1 ? ' style="min-height:96px"' : '') + '>' +
          t[3].map(function (b) { return '<div class="rbar' + (b[4] ? ' behind' : '') + '" style="--x:' + pct(b[0]) + ';--w:' + pct(b[1]) + ';--p:' + b[2] + '%' + (b[5] ? ';--y:' + b[5] + 'px' : '') + '"><span>' + n(b[3]) + '</span><span class="rb-p num ltr">' + b[2] + '%</span></div>'; }).join('') +
          t[4].map(function (m) { return '<span class="rmile' + (m[1] ? ' done' : '') + '" style="--x:' + pct(m[0]) + '" role="img" aria-label="محطة"></span>'; }).join('') + '</div></div>';
      }).join('') +
      '<div class="road-today" style="--t:.122"><span>اليوم</span></div></div></div></div>';
  }
  Y.screens.goals = { render: function (s) {
    var v = s.view === 'roadmap' ? 'roadmap' : s.view === 'due' ? 'due' : 'tree';
    var body;
    if (v === 'roadmap') body = roadmap();
    else if (v === 'due') {
      var items = [];
      D.goals.forEach(function (g) { g.ms.forEach(function (m) { if (!m.done) items.push([m, g]); }); });
      body = '<section class="card">' + items.slice(0, 8).map(function (x) { return '<div class="due-row"><span class="ms' + (x[0].warm ? ' warm' : '') + '"></span><div class="dr-b"><b>' + n(x[0].t) + '</b><span>' + n(x[1].title) + '</span></div><span class="pill ' + (x[0].warm ? 'warm' : 'open') + '">' + n(x[0].due || '—') + '</span></div>'; }).join('') + '</section>';
    } else {
      body = '<div class="tree">' + D.goals.map(function (g) {
        return '<article class="gcard"><div class="row" style="justify-content:space-between;flex-wrap:nowrap;align-items:flex-start"><div style="min-width:0"><h3>' + n(g.title) + '</h3><div class="gc-m">' + g.area + ' · ' + n(g.due) + (g.note ? ' · ' + n(g.note) : '') + '</div></div>' +
          '<span class="pill ' + (g.state === 'behind' ? 'warm' : 'ok') + '">' + (g.state === 'behind' ? 'متأخر عن الوتيرة' : 'على الوتيرة') + '</span></div>' +
          '<div class="h-prog" style="margin-top:12px"><span class="bar' + (g.state === 'behind' ? ' warm' : '') + '"><i style="--p:' + g.p + '%"></i></span><span class="h-count num ltr">' + g.p + '%</span></div>' +
          '<ul>' + g.ms.map(function (m) { return '<li><span class="ms' + (m.done ? ' done' : m.warm ? ' warm' : '') + '" aria-hidden="true"></span><span class="grow">' + n(m.t) + '</span><span class="muted num" style="font-size:var(--fs-cap)">' + (m.done ? 'تمّت' : n(m.due || '')) + '</span></li>'; }).join('') + '</ul></article>';
      }).join('') + '</div>';
    }
    return '<section class="screen" aria-labelledby="ph">' + ui.msw('progress') +
      ui.head({ title: 'الأهداف', sub: 'الدورة الثانية<span class="sep">|</span>اليوم ' + n(16) + ' من ' + n(90) + '<span class="sep">|</span>' + n('6 أهداف'),
        actions: '<a class="btn btn-ghost m-ic" href="?screen=mission" data-go="mission" aria-label="رسالتي ورؤيتي">' + ic('compass') + '<span class="lbl">رسالتي ورؤيتي</span></a><button class="btn btn-primary" type="button" data-toast="محرر الهدف خارج هذه العينة">' + ic('plus') + 'هدف جديد</button>' }) +
      '<section class="card section" aria-labelledby="gp-h"><div class="card-head"><h2 class="card-title" id="gp-h">الوتيرة</h2><div class="pace-counts"><span class="pill ok">' + n('5 على الوتيرة') + '</span><span class="pill warm">' + n('1 متأخر') + '</span></div></div>' +
        '<div class="pace"><div><div class="pace-track" role="img" aria-label="المنجز 55% والمتوقع اليوم 62%"><span class="act" style="--a:55%"></span><span class="exp" style="--e:62%" data-l="المتوقع اليوم 62%"></span></div>' +
        '<div class="pace-legend"><span>بداية الدورة ' + n('30 نوفمبر') + '</span><span>المنجز <b class="num ltr">55%</b></span><span>نهاية الدورة ' + n('27 فبراير') + '</span></div></div></div></section>' +
      '<div class="row section" style="justify-content:space-between"><div class="seg" role="group" aria-label="العرض">' +
        [['tree', 'الأهداف', 'tree'], ['roadmap', 'الخارطة', 'map'], ['due', 'الأقرب استحقاقاً', 'clock']].map(function (x) { return '<button type="button" data-set="view=' + (x[0] === 'tree' ? '' : x[0]) + '" aria-pressed="' + (v === x[0]) + '">' + ic(x[2], 'ic-sm') + x[1] + '</button>'; }).join('') + '</div>' +
        '<span class="muted" style="font-size:var(--fs-cap)">المحطات المعيّنة بالمعين، والممتلئة أُنجزت</span></div>' +
      '<div style="margin-top:12px">' + body + '</div></section>';
  } };

  /* ---------------- Overlays: new (event / task) and task details ---------------- */
  function alertField(id) {
    return '<div class="field"><span class="field-label" id="' + id + '">التنبيه</span><div class="row" role="group" aria-labelledby="' + id + '" style="flex-wrap:nowrap">' +
      '<span class="muted" style="font-size:var(--fs-sm)">قبل</span><label class="sr" for="' + id + 'n">المدة</label><input class="input" id="' + id + 'n" inputmode="numeric" value="30" style="width:84px;text-align:center">' +
      '<div class="select-wrap" style="flex:1"><label class="sr" for="' + id + 'u">الوحدة</label><select class="select" id="' + id + 'u"><option>دقيقة</option><option>ساعة</option><option>يوم</option></select>' + ic('down', 'ic-sm') + '</div>' +
      '<button class="icon-btn" type="button" aria-label="حذف التنبيه">' + ic('x', 'ic-sm') + '</button></div>' +
      '<button class="btn btn-quiet btn-sm" type="button" style="align-self:flex-start">' + ic('plus', 'ic-sm') + 'تنبيه ثانٍ</button></div>';
  }
  function sel(id, label, opts) {
    return '<div class="field"><label class="field-label" for="' + id + '">' + label + '</label><div class="select-wrap"><select class="select" id="' + id + '">' + opts.map(function (o) { return '<option>' + o + '</option>'; }).join('') + '</select>' + ic('down', 'ic-sm') + '</div></div>';
  }
  Y.overlays['new'] = function (kind) {
    var ev = kind !== 'task';
    var body = ev ?
      '<div class="field"><label class="field-label" for="nt">العنوان</label><input class="input" id="nt" placeholder="مثلاً: مكالمة مع المرشد المهني" autofocus></div>' +
      '<div class="field"><label class="field-label" for="nd">التاريخ</label><input class="input" id="nd" value="الأربعاء، 16 ديسمبر 2026"></div>' +
      '<div class="set-row" style="min-height:44px;padding:0;border:0"><div class="sr-t"><b>طوال اليوم</b></div><button class="switch" type="button" role="switch" aria-checked="false" aria-label="طوال اليوم"></button></div>' +
      '<div class="f-row"><div class="field"><label class="field-label" for="ns">البداية</label><input class="input num" id="ns" value="10:00"></div><div class="field"><label class="field-label" for="ne">النهاية</label><input class="input num" id="ne" value="11:00"></div></div>' +
      sel('nr', 'التكرار', ['لا يتكرر', 'كل يوم', 'كل أسبوع في اليوم نفسه', 'كل شهر', 'مخصص…']) +
      '<div class="field"><label class="field-label" for="nl">المكان أو الرابط</label><input class="input" id="nl" placeholder="اختياري"></div>' + alertField('na') :
      '<div class="field"><label class="field-label" for="nt">المهمة</label><input class="input" id="nt" placeholder="مثلاً: الاتصال بالبنك" autofocus></div>' +
      '<div class="f-row"><div class="field"><label class="field-label" for="nd">التاريخ</label><input class="input" id="nd" value="اليوم، 15 ديسمبر"></div><div class="field"><label class="field-label" for="ntm">الوقت</label><input class="input" id="ntm" placeholder="بلا وقت"></div></div>' +
      '<div class="field"><span class="field-label">المدة المقدّرة</span><div class="opts" role="radiogroup" aria-label="المدة">' + ['15 د', '30 د', '45 د', '60 د', 'مخصص'].map(function (o, i) { return '<button class="opt" type="button" role="radio" aria-checked="' + (i === 1) + '">' + n(o) + '</button>'; }).join('') + '</div></div>' +
      '<div class="f-row">' + sel('nlst', 'القائمة', ['العمل', 'المنزل', 'شخصي', 'تعلّم']) + sel('ng', 'الهدف', ['بلا هدف', 'إتقان العروض التقديمية', 'ادخار 2027', 'شهادة التحول الرقمي', 'قراءة 24 كتاباً']) + '</div>' +
      '<div class="field"><span class="field-label">الأولوية</span><div class="seg" role="radiogroup" aria-label="الأولوية"><button type="button" role="radio" aria-pressed="false">منخفضة</button><button type="button" role="radio" aria-pressed="true">عادية</button><button type="button" role="radio" aria-pressed="false">عالية</button></div></div>' +
      sel('nr', 'التكرار', ['لا يتكرر', 'كل يوم', 'أيام العمل', 'كل أسبوع', 'مخصص…']) + alertField('na');
    return '<div class="drawer" role="dialog" aria-modal="true" aria-labelledby="nw-h" data-overlay="new"><div class="dr-head"><h2 id="nw-h">جديد</h2><button class="icon-btn" type="button" data-close="new" aria-label="إغلاق">' + ic('x') + '</button></div>' +
      '<div class="dr-body"><div class="seg seg-lg" role="tablist" aria-label="النوع" style="align-self:flex-start"><button type="button" role="tab" data-set="new=event" aria-selected="' + ev + '">' + ic('cal', 'ic-sm') + 'موعد</button><button type="button" role="tab" data-set="new=task" aria-selected="' + !ev + '">' + ic('square', 'ic-sm') + 'مهمة</button></div>' + body + '</div>' +
      '<div class="dr-foot"><button class="btn btn-quiet" type="button" data-close="new">إلغاء</button><span class="grow"></span><button class="btn btn-primary" type="button" data-close="new" data-toast="حُفظ">' + ic('check') + 'حفظ</button></div></div>';
  };
  Y.overlays.task = function (id) {
    var t = findTask(id);
    var off = Y.s.state === 'offline';
    var row = function (icon, k, v) { return '<div class="set-row" style="min-height:48px"><div class="row" style="flex-wrap:nowrap;gap:10px;color:var(--ink-3)">' + ic(icon, 'ic-sm') + '<span style="font-size:var(--fs-sm)">' + k + '</span></div><button class="btn btn-quiet btn-sm" type="button" style="color:var(--ink)">' + v + '</button></div>'; };
    return '<div class="drawer w480" role="dialog" aria-modal="true" aria-labelledby="td-h" data-overlay="task"><div class="dr-head"><div class="row" style="flex-wrap:nowrap;min-width:0">' +
      '<button class="check" type="button" role="checkbox" aria-checked="' + !!t.done + '" aria-label="إنجاز المهمة"><span class="box">' + ic('check') + '</span></button><h2 id="td-h" style="min-width:0">' + n(t.title) + '</h2></div>' +
      '<div class="row" style="flex-wrap:nowrap;gap:0"><button class="icon-btn" type="button" aria-label="إضافة إلى المفضلة">' + ic('star') + '</button><button class="icon-btn" type="button" aria-label="خيارات">' + ic('more') + '</button><button class="icon-btn" type="button" data-close="task" aria-label="إغلاق">' + ic('x') + '</button></div></div>' +
      '<div class="dr-body">' +
        (t.when === 'late' ? '<div class="banner" style="margin:0">' + ic('clock') + '<span class="b-t">متأخرة منذ أمس. يمكن نقلها إلى اليوم أو إلى موعد آخر.</span></div>' : '') +
        '<div>' + row('list', 'القائمة', t.list || 'العمل') + row('cal', 'الموعد', t.when === 'late' ? 'الإثنين ' + n(14) + ' ديسمبر' : t.date ? n(t.date) : 'اليوم' + (t.at ? '، ' + n(t.at) : '')) +
          row('hourglass', 'المدة', n((t.dur || 20) + ' دقيقة')) + row('flag', 'الأولوية', t.prio === 'high' ? 'عالية' : 'عادية') + row('target', 'الهدف', t.goal ? n(t.goal) : 'بلا هدف') +
          row('repeat', 'التكرار', 'لا يتكرر') + row('bell', 'التذكير', t.at ? 'قبل ' + n(30) + ' دقيقة' : 'بلا تذكير') + '</div>' +
        '<div><div class="section-label">خطوات <span class="muted">' + n('1 من 3') + '</span></div><ul class="tasks">' +
          [['جمع أرقام نوفمبر وديسمبر', true], ['مقارنة البنود بالخطة الشهرية', false], ['تحديد ثلاثة بنود للتقليل', false]].map(function (x) { return '<li class="task' + (x[1] ? ' done' : '') + '"><button class="check sq" type="button" role="checkbox" aria-checked="' + x[1] + '" aria-label="' + x[0] + '"><span class="box">' + ic('check') + '</span></button><span class="t-body"><span class="t-title">' + x[0] + '</span></span></li>'; }).join('') +
          '</ul><button class="btn btn-quiet btn-sm" type="button">' + ic('plus', 'ic-sm') + 'خطوة</button></div>' +
        '<div><div class="section-label">الملاحظات <span class="muted">' + n(off ? 3 : 2) + '</span></div><div class="thread-n">' +
          '<div class="note"><p>الفاتورة الكبيرة هذا الشهر من صيانة المكيف، وتُحسب مرة واحدة.</p><div class="n-m"><span>أمس ' + n('21:10') + '</span><button type="button">تعديل</button></div></div>' +
          '<div class="note"><p>يُراجَع بند الاشتراكات: ثلاثة لم تُستعمل منذ شهرين.</p><div class="n-m"><span>اليوم ' + n('10:32') + '</span><button type="button">تعديل</button></div></div>' +
          (off ? '<div class="note pending"><p>تذكير: إرسال الملخص للعائلة بعد المراجعة.</p><div class="n-m">' + ic('wifioff', 'ic-xs') + '<span>بانتظار الإرسال</span></div></div>' : '') +
          '<div class="n-compose"><label class="sr" for="tn">ملاحظة جديدة</label><textarea id="tn" rows="1" placeholder="إضافة ملاحظة…"></textarea><button class="icon-btn send" type="button" aria-label="حفظ الملاحظة">' + ic('send', 'ic-sm flip') + '</button></div></div></div>' +
      '</div>' +
      '<div class="dr-foot"><button class="btn btn-primary" type="button" data-close="task" data-toast="أُنجزت المهمة">' + ic('check') + 'إنجاز</button><button class="btn btn-ghost" type="button" data-open="run=focus">' + ic('timer') + 'بدء تركيز</button><span class="grow"></span><button class="btn btn-quiet" type="button" data-toast="أُجّلت إلى الغد">تأجيل إلى الغد</button></div></div>';
  };
})();
