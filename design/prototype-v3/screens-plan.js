/* «يومي» V3-00 — screens: التقويم، المهام، العادات، تفاصيل العادة، إنجازاتي، الأهداف. Overlays: جديد (موعد / مهمة)، تفاصيل المهمة.
   All lists and counts are derived from window.D; creating, completing and moving go through Y.mutate. */
(function () {
  'use strict';
  var ic = Y.ic, n = Y.n, ui = Y.ui;
  var T = D.TODAY;

  /* ---------------- التقويم ---------------- */
  function selDay(s) { var d = +(s.day || T); return d >= 1 && d <= 31 ? d : T; }
  function dayItems(d) {
    var ad = D.allDayOn(d).map(function (e) { return { t: '', x: e.x, k: 'ev allday', e: e, allday: true }; });
    var ev = D.eventsOn(d).map(function (e) { return { t: e.t, x: e.x, k: e.k + (e.warm ? ' warm' : ''), e: e }; });
    var tk = D.tasksOn(d).map(function (t) { return { t: t.at, x: t.title, k: 'task' + (t.done ? ' done' : ''), task: t }; });
    var hs = D.hist.filter(function (h) { return h.day === d; }).map(function (h) { return { t: h.t, x: h.x, k: 'task done' }; });
    return ad.concat(ev.concat(tk, hs).sort(function (a, b) { return (a.t || '99') < (b.t || '99') ? -1 : 1; }));
  }
  function dayPanel(s) {
    var d = selDay(s), isT = d === T;
    var ev = D.eventsOn(d), appts = ev.filter(function (e) { return e.k === 'ev'; }), ses = ev.filter(function (e) { return e.k === 'ses'; });
    var tasks = D.tasksOn(d), hs = D.habitStats();
    var sec = function (icon, label, body) { return '<div class="dp-sec"><div class="dp-h">' + ic(icon, 'ic-xs') + label + '</div>' + body + '</div>'; };
    var h = '<aside class="card day-panel" aria-labelledby="dp-h"><div class="card-head"><h2 class="card-title" id="dp-h">' + n(D.wdOf(d) + ' ' + d) + ' ديسمبر' + (isT ? ' <span class="count">اليوم</span>' : '') + '</h2>' +
      '<button class="icon-btn" type="button" data-act="new-on-day" data-id="' + d + '" aria-label="موعد جديد في ' + D.wdOf(d) + ' ' + d + '">' + ic('plus') + '</button></div>';
    if (D.isRest(d)) h += '<p class="note-line">' + ic('leaf', 'ic-xs') + 'يوم راحة: لا تُحسب العادات فيه ولا تنقطع السلاسل.</p>';
    var ads = D.allDayOn(d);
    if (ads.length) h += sec('cal', 'طوال اليوم', ads.map(function (e) { var x = [e.m, D.extrasOf(e)].filter(Boolean).join(' · '); return '<div class="dp-ev allday"><div><div class="dp-t">' + n(e.x) + '</div>' + (x ? '<div class="dp-m">' + n(x) + '</div>' : '') + '</div></div>'; }).join(''));
    if (appts.length) h += sec('cal', 'المواعيد', appts.map(function (e) { return '<div class="dp-ev' + (e.warm ? ' warm' : '') + '"><span class="dp-time num">' + e.t + '</span><div><div class="dp-t">' + n(e.x) + '</div>' + (function () { var x = [e.m, e.end ? 'حتى ' + e.end : '', D.extrasOf(e)].filter(Boolean).join(' · '); return x ? '<div class="dp-m">' + n(x) + '</div>' : ''; })() + '</div></div>'; }).join(''));
    var sesRows = ses.map(function (e) { return '<div class="later"><b class="num">' + e.t + '</b><span>' + n(e.x) + '</span>' + (e.done ? '<span class="pill ok">' + ic('check', 'ic-xs') + 'تمّت</span>' : '') + '</div>'; });
    if (isT && Y.sess) sesRows.push('<div class="later"><b class="num">' + D.now.time + '</b><span>' + (Y.sess.kind === 'focus' ? 'تركيز' : Y.sess.kind === 'breath' ? 'تنفّس' : 'تأمل') + '</span><span class="pill warm">جارية</span></div>');
    if (sesRows.length) h += sec('timer', 'الجلسات', sesRows.join(''));
    if (tasks.length) h += sec('square', 'المهام', '<ul class="tasks">' + tasks.map(function (t) { return ui.taskRow(t, { plain: true }); }).join('') + '</ul>');
    if (isT) h += sec('repeat', 'العادات', '<div class="h-prog"><span class="bar"><i style="--p:' + hs.pct + '%"></i></span><span class="h-count num">' + hs.done + ' من ' + hs.total + '</span></div>');
    if (!ads.length && !appts.length && !sesRows.length && !tasks.length && !D.isRest(d)) h += '<div class="empty sm"><p>لا شيء مجدول في هذا اليوم.</p></div>';
    return h + (isT ? '<div class="card-foot" style="margin-top:14px"><a class="link" href="?screen=day" data-go="day">فتح اليوم' + ic('fwd', 'ic-sm') + '</a></div>' : '') + '</aside>';
  }
  function month(s) {
    var sd = selDay(s);
    var h = '<div class="month" role="grid" aria-label="ديسمبر 2026"><div role="row" style="display:contents">' + D.WD.map(function (d) { return '<div class="mh" role="columnheader">' + d + '</div>'; }).join('') + '</div>';
    var days = [[29, 1], [30, 1]];
    for (var i = 1; i <= 31; i++) days.push([i, 0]);
    days.push([1, 2], [2, 2]);
    var dots = { 1: 'ddds', 2: 'dddd', 3: 'ddsm', 5: 'dddd', 6: 'ddds', 7: 'dddd', 8: 'dddm', 9: 'ddds', 10: 'dddd', 12: 'ddds', 13: 'dddd', 14: 'ddsm' };
    days.forEach(function (d, idx) {
      var col = idx % 7, out = d[1] !== 0, day = d[0];
      if (out) { h += '<div class="mc out" role="gridcell" aria-hidden="true"><span class="mc-d"><span class="n num">' + day + '</span></span></div>'; return; }
      var rest = col === 5, today = day === T, sel = day === sd;
      var ev = dayItems(day);
      var cls = 'mc' + (rest ? ' rest' : '') + (today ? ' today' : '') + (sel ? ' sel' : '');
      var lab = day + ' ديسمبر' + (today ? '، اليوم' : '') + (rest ? '، راحة' : '') + (ev.length ? '، ' + ev.length + ' عناصر' : '');
      h += '<button class="' + cls + '" type="button" role="gridcell" data-set="day=' + day + '" aria-label="' + lab + '"' + (today ? ' aria-current="date"' : '') + ' aria-selected="' + sel + '">' +
        '<span class="mc-d"><span class="n num">' + day + '</span>' + (rest ? '<span class="rest-tag">راحة</span>' : '') + '</span>' +
        ev.slice(0, 2).map(function (e) { return '<span class="ce ' + e.k + '">' + (e.t ? '<span class="t num">' + e.t + '</span>' : '') + '<span>' + n(e.x) + '</span></span>'; }).join('') +
        (ev.length > 2 ? '<span class="ce more">+' + n(ev.length - 2) + ' أخرى</span>' : '') +
        (dots[day] ? '<span class="mc-dots" aria-hidden="true">' + dots[day].split('').map(function (c) { return '<i class="' + (c === 'd' ? '' : c) + '"></i>'; }).join('') + '</span>' : '') +
        '</button>';
    });
    return h + '</div>';
  }
  function weekGrid(s) {
    var hours = '<div class="hours">';
    for (var i = 7; i <= 22; i++) hours += '<div class="hl num">' + (i < 10 ? '0' : '') + i + ':00</div>';
    hours += '</div>';
    var adw = []; for (var a = 13; a <= 19; a++) D.allDayOn(a).forEach(function (e) { adw.push(D.wdOf(a) + ' ' + a + ': ' + e.x); });
    var h = (adw.length ? '<p class="wk-allday">' + ic('cal', 'ic-xs') + '<b>طوال اليوم</b> ' + n(adw.join(' · ')) + '</p>' : '') + '<div class="wkg-scroll"><div class="wkg" role="grid" aria-label="أسبوع 13 – 19 ديسمبر"><div class="wh" aria-hidden="true"></div>' +
      D.WD.map(function (d, i) { return '<div class="wh' + (13 + i === T ? ' today' : '') + (i === 5 ? ' rest' : '') + '" role="columnheader">' + d + '<b class="num">' + (13 + i) + '</b></div>'; }).join('') + hours;
    for (var c = 0; c < 7; c++) {
      var d = 13 + c, blocks = [];
      D.eventsOn(d).forEach(function (e) { blocks.push([D.toMin(e.t) / 60 - 7, e.dur, e.warm ? 'warm' : e.k, e.x, e.t, 'data-set="day=' + d + '&view=month"']); });
      D.tasksOn(d).forEach(function (t) { if (t.at) blocks.push([D.toMin(t.at) / 60 - 7, Math.max(.5, (t.dur || 15) / 60), 'task' + (t.done ? ' done' : ''), t.title, t.at, 'data-open="task=' + t.id + '"']); });
      D.hist.forEach(function (x) { if (x.day === d && x.t) blocks.push([D.toMin(x.t) / 60 - 7, 1, 'task done', x.x, x.t, '']); });
      if (d === T && Y.sess && Y.sess.kind === 'focus') blocks.push([3.67, Math.max(.5, Y.sess.total / 3600), 'ses', 'تركيز الآن', D.now.time, '']);
      h += '<div class="col' + (c === 5 ? ' rest' : '') + (d === T ? ' today' : '') + '">' +
        blocks.map(function (e) {
          var tag = 'div';
          return '<' + tag + ' class="wb ' + e[2] + (e[1] <= .5 ? ' short' : '') + '" style="--s:' + e[0] + ';--d:' + e[1] + '"><b>' + n(e[3]) + '</b><span class="num">' + e[4] + '</span></' + tag.split(' ')[0] + '>';
        }).join('') +
        (d === T ? '<div class="wkg-now" style="--s:3.667" aria-hidden="true"></div>' : '') + '</div>';
    }
    return h + '</div></div>';
  }
  function agenda() {
    var h = '<div class="agenda">';
    for (var d = T; d < T + 7; d++) {
      var items = dayItems(d);
      h += '<section class="ag-day' + (d === T ? ' today' : '') + '" aria-labelledby="ag-' + d + '"><h3 class="ag-h" id="ag-' + d + '">' + n(D.dayName(d) === D.dateLabel(d) ? D.dateLabel(d) : D.dayName(d) + ' · ' + D.dateLabel(d)) + (D.isRest(d) ? '<span class="rest-tag">راحة</span>' : '') + '</h3>';
      if (!items.length) h += '<p class="ag-empty">' + (D.isRest(d) ? 'يوم راحة، بلا مواعيد.' : 'لا شيء مجدول.') + '</p>';
      else h += '<ul class="ag-list">' + items.map(function (e) {
        var sub = e.e ? [e.e.m, D.extrasOf(e.e)].filter(Boolean).join(' · ') : '';
        var inner = '<span class="ag-t' + (e.allday ? ' ad' : ' num') + '">' + (e.allday ? 'طوال اليوم' : e.t || 'مهمة') + '</span><span class="ag-x">' + n(e.x) + (sub ? '<small>' + n(sub) + '</small>' : '') + '</span>';
        return '<li class="ag-it ' + e.k + '">' + (e.task ? '<button type="button" class="ag-b" data-open="task=' + e.task.id + '">' + inner + '</button>' : '<div class="ag-b">' + inner + '</div>') + '</li>';
      }).join('') + '</ul>';
      h += '</section>';
    }
    return h + '</div>';
  }
  Y.acts['new-on-day'] = function (t) {
    var d = +t.getAttribute('data-id');
    Y.drafts['new:event'] = Y.drafts['new:event'] || {}; Y.drafts['new:event'].day = String(d < T ? T : d);
    Y.open('new=event', t);
  };
  Y.screens.calendar = { render: function (s) {
    var view = s.view === 'week' || s.view === 'month' || s.view === 'agenda' ? s.view : (Y.phone() ? 'agenda' : 'month');
    var nEv = D.events.filter(function (e) { return e.k === 'ev'; }).length;
    var head = view === 'week' ? n('13 – 19 ديسمبر') : view === 'agenda' ? n('15 – 21 ديسمبر') : n('ديسمبر 2026');
    return '<section class="screen" aria-labelledby="ph">' + ui.msw('today') +
      ui.head({ title: 'التقويم', sub: n('ديسمبر 2026') + '<span class="sep">|</span>الأسبوع يبدأ الأحد · الجمعة راحة',
        actions: '<button class="btn btn-primary" type="button" data-open="new=event">' + ic('plus') + 'جديد</button>' }) +
      '<div class="cal-tools"><div class="cal-month"><h2>' + head + '</h2></div>' +
        (selDay(s) !== T ? '<button class="btn btn-ghost btn-sm" type="button" data-set="day=">العودة إلى اليوم</button>' : '') + '<span class="spacer"></span>' +
        '<div class="seg" role="group" aria-label="العرض">' + [['week', 'أسبوع'], ['month', 'شهر'], ['agenda', 'أجندة']].map(function (x) { return '<button type="button" data-set="view=' + x[0] + '" aria-pressed="' + (view === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div></div>' +
      (view === 'agenda' ? '' : '<div class="cal-legend" aria-label="مفتاح الأشكال"><span><i class="lg-ev"></i>موعد</span><span><i class="lg-task"></i>مهمة</span><span><i class="lg-ses"></i>جلسة</span><span><i class="lg-done"></i>عادة منجزة</span><span><i class="lg-sched"></i>عادة مجدولة</span><span><i class="lg-miss"></i>فاتت</span><span><i class="lg-rest"></i>راحة</span></div>') +
      '<div class="grid-2 aside-360" style="margin-top:12px"><div>' + (view === 'week' ? weekGrid(s) : view === 'agenda' ? agenda() : month(s)) +
        '<div class="cal-sum">' + ic('chart', 'ic-sm') + '<span>هذا الشهر: <b>' + n(nEv + ' موعداً') + '</b></span><span>تركيز <b>' + n('22 س') + '</b></span><span>العادات <b class="num ltr">71%</b></span><span>أيام الراحة <b class="num">4</b></span></div></div>' +
        dayPanel(s) + '</div></section>';
  } };

  /* ---------------- المهام ---------------- */
  Y.folds.tasks = true;
  function goalOf(t) { return t.goal || 'none'; }
  Y.screens.tasks = {
    ownLoading: true,
    render: function (s) {
      var tab = s.tab || 'today', empty = s.state === 'empty', loading = s.state === 'loading', gf = s.goal || '';
      var lists = {
        today: { late: D.late(), due: D.dueToday(), done: D.doneToday() },
        upcoming: D.upcoming(), nodate: D.nodate(), done: D.doneToday()
      };
      var base = tab === 'today' ? lists.today.late.concat(lists.today.due) : tab === 'done' ? lists.done : lists[tab];
      if (empty) base = [];
      var keep = function (t) { return !gf || goalOf(t) === gf; };
      var ts = D.taskStats();
      var cnt = empty ? { today: 0, upcoming: 0, nodate: 0 } : { today: ts.open, upcoming: lists.upcoming.length, nodate: lists.nodate.length };
      var scopes = [['today', 'اليوم', cnt.today], ['upcoming', 'القادمة', cnt.upcoming], ['nodate', 'بلا موعد', cnt.nodate], ['done', 'المنجزة', null]];
      var main;
      var EMPTY = { today: ['لا مهام لليوم', 'يوم خفيف. يمكن إضافة مهمة من الحقل أعلاه.'], upcoming: ['لا مهام قادمة', 'ما يُجدول لاحقاً يظهر هنا مرتباً بالأيام.'], nodate: ['لا مهام بلا موعد', 'الأفكار التي لا موعد لها تُحفظ هنا حتى يُختار لها يوم.'], done: ['لم تُنجز مهام اليوم بعد', 'ما يُنجز يظهر هنا، ويمكن إعادته إلى المفتوحة.'] };
      if (loading) {
        var r = ''; for (var i = 0; i < 6; i++) r += '<div class="skel-row"><span class="skel skel-c"></span><div style="flex:1"><div class="skel skel-line" style="width:' + (45 + (i * 17) % 40) + '%"></div><div class="skel skel-line" style="width:25%;height:9px"></div></div></div>';
        main = '<section class="card" aria-busy="true"><span class="sr">جارٍ تحميل المهام</span><div class="skel skel-line" style="width:22%;height:14px"></div>' + r + '</section>';
      } else if (tab === 'today' && !base.filter(keep).length && lists.today.done.filter(keep).length) {
        /* every open task of today is done: say so and keep the completed fold, so a task can still be reopened */
        main = '<section class="card"><div class="empty sm"><span class="e-ico">' + ic('ccheck', 'ic-xl') + '</span><h3>أُنجزت كل مهام اليوم</h3><p>' + (gf ? 'كل مهام هذا الهدف لليوم منجزة.' : 'يمكن مراجعة ما أُنجز أو إعادة فتح مهمة من القائمة أدناه.') + '</p></div>' + ui.doneFold('tasks', lists.today.done.filter(keep)) + '</section>';
      } else if (!base.length) {
        main = '<section class="card"><div class="empty"><span class="e-ico">' + ic('inbox', 'ic-xl') + '</span><h3>' + EMPTY[tab][0] + '</h3><p>' + EMPTY[tab][1] + '</p></div></section>';
      } else if (!base.filter(keep).length) {
        main = '<section class="card"><div class="empty"><span class="e-ico">' + ic('target', 'ic-xl') + '</span><h3>لا مهام لهذا الهدف هنا</h3><p>لا مهام مرتبطة بـ«' + (gf === 'none' ? 'بلا هدف' : D.goal(gf).short) + '» في هذا النطاق.</p><div class="row"><button class="btn btn-ghost" type="button" data-set="goal=">عرض كل الأهداف</button></div></div></section>';
      } else {
        var sec = function (title, list, o, extra) { list = list.filter(keep); return list.length ? '<div class="section-label"><span>' + title + ' (' + n(list.length) + ')</span>' + (extra || '') + '</div><ul class="tasks">' + list.map(function (t) { return ui.taskRow(t, o); }).join('') + '</ul>' : ''; };
        var body = '';
        if (tab === 'today') {
          var lt = lists.today.late.filter(keep);
          body = sec('متأخرة', lists.today.late, {}, lt.length ? '<button class="btn btn-quiet btn-sm" type="button" data-act="late-all-today" data-ids="' + lt.map(function (x) { return x.id; }).join(',') + '">' + (lt.length === 1 ? 'نقل إلى اليوم' : 'نقل الكل إلى اليوم') + '</button>' : '') +
            sec('اليوم', lists.today.due) + ui.doneFold('tasks', lists.today.done.filter(keep));
        } else if (tab === 'upcoming') {
          body = sec('غداً', lists.upcoming.filter(function (t) { return t.day === T + 1; }), { date: true }) + sec('لاحقاً', lists.upcoming.filter(function (t) { return t.day > T + 1; }), { date: true });
        } else if (tab === 'nodate') {
          body = sec('بلا موعد', lists.nodate, { today: true });
        } else {
          body = sec('أُنجزت اليوم', lists.done) + (gf ? '' : '<div class="section-label"><span>أُنجزت أمس (' + n(D.doneYesterday.length) + ')</span></div><ul class="tasks">' + D.doneYesterday.map(function (t) {
            return '<li class="task done"><span class="check is-static" aria-hidden="true"><span class="box">' + ic('check') + '</span></span><span class="t-body"><span class="t-title">' + n(t.title) + '</span><span class="t-meta"><span>أُنجزت أمس ' + n(t.done) + '</span></span></span></li>'; }).join('') + '</ul>');
        }
        main = '<section class="card">' + body + '</section>';
      }
      /* goal filter: options and counts from the tasks in this scope */
      var gopts = [['', 'كل الأهداف', base.length]];
      D.goals.forEach(function (g) { var c = base.filter(function (t) { return t.goal === g.id; }).length; if (c || gf === g.id) gopts.push([g.id, g.short, c]); });
      gopts.push(['none', 'بلا هدف', base.filter(function (t) { return !t.goal; }).length]);
      return '<section class="screen" aria-labelledby="ph">' + ui.msw('progress') +
        ui.head({ title: 'المهام', sub: empty ? 'لا شيء مفتوح اليوم' : n(ts.open + ' مفتوحة اليوم') + (ts.late ? '<span class="sep">|</span>' + n(ts.late + ' متأخرة') : '') + '<span class="sep">|</span>' + n(ts.done + ' منجزة'),
          actions: '<button class="btn btn-primary" type="button" data-open="new=task">' + ic('plus') + 'مهمة جديدة</button>' }) +
        '<div class="filters section"><div class="seg seg-lg" role="tablist" aria-label="نطاق المهام">' + scopes.map(function (x) {
          return '<button type="button" role="tab" data-set="tab=' + (x[0] === 'today' ? '' : x[0]) + '" aria-selected="' + (tab === x[0]) + '">' + x[1] + (x[2] != null ? ' <span class="cnt num">' + x[2] + '</span>' : '') + '</button>';
        }).join('') + '</div></div>' +
        ui.quickAdd('qa-tasks', tab === 'nodate' ? 'nodate' : tab === 'upcoming' ? 'tomorrow' : 'today', tab === 'nodate' ? 'إضافة مهمة بلا موعد…' : tab === 'upcoming' ? 'إضافة مهمة إلى الغد…' : 'إضافة مهمة إلى اليوم…', ' qa-wide') +
        '<div class="grid-2 aside">' + main +
          '<div class="stack"><section class="card" aria-labelledby="ts-h"><div class="card-head"><h2 class="card-title sm" id="ts-h">الملخص</h2></div>' +
            '<div class="kv" style="--n:2"><div><b class="num">' + (empty ? 0 : ts.open) + '</b><span>مفتوحة اليوم</span></div><div><b class="num">' + (empty ? 0 : ts.late) + '</b><span>متأخرة</span></div><div><b class="num">' + (empty ? 0 : ts.done) + '</b><span>منجزة اليوم</span></div><div><b class="num">' + (empty ? '0' : ts.weekDone) + ' <small>من ' + (empty ? 0 : ts.weekTotal) + '</small></b><span>هذا الأسبوع</span></div></div>' +
            '<p class="note-line" style="margin-top:12px">' + ic('clock', 'ic-xs') + 'المجموع المقدّر لليوم ' + n(empty ? '0 د' : D.dur(ts.mins)) + '، والمتاح قبل الاجتماع ' + n(D.dur(D.toMin(ui.planToday().main.t) - D.now.min)) + '.</p></section>' +
          '<section class="card" aria-labelledby="tg-h"><div class="card-head"><h2 class="card-title sm" id="tg-h">حسب الهدف</h2></div><div class="opts goal-filter" role="radiogroup" aria-label="تصفية حسب الهدف">' +
            gopts.map(function (g) { return '<button class="opt" type="button" role="radio" data-set="goal=' + g[0] + '" aria-checked="' + (gf === g[0]) + '"><span>' + n(g[1]) + '</span><span class="num muted">' + g[2] + '</span></button>'; }).join('') + '</div></section></div>' +
        '</div></section>';
    }
  };

  /* ---------------- العادات ---------------- */
  Y.screens.habits = { render: function () {
    var hs = D.habitStats();
    var groups = D.habitGroups.map(function (g) {
      return '<div class="h-group"><div class="h-group-head">' + (g.now ? '<span class="tag-now">الآن</span>' : '') + g.name + '<span class="muted">' + n(g.habits.filter(D.habitDone).length + ' من ' + g.habits.length) + '</span></div><ul class="habit-grid" style="grid-template-columns:minmax(0,1fr)">' +
        g.habits.map(function (h) {
          var wk = D.habitWeek[h.id].slice(); wk[2] = D.habitToday(h);
          return '<li class="habit"><span class="h-ico">' + ic(h.icon) + '</span><a class="h-body" href="?screen=habit&habit=' + h.id + '" data-go="habit&habit=' + h.id + '"><div class="h-title">' + n(h.title) + '</div>' +
            '<div class="h-sub">' + (h.streak ? 'سلسلة ' + n(h.streak + ' يوماً') : 'بداية جديدة اليوم') + ' · القوة ' + n(h.strength) + (h.kind === 'count' ? ' · ' + n(Y.ui.habitCount(h)) : '') + '</div></a>' +
            '<div class="hm" aria-hidden="true" style="display:flex;gap:4px">' + wk.slice(0, 3).map(function (v) { var c = v === 1 ? 'done' : v === 0 ? 'miss' : 'part'; return '<span class="dotc ' + c + '" style="width:16px;height:16px' + (c === 'part' ? ';--p:' + Math.round(v * 100) + '%' : '') + '"></span>'; }).join('') + '</div>' +
            (h.kind === 'count' ? '<button class="step-btn" type="button" data-step="' + h.id + '" aria-label="إضافة ' + h.step + ' ' + h.unit + ' إلى ' + Y.esc(h.title) + '">' + Y.ui.stepLabel(h) + '</button>' :
              '<button class="check" type="button" role="checkbox" data-habit="' + h.id + '" aria-checked="' + !!h.done + '" aria-label="إنجاز: ' + h.title + '"><span class="box">' + ic('check') + '</span></button>') + '</li>';
        }).join('') + '</ul></div>';
    }).join('');
    var rows = D.allHabits();
    var hm = '<div class="hm" role="table" aria-label="العادات هذا الأسبوع"><div class="hm-row head" role="row"><span></span>' + D.WD.map(function (d) { return '<span role="columnheader" aria-label="' + d + '">' + d.replace('ال', '').charAt(0) + '</span>'; }).join('') + '</div>' +
      rows.map(function (h) {
        var wk = D.habitWeek[h.id].slice(); wk[2] = D.habitToday(h);
        return '<div class="hm-row" role="row"><span class="hm-n" role="rowheader">' + n(h.title) + '</span>' + wk.map(function (v, i) {
          var c = v === 1 ? 'done' : v === 'r' ? 'rest' : v === 'f' ? 'future' : v === 0 ? 'miss' : 'part';
          return '<span role="cell"><span class="dotc ' + c + (i === 2 ? ' today' : '') + '"' + (c === 'part' ? ' style="--p:' + Math.round(v * 100) + '%"' : '') + '></span></span>';
        }).join('') + '</div>';
      }).join('') + '</div>';
    return '<section class="screen" aria-labelledby="ph">' + ui.msw('progress') +
      ui.head({ title: 'العادات', sub: n(hs.done + ' من ' + hs.total + ' اليوم') + '<span class="sep">|</span>' + 'آخر ' + n(7) + ' أيام <span class="num ltr">74%</span>',
        actions: '<a class="btn btn-ghost" href="?screen=achievements" data-go="achievements">' + ic('award') + 'إنجازاتي</a>' }) +
      '<div class="grid-2" style="grid-template-columns:minmax(0,1.45fr) minmax(340px,1fr)"><section class="card habits-card" aria-label="عادات اليوم">' + groups + '</section>' +
        '<div class="stack"><section class="card" aria-labelledby="ho-h"><div class="card-head"><h2 class="card-title sm" id="ho-h">نظرة على العادات</h2><span class="count">' + n('13 – 19 ديسمبر') + '</span></div>' +
          '<div class="kv" style="--n:2;margin-bottom:14px"><div><b class="num">' + hs.done + ' <small>من ' + hs.total + '</small></b><span>اليوم</span></div><div><b class="num ltr">74%</b><span>آخر 7 أيام</span></div><div><b class="num">34</b><span>أطول سلسلة حالية</span></div><div><b class="num">' + (Y.graceN() ? (Y.graceN() - 1) + ' <small>من ' + Y.graceN() + '</small>' : '0 <small>مطفأة</small>') + '</b><span>أيام السماح المتاحة هذا الشهر</span></div></div>' + hm +
          '<div class="cal-legend" style="margin-top:12px"><span><i class="lg-done"></i>أُنجزت</span><span><i class="lg-sched"></i>جزئياً</span><span><i class="lg-miss"></i>فاتت</span><span><i class="lg-rest"></i>راحة</span></div></section>' +
          '<section class="card tint" aria-labelledby="hn-h"><div class="card-head"><h2 class="card-title sm" id="hn-h">' + ic('trend', 'ic-sm') + ' ملاحظة الأسبوع</h2></div><p class="note-line" style="font-size:var(--fs-sm);color:var(--ink-2)">العادات المسائية أضعف هذا الأسبوع: «بلا شاشات بعد 10» فاتت يومين متتاليين. قد يساعد تذكير قبلها بنصف ساعة.</p></section></div>' +
      '</div></section>';
  } };

  /* ---------------- تفاصيل العادة (كل عادة بسجلها) ---------------- */
  Y.screens.habit = { render: function (s) {
    var h = D.habit(s.habit || 'h4') || D.habit('h4');
    var count = h.kind === 'count', g = h.goal && D.goal(h.goal);
    var pct = Math.round(D.habitToday(h) * 100);
    var yr = '';
    for (var w = 0; w < 53; w++) for (var d = 0; d < 7; d++) {
      var idx = w * 7 + d, past = idx < 349 - 2, cls = '';
      if (d === 5) cls = 'r';
      else if (past) { var v = (idx * 37 + w * 11 + h.strength) % 10; cls = idx < 40 ? (v > 6 ? 'l1' : '') : v > 8 ? '' : v > 6 ? 'l2' : v > 3 ? 'l3' : 'l4'; }
      yr += '<i class="' + cls + '"></i>';
    }
    var bars = [['أحد', 86], ['اثنين', 78], ['ثلاثاء', 74], ['أربعاء', 81], ['خميس', 62], ['جمعة', 0], ['سبت', 55]];
    var wk = D.habitWeek[h.id] || [];
    var fmtV = function (x) { return count ? Y.ui.habitCount({ v: Math.round(x * h.of), of: h.of, fmt: h.fmt }) + ' ' + h.unit : (x === 1 ? 'أُنجزت' : 'فاتت'); };
    var logs = [['اليوم', count ? Y.ui.habitCount(h) + ' ' + h.unit + (D.habitDone(h) ? ' · اكتملت' : ' · جارية') : (h.done ? 'أُنجزت' : 'لم تُسجَّل بعد')], ['الاثنين 14', fmtV(wk[1])], ['الأحد 13', fmtV(wk[0])], ['الجمعة 11', 'راحة']];
    var notes = h.notes || (h.id === 'h4' ? (h.notes = [{ t: 'القراءة بعد الفطور أسهل من المساء. نُقلت إلى الضحى.', at: '2 نوفمبر' }]) : (h.notes = []));
    var ring = '<div class="ring-wrap big"><svg class="ring" viewBox="0 0 52 52" aria-hidden="true"><circle class="trk" cx="26" cy="26" r="22"/><circle class="val" cx="26" cy="26" r="22" pathLength="100" stroke-dasharray="' + pct + ' 100"/></svg>' +
      '<div class="ring-c">' + (count ? '<b class="num">' + (h.fmt ? h.v.toLocaleString('en-US') : h.v) + '</b><span>من ' + n(h.fmt ? h.of.toLocaleString('en-US') : h.of) + ' ' + h.unit + '</span>' : '<b>' + (h.done ? 'أُنجزت' : 'اليوم') + '</b>') + '</div></div>';
    var todayBtns = count ? '<button class="step-btn" type="button" data-step="' + h.id + '" data-by="1" data-v="1" aria-label="إضافة 1 ' + h.unit + '"><span class="num ltr">+1</span> ' + h.unit + '</button>' +
        (h.step !== 1 ? '<button class="step-btn" type="button" data-step="' + h.id + '" data-v="' + h.step + '" aria-label="إضافة ' + h.step + ' ' + h.unit + '">' + Y.ui.stepLabel(h) + '</button>' : '') +
        '<button class="btn btn-ghost btn-sm" type="button" data-act="habit-complete" data-id="' + h.id + '"' + (D.habitDone(h) ? ' disabled' : '') + '>' + ic('check', 'ic-sm') + (D.habitDone(h) ? 'اكتملت' : 'تسجيلها مكتملة') + '</button>' :
      '<button class="btn ' + (h.done ? 'btn-ghost' : 'btn-primary') + ' btn-sm" type="button" data-habit="' + h.id + '" aria-pressed="' + !!h.done + '">' + ic('check', 'ic-sm') + (h.done ? 'إلغاء تسجيل اليوم' : 'تسجيلها لليوم') + '</button>';
    return '<section class="screen" aria-labelledby="ph">' + ui.msw('progress') +
      ui.head({ back: 'habits', eyebrow: 'عادة · ' + h.group, title: n(h.title), sub: 'كل يوم عدا الجمعة' + (g ? '<span class="sep">|</span>هدف: <a class="link-inline" href="?screen=goals&goal=' + g.id + '" data-go="goals&goal=' + g.id + '">' + n(g.short) + '</a>' : '') + '<span class="sep">|</span>منذ ' + n('3 سبتمبر 2026') }) +
      '<div class="grid-2" style="grid-template-columns:minmax(0,1fr) minmax(0,1.6fr)"><div class="stack">' +
        '<section class="card" aria-labelledby="hd-h"><div class="card-head"><h2 class="card-title" id="hd-h">اليوم</h2>' + (h.group === 'الضحى' ? '<span class="tag-now">الآن</span>' : '') + '</div>' +
          '<div class="focus-start" style="grid-template-columns:auto minmax(0,1fr)">' + ring +
          '<div class="fs-r"><div class="row">' + todayBtns + '</div>' +
          (h.id === 'h4' ? '<p class="note-line">' + ic('book', 'ic-xs') + 'الكتاب الحالي: «قوة العادات» · صفحة ' + n(214) + ' من ' + n(371) + '</p>' : '') + '</div></div></section>' +
        '<section class="card" aria-labelledby="hs-h"><div class="card-head"><h2 class="card-title" id="hs-h">القوة</h2><b class="num" style="font-size:24px">' + h.strength + '</b></div><div class="bar lg"><i style="--p:' + h.strength + '%"></i></div>' +
          '<p class="note-line" style="margin-top:10px">' + ic('info', 'ic-xs') + 'تزيد مع كل يوم منجز وتقلّ ببطء مع الفوائت، فلا يمحوها يوم واحد. وأيام الراحة لا تُحسب.</p>' +
          '<div class="kv" style="--n:3;margin-top:12px"><div><b class="num">' + h.streak + '</b><span>السلسلة الحالية</span></div><div><b class="num">' + Math.max(h.streak, Math.round(h.strength / 3)) + '</b><span>الأطول</span></div><div><b class="num">' + Math.round(h.strength / 100 * 13) + ' <small>من 13</small></b><span>هذا الشهر</span></div></div></section>' +
        '<section class="card" aria-labelledby="hpl-h"><div class="card-head"><h2 class="card-title" id="hpl-h">الخطة</h2></div>' +
          '<div class="set-row"><div class="sr-t"><b>الهدف اليومي</b><span>' + (count ? n((h.fmt ? h.of.toLocaleString('en-US') : h.of) + ' ' + h.unit) + '، بخطوة ' + n(h.step) : 'مرة في اليوم') + '</span></div></div><div class="set-row"><div class="sr-t"><b>الأيام</b><span>الأحد إلى السبت، عدا الجمعة</span></div></div>' +
          '<div class="set-row"><div class="sr-t"><b>الوقت</b><span>' + h.group + (h.time ? '، ' + n(h.time) : '') + '</span></div></div><div class="set-row"><div class="sr-t"><b>التذكير</b><span>' + (h.remind ? n(h.remind) + '، مرة واحدة' : 'بلا تذكير') + '</span></div><button class="switch" type="button" role="switch" aria-checked="' + !!h.remind + '" aria-label="التذكير"></button></div></section>' +
      '</div><div class="stack">' +
        '<section class="card" aria-labelledby="hy-h"><div class="card-head"><h2 class="card-title" id="hy-h">خريطة السنة <span class="count">' + n(2026) + '</span></h2></div>' +
          '<div class="yr-wrap"><div class="yr" role="img" aria-label="خريطة أيام «' + h.title + '» في 2026">' + yr + '</div></div>' +
          '<div class="yr-legend"><span>أقل</span><i style="background:var(--surface-2)"></i><i style="background:var(--s1)"></i><i style="background:var(--s2)"></i><i style="background:var(--s3)"></i><i style="background:var(--s4)"></i><span>أكثر</span><span style="margin-inline-start:12px"><i style="background:repeating-linear-gradient(135deg,var(--surface-3) 0 2px,transparent 2px 4px)"></i> راحة</span></div></section>' +
        '<div class="grid-2 even" style="margin-top:0"><section class="card" aria-labelledby="hpt-h"><div class="card-head"><h2 class="card-title sm" id="hpt-h">الأنماط</h2><span class="count">نسبة الإنجاز حسب اليوم</span></div>' +
          '<div class="bars7" role="img" aria-label="أعلى إنجاز يوم الأحد، وأضعفه يوم السبت">' + bars.map(function (b, i) { return '<div class="b' + (b[1] >= 80 ? ' hi' : '') + (i === 2 ? ' today' : '') + (b[1] === 0 ? ' zero' : '') + '"><em class="num">' + (b[1] ? b[1] + '%' : '—') + '</em><i style="--p:' + Math.max(b[1], 3) + '%"></i><span>' + b[0] + '</span></div>'; }).join('') + '</div>' +
          '<p class="note-line" style="margin-top:10px">' + ic('trend', 'ic-xs') + 'السبت أضعف الأيام. والجمعة يوم راحة.</p></section>' +
        '<section class="card" aria-labelledby="hl-h"><div class="card-head"><h2 class="card-title sm" id="hl-h">السجل</h2></div>' +
          logs.map(function (l) { return '<div class="log-row"><span class="lr-d">' + n(l[0]) + '</span><span class="lr-v">' + n(l[1]) + '</span></div>'; }).join('') + '</section></div>' +
        '<section class="card" aria-labelledby="hnt-h"><div class="card-head"><h2 class="card-title sm" id="hnt-h">الملاحظات <span class="count">' + n(notes.length) + '</span></h2></div><div class="thread-n">' +
          notes.map(noteHtml).join('') + noteCompose('h-' + h.id, h.id, 'ملاحظة عن هذه العادة…') + '</div></section>' +
      '</div></div></section>';
  } };
  function noteHtml(x) { return '<div class="note' + (x.pending ? ' pending' : '') + '"><p>' + Y.esc(x.t) + '</p><div class="n-m">' + (x.pending ? ic('wifioff', 'ic-xs') + '<span>بانتظار الإرسال</span>' : '<span>' + n(x.at) + '</span>') + '</div></div>'; }
  function noteCompose(fid, target, ph) {
    return '<form class="n-compose" data-form="note-add" data-id="' + target + '" novalidate><label class="sr" for="nc-' + fid + '">ملاحظة جديدة</label><textarea id="nc-' + fid + '" rows="1" data-draft="note.' + fid + '" placeholder="' + ph + '">' + Y.esc(Y.draft('note', fid, '')) + '</textarea>' +
      '<button class="icon-btn send" type="submit" aria-label="حفظ الملاحظة">' + ic('send', 'ic-sm flip') + '</button></form>';
  }
  Y.acts['note-add'] = function (f) {
    var ta = f.querySelector('textarea'), v = ta.value.trim(), id = f.getAttribute('data-id');
    if (!v) { Y.fieldErr(ta, 'اكتب الملاحظة أولاً'); return; }
    var rec = D.findTask(id) || D.habit(id); if (!rec) return;
    var key = ta.getAttribute('data-draft').split('.')[1];
    Y.mutate('حُفظت الملاحظة', function () { (rec.notes = rec.notes || []).push({ t: v, at: 'اليوم ' + D.now.time, pending: Y.s.state === 'offline' }); delete (Y.drafts.note || {})[key]; },
      { after: function () { var again = document.getElementById(ta.id); if (again) again.focus(); } });
  };

  /* ---------------- إنجازاتي ---------------- */
  Y.screens.achievements = { render: function () {
    var got = [['award', 'أول سلسلة 30 يوماً', 'كتابة الامتنان · 18 نوفمبر'], ['timer', '50 ساعة تركيز', 'منذ بداية الخطة · 9 ديسمبر'], ['book', '19 كتاباً هذا العام', 'آخرها «قوة العادات»'], ['users', '10 أسابيع من اللقاء العائلي', 'دون انقطاع']];
    var lock = [['award', 'سلسلة 60 يوماً', 'الأقرب: كتابة الامتنان، بقي 26 يوماً'], ['timer', '100 ساعة تركيز', 'بقي 48 ساعة تقريباً'], ['target', 'إغلاق أول هدف في الدورة', 'الأقرب: لقاء عائلي أسبوعي، 85%']];
    var row = function (a, l) { return '<div class="ach' + (l ? ' locked' : '') + '"><span class="a-ico">' + ic(l ? 'lock' : a[0]) + '</span><div class="a-t"><b>' + n(a[1]) + '</b><span>' + n(a[2]) + '</span></div>' + (l ? '' : ic('check', 'ic-sm')) + '</div>'; };
    return '<section class="screen" aria-labelledby="ph">' + ui.msw('progress') +
      ui.head({ back: 'habits', title: 'إنجازاتي', sub: n('4 محققة') + '<span class="sep">|</span>' + n('3 قريبة') + '<span class="sep">|</span>بلا نقاط ولا ترتيب بين الناس' }) +
      '<div class="grid-2 even"><div class="stack">' +
        '<section class="card" aria-labelledby="ag-h"><div class="card-head"><h2 class="card-title" id="ag-h">ما تحقق</h2></div>' + got.map(function (a) { return row(a); }).join('') + '</section>' +
        '<section class="card" aria-labelledby="agr-h"><div class="card-head"><h2 class="card-title" id="agr-h">أيام السماح</h2><span class="count">' + Y.graceLabel() + '</span></div>' +
          (Y.graceN() ? '<div class="grace">' + (Y.graceN() === 2 ? '<div class="g-day"><b>متاح</b><span>يُستعمل تلقائياً إن فات يوم، فلا تنقطع السلسلة</span></div>' : '') + '<div class="g-day used"><b>استُعمل الاثنين ' + n(14) + '</b><span>بلا شاشات بعد 10 مساءً</span></div></div>' +
          '<p class="note-line" style="margin-top:10px">' + ic('shield', 'ic-xs') + 'السماح يحفظ السلسلة ولا يُحسب إنجازاً. ويتجدد أول كل شهر.</p>'
          : '<p class="note-line">' + ic('shield', 'ic-xs') + 'أيام السماح مطفأة في الإعدادات، فأي يوم يفوت يقطع السلسلة.</p>') + '</section>' +
      '</div><div class="stack">' +
        '<section class="card" aria-labelledby="al-h"><div class="card-head"><h2 class="card-title" id="al-h">لم يحن بعد</h2></div>' + lock.map(function (a) { return row(a, true); }).join('') + '</section>' +
        '<section class="card" aria-labelledby="an-h"><div class="card-head"><h2 class="card-title" id="an-h">القادم</h2></div>' +
          '<a class="due-row" href="?screen=goals&goal=g4" data-go="goals&goal=g4"><span class="ms warm"></span><div class="dr-b"><b>' + n('20 كتاباً') + '</b><span>قراءة ' + n(24) + ' كتاباً · بقي كتاب واحد</span></div><span class="pill warm">' + n('5 أيام') + '</span></a>' +
          '<a class="due-row" href="?screen=habit&habit=h4" data-go="habit&habit=h4"><span class="ms"></span><div class="dr-b"><b>سلسلة ' + n(14) + ' يوماً</b><span>قراءة ' + n(20) + ' صفحة · الحالية ' + n(12) + '</span></div><span class="pill open">' + n('يومان') + '</span></a>' +
          '<a class="due-row" href="?screen=habit&habit=h6" data-go="habit&habit=h6"><span class="ms"></span><div class="dr-b"><b>' + n('30 يوماً') + ' من المشي</b><span>المشي ' + n('6,000') + ' خطوة</span></div><span class="pill open">يناير</span></a></section>' +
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
          t[4].map(function (m) { return '<span class="rmile' + (m[1] ? ' done' : '') + '" style="--x:' + pct(m[0]) + '" role="img" aria-label="' + (m[1] ? 'محطة مكتملة' : 'محطة قادمة') + '"></span>'; }).join('') + '</div></div>';
      }).join('') +
      '<div class="road-today" style="--t:.122"><span>اليوم</span></div></div></div></div>';
  }
  Y.screens.goals = {
    render: function (s) {
      var v = s.view === 'roadmap' ? 'roadmap' : s.view === 'due' ? 'due' : 'tree';
      var pc = D.pace(), behind = D.goals.filter(function (g) { return g.state === 'behind'; }).length;
      var body;
      if (v === 'roadmap') body = roadmap();
      else if (v === 'due') {
        var items = [];
        D.goals.forEach(function (g) { g.ms.forEach(function (m) { if (!m.done) items.push([m, g]); }); });
        body = '<section class="card">' + items.slice(0, 8).map(function (x) { return '<a class="due-row" href="?screen=goals&goal=' + x[1].id + '" data-go="goals&goal=' + x[1].id + '"><span class="ms' + (x[0].warm ? ' warm' : '') + '"></span><div class="dr-b"><b>' + n(x[0].t) + '</b><span>' + n(x[1].title) + '</span></div><span class="pill ' + (x[0].warm ? 'warm' : 'open') + '">' + n(x[0].due || '—') + '</span></a>'; }).join('') + '</section>';
      } else {
        body = '<div class="tree">' + D.goals.map(function (g) {
          var tasks = D.tasks.filter(function (t) { return t.goal === g.id && !t.done; }).length;
          return '<article class="gcard' + (s.goal === g.id ? ' is-target' : '') + '" id="goal-' + g.id + '" aria-labelledby="gh-' + g.id + '"><div class="row" style="justify-content:space-between;flex-wrap:nowrap;align-items:flex-start"><div style="min-width:0"><h3 id="gh-' + g.id + '" tabindex="-1">' + n(g.title) + '</h3><div class="gc-m">' + g.area + ' · ' + n(g.due) + (g.note ? ' · ' + n(g.note) : '') + '</div></div>' +
            '<span class="pill ' + (g.state === 'behind' ? 'warm' : 'ok') + '">' + (g.state === 'behind' ? 'متأخر عن الوتيرة' : 'على الوتيرة') + '</span></div>' +
            '<div class="h-prog" style="margin-top:12px"><span class="bar' + (g.state === 'behind' ? ' warm' : '') + '"><i style="--p:' + g.p + '%"></i></span><span class="h-count num ltr">' + g.p + '%</span></div>' +
            '<ul>' + g.ms.map(function (m) { return '<li><span class="ms' + (m.done ? ' done' : m.warm ? ' warm' : '') + '" aria-hidden="true"></span><span class="grow">' + n(m.t) + '</span><span class="muted num" style="font-size:var(--fs-cap)">' + (m.done ? 'تمّت' : n(m.due || '')) + '</span></li>'; }).join('') + '</ul>' +
            (tasks ? '<a class="link gc-tasks" href="?screen=tasks&goal=' + g.id + '" data-go="tasks&goal=' + g.id + '">' + n(tasks + (tasks === 1 ? ' مهمة مفتوحة' : ' مهام مفتوحة')) + ic('fwd', 'ic-sm') + '</a>' : '') + '</article>';
        }).join('') + '</div>';
      }
      return '<section class="screen" aria-labelledby="ph">' + ui.msw('progress') +
        ui.head({ title: 'الأهداف', sub: 'الدورة الثانية<span class="sep">|</span>اليوم ' + n(D.now.cycleDay) + ' من ' + n(D.now.cycleLen) + '<span class="sep">|</span>' + n(D.goals.length + ' أهداف'),
          actions: '<a class="btn btn-ghost m-ic" href="?screen=mission" data-go="mission" aria-label="رسالتي ورؤيتي">' + ic('compass') + '<span class="lbl">رسالتي ورؤيتي</span></a>' }) +
        '<section class="card section" aria-labelledby="gp-h"><div class="card-head"><h2 class="card-title" id="gp-h">الوتيرة</h2><div class="pace-counts"><span class="pill ok">' + n((D.goals.length - behind) + ' على الوتيرة') + '</span><span class="pill warm">' + n(behind + ' متأخر') + '</span></div></div>' +
          '<div class="pace"><div><div class="pace-track" role="img" aria-label="المنجز ' + pc.act + '% من محطات الدورة، والمنقضي من أيامها ' + pc.exp + '%"><span class="act" style="--a:' + pc.act + '%"></span><span class="exp" style="--e:' + pc.exp + '%" data-l="المنقضي من الدورة ' + pc.exp + '%"></span></div>' +
          '<div class="pace-legend"><span>بداية الدورة ' + n('30 نوفمبر') + '</span><span>المنجز <b class="num ltr">' + pc.act + '%</b></span><span>نهاية الدورة ' + n('27 فبراير') + '</span></div>' +
          '<p class="note-line" style="margin-top:10px">' + ic('info', 'ic-xs') + 'المنجز: ' + n(pc.done + ' من ' + pc.total) + ' محطة مستحقة في هذه الدورة. والخط: ' + n(D.now.cycleDay + ' من ' + D.now.cycleLen) + ' يوماً مضت. ما فوق الخط سابق للوتيرة.</p></div></div></section>' +
        '<div class="row section" style="justify-content:space-between"><div class="seg" role="group" aria-label="العرض">' +
          [['tree', 'الأهداف', 'tree'], ['roadmap', 'الخارطة', 'map'], ['due', 'الأقرب استحقاقاً', 'clock']].map(function (x) { return '<button type="button" data-set="view=' + (x[0] === 'tree' ? '' : x[0]) + '&goal=" aria-pressed="' + (v === x[0]) + '">' + ic(x[2], 'ic-sm') + x[1] + '</button>'; }).join('') + '</div>' +
          '<span class="muted" style="font-size:var(--fs-cap)">المحطات المكتملة بمعيّن ممتلئ</span></div>' +
        '<div style="margin-top:12px">' + body + '</div></section>';
    },
    post: function (root, s, o) {
      if (!s.goal || !(o.nav || o.init)) return;
      var h = root.querySelector('#gh-' + s.goal);
      if (h) { Y.scrollToEl(h.closest('.gcard'), true); h.focus({ preventScroll: true }); }
    }
  };

  /* ---------------- Overlays: new (event / task) ---------------- */
  var DAYS = []; for (var dd = T; dd <= 31; dd++) DAYS.push(dd);
  function dayOpts(cur, withNone) {
    return (withNone ? '<option value=""' + (cur === '' ? ' selected' : '') + '>بلا موعد</option>' : '') +
      DAYS.map(function (d) { return '<option value="' + d + '"' + (String(d) === String(cur) ? ' selected' : '') + '>' + (d === T ? 'اليوم، ' : d === T + 1 ? 'غداً، ' : '') + D.wdOf(d) + ' ' + d + ' ديسمبر</option>'; }).join('');
  }
  function sel(id, label, key, opts, cur) {
    return '<div class="field"><label class="field-label" for="' + id + '">' + label + '</label><div class="select-wrap"><select class="select" id="' + id + '" data-draft="' + key + '">' +
      opts.map(function (o) { var v = typeof o === 'string' ? o : o[0], t = typeof o === 'string' ? o : o[1]; return '<option value="' + v + '"' + (String(v) === String(cur) ? ' selected' : '') + '>' + t + '</option>'; }).join('') + '</select>' + ic('down', 'ic-sm') + '</div></div>';
  }
  function alertField(kind) {
    var k = 'new:' + kind, on = Y.draft(k, 'alert', kind === 'event' ? 'on' : 'off') === 'on';
    if (!on) return '<div class="field"><span class="field-label">التنبيه</span><button class="btn btn-quiet btn-sm" type="button" data-act="alert-add" data-id="' + kind + '" style="align-self:flex-start">' + ic('plus', 'ic-sm') + 'إضافة تنبيه</button></div>';
    return '<div class="field"><span class="field-label" id="na-' + kind + '">التنبيه</span><div class="row" role="group" aria-labelledby="na-' + kind + '" style="flex-wrap:nowrap">' +
      '<span class="muted" style="font-size:var(--fs-sm)">قبل</span><label class="sr" for="nan-' + kind + '">المدة</label><input class="input" id="nan-' + kind + '" data-draft="' + k + '.an" inputmode="numeric" value="' + Y.esc(Y.draft(k, 'an', '30')) + '" style="width:84px;text-align:center">' +
      '<div class="select-wrap" style="flex:1"><label class="sr" for="nau-' + kind + '">الوحدة</label><select class="select" id="nau-' + kind + '" data-draft="' + k + '.au">' + ['دقيقة', 'ساعة', 'يوم'].map(function (u) { return '<option' + (Y.draft(k, 'au', 'دقيقة') === u ? ' selected' : '') + '>' + u + '</option>'; }).join('') + '</select>' + ic('down', 'ic-sm') + '</div>' +
      '<button class="icon-btn" type="button" data-act="alert-del" data-id="' + kind + '" aria-label="حذف التنبيه">' + ic('x', 'ic-sm') + '</button></div></div>';
  }
  Y.acts['alert-add'] = function (t) { var k = 'new:' + t.getAttribute('data-id'); (Y.drafts[k] = Y.drafts[k] || {}).alert = 'on'; Y.render({ keepScroll: true }); var f = document.getElementById('nan-' + t.getAttribute('data-id')); if (f) f.focus(); };
  Y.acts['alert-del'] = function (t) { var k = 'new:' + t.getAttribute('data-id'); (Y.drafts[k] = Y.drafts[k] || {}).alert = 'off'; Y.render({ keepScroll: true }); var f = document.querySelector('[data-act="alert-add"]'); if (f) f.focus(); };
  Y.overlays['new'] = function (kind) {
    var ev = kind !== 'task', k = 'new:' + (ev ? 'event' : 'task'), dr = function (f, d) { return Y.esc(Y.draft(k, f, d)); };
    var body = ev ?
      '<div class="field"><label class="field-label" for="nt">العنوان</label><input class="input" id="nt" data-draft="' + k + '.title" value="' + dr('title', '') + '" placeholder="مثلاً: مكالمة مع المرشد المهني" autofocus autocomplete="off"></div>' +
      '<div class="field"><label class="field-label" for="nd">التاريخ</label><div class="select-wrap"><select class="select" id="nd" data-draft="' + k + '.day">' + dayOpts(Y.draft(k, 'day', T + 1)) + '</select>' + ic('down', 'ic-sm') + '</div></div>' +
      '<div class="set-row" style="min-height:44px;padding:0;border:0"><div class="sr-t"><b>طوال اليوم</b></div><button class="switch" type="button" role="switch" id="nad" data-rerender data-draft="' + k + '.allday" aria-checked="' + (Y.draft(k, 'allday', false) === true) + '" aria-label="طوال اليوم"></button></div>' +
      (Y.draft(k, 'allday', false) === true ? '' : '<div class="f-row"><div class="field"><label class="field-label" for="ns">البداية</label><input class="input num" id="ns" data-draft="' + k + '.start" value="' + dr('start', '10:00') + '" inputmode="numeric"></div><div class="field"><label class="field-label" for="ne">النهاية</label><input class="input num" id="ne" data-draft="' + k + '.end" value="' + dr('end', '11:00') + '" inputmode="numeric"></div></div>') +
      sel('nr', 'التكرار', k + '.rep', ['لا يتكرر', 'كل يوم', 'كل أسبوع في اليوم نفسه', 'كل شهر'], Y.draft(k, 'rep', 'لا يتكرر')) +
      '<div class="field"><label class="field-label" for="nl">المكان أو الرابط</label><input class="input" id="nl" data-draft="' + k + '.place" value="' + dr('place', '') + '" placeholder="اختياري"></div>' + alertField('event') :
      '<div class="field"><label class="field-label" for="nt">المهمة</label><input class="input" id="nt" data-draft="' + k + '.title" value="' + dr('title', '') + '" placeholder="مثلاً: الاتصال بالبنك" autofocus autocomplete="off"></div>' +
      '<div class="f-row"><div class="field"><label class="field-label" for="nd">التاريخ</label><div class="select-wrap"><select class="select" id="nd" data-draft="' + k + '.day">' + dayOpts(Y.draft(k, 'day', String(T)), true) + '</select>' + ic('down', 'ic-sm') + '</div></div>' +
        '<div class="field"><label class="field-label" for="ntm">الوقت <span class="muted">(اختياري)</span></label><input class="input num" id="ntm" data-draft="' + k + '.at" value="' + dr('at', '') + '" placeholder="مثلاً 14:30" inputmode="numeric"></div></div>' +
      '<div class="field"><span class="field-label" id="ndur-l">المدة المقدّرة</span><div class="opts" role="radiogroup" aria-labelledby="ndur-l" data-draft="' + k + '.dur">' + [15, 30, 45, 60].map(function (o) { return '<button class="opt" type="button" role="radio" data-v="' + o + '" aria-checked="' + (String(Y.draft(k, 'dur', '30')) === String(o)) + '">' + n(o + ' د') + '</button>'; }).join('') + '</div></div>' +
      '<div class="f-row">' + sel('nlst', 'القائمة', k + '.list', ['العمل', 'المنزل', 'شخصي', 'تعلّم'], Y.draft(k, 'list', 'شخصي')) +
        sel('ng', 'الهدف', k + '.goal', [['', 'بلا هدف']].concat(D.goals.slice(0, 4).map(function (g) { return [g.id, g.title]; })), Y.draft(k, 'goal', '')) + '</div>' +
      '<div class="field"><span class="field-label" id="np-l">الأولوية</span><div class="seg" role="radiogroup" aria-labelledby="np-l" data-draft="' + k + '.prio">' + [['low', 'منخفضة'], ['normal', 'عادية'], ['high', 'عالية']].map(function (p) { return '<button type="button" role="radio" data-v="' + p[0] + '" aria-checked="' + (Y.draft(k, 'prio', 'normal') === p[0]) + '">' + p[1] + '</button>'; }).join('') + '</div></div>' +
      sel('nr', 'التكرار', k + '.rep', ['لا يتكرر', 'كل يوم', 'أيام العمل', 'كل أسبوع'], Y.draft(k, 'rep', 'لا يتكرر')) + alertField('task');
    return '<div class="drawer" role="dialog" aria-modal="true" aria-labelledby="nw-h" data-overlay="new"><div class="dr-head"><h2 id="nw-h">' + (ev ? 'موعد جديد' : 'مهمة جديدة') + '</h2><button class="icon-btn" type="button" data-close="new" aria-label="إغلاق">' + ic('x') + '</button></div>' +
      '<div class="dr-body"><div class="seg seg-lg" role="tablist" aria-label="النوع" style="align-self:flex-start"><button type="button" role="tab" data-set="new=event" aria-selected="' + ev + '">' + ic('cal', 'ic-sm') + 'موعد</button><button type="button" role="tab" data-set="new=task" aria-selected="' + !ev + '">' + ic('square', 'ic-sm') + 'مهمة</button></div>' +
      '<p class="field-hint">ما يُكتب في كل نوع يبقى عند التبديل بينهما، ويُمحى عند الإلغاء.</p>' + body + '</div>' +
      '<div class="dr-foot"><button class="btn btn-quiet" type="button" data-close="new">إلغاء</button><span class="grow"></span><button class="btn btn-primary" type="button" data-act="new-save">' + ic('check') + 'حفظ</button></div></div>';
  };
  var HM = /^([01]?\d|2[0-3]):[0-5]\d$/;
  Y.acts['new-save'] = function () {
    var ev = Y.s['new'] !== 'task', k = 'new:' + (ev ? 'event' : 'task'), g = function (f, d) { return Y.draft(k, f, d); };
    var title = String(g('title', '')).trim();
    if (!title) { Y.fieldErr(document.getElementById('nt'), ev ? 'العنوان مطلوب' : 'عنوان المهمة مطلوب'); return; }
    if (ev) {
      var allday = g('allday', false) === true, st = String(g('start', '10:00')).trim(), en = String(g('end', '11:00')).trim();
      if (!allday && !HM.test(st)) { Y.fieldErr(document.getElementById('ns'), 'الوقت بصيغة 10:00'); return; }
      if (!allday && !HM.test(en)) { Y.fieldErr(document.getElementById('ne'), 'الوقت بصيغة 11:00'); return; }
      if (!allday && D.toMin(en) <= D.toMin(st)) { Y.fieldErr(document.getElementById('ne'), 'النهاية بعد البداية'); return; }
      var day = +g('day', T + 1), rec = { id: 'e' + Date.now().toString(36), day: day, t: allday ? '' : D.hm(D.toMin(st)), dur: allday ? 1 : (D.toMin(en) - D.toMin(st)) / 60, x: title, k: 'ev', m: String(g('place', '')).trim() || undefined, allday: allday };
      if (g('rep', 'لا يتكرر') !== 'لا يتكرر') rec.rep = g('rep');
      if (g('alert', 'on') === 'on') rec.alert = (parseInt(g('an', '30'), 10) || 30) + ' ' + g('au', 'دقيقة');
      if (!allday) rec.end = D.hm(D.toMin(en));
      Y.mutate('أُضيف «' + title + '» إلى التقويم · ' + D.dayName(day), function () { D.events.push(rec); });
    } else {
      var at = String(g('at', '')).trim();
      if (at && !HM.test(at)) { Y.fieldErr(document.getElementById('ntm'), 'الوقت بصيغة 14:30، أو يُترك فارغاً'); return; }
      var dv = g('day', String(T)), tday = dv === '' ? null : +dv;
      var trec = { id: 'n' + Date.now().toString(36), title: title, day: tday, dur: +g('dur', 30), list: g('list', 'شخصي'), steps: [], notes: [], fresh: true };
      if (at) trec.at = D.hm(D.toMin(at));
      if (g('goal', '')) trec.goal = g('goal', '');
      if (g('prio', 'normal') === 'high') trec.prio = 'high';
      if (g('rep', 'لا يتكرر') !== 'لا يتكرر') trec.rep = g('rep');
      if (g('alert', 'off') === 'on') trec.alert = (parseInt(g('an', '30'), 10) || 30) + ' ' + g('au', 'دقيقة');
      Y.mutate('أُضيفت «' + title + '» إلى ' + (tday == null ? 'بلا موعد' : D.dayName(tday)), function () { D.tasks.push(trec); });
    }
    Y.close('new');
  };

  /* ---------------- Overlay: task details (each task its own record) ---------------- */
  Y.acts['step-toggle'] = function (t) {
    var tk = D.findTask(t.getAttribute('data-id')), i = +t.getAttribute('data-i'); if (!tk || !tk.steps[i]) return;
    Y.mutate(null, function () { tk.steps[i].done = !tk.steps[i].done; });
  };
  Y.acts['step-add'] = function (f) {
    var inp = f.querySelector('input'), v = inp.value.trim(), tk = D.findTask(f.getAttribute('data-id'));
    if (!v) { Y.fieldErr(inp, 'اكتب الخطوة أولاً'); return; }
    if (!tk) return;
    Y.mutate('أُضيفت الخطوة', function () { tk.steps.push({ t: v, done: false }); delete (Y.drafts.step || {})[tk.id]; }, { after: function () { var again = document.getElementById(inp.id); if (again) again.focus(); } });
  };
  Y.acts['task-done-close'] = function (t) {
    var tk = D.findTask(t.getAttribute('data-id')); if (!tk) return;
    var on = !tk.done;
    Y.mutate(on ? 'أُنجزت «' + tk.title + '»' : 'أُعيدت «' + tk.title + '» إلى المفتوحة', function () { if (on) tk.done = D.now.time; else delete tk.done; });
    if (on) Y.close('task');
  };
  Y.acts['fav-task'] = function (t) {
    var tk = D.findTask(t.getAttribute('data-id')); if (!tk) return;
    var go = 'tasks&task=' + tk.id, i = D.favorites.map(function (f) { return f.go; }).indexOf(go);
    if (i < 0 && D.favorites.length >= 50) { Y.toast('المفضلة ممتلئة (50). تُزال واحدة أولاً'); return; }
    Y.mutate(i < 0 ? 'أُضيفت «' + tk.title + '» إلى المفضلة' : 'أُزيلت «' + tk.title + '» من المفضلة', function () {
      if (i < 0) D.favorites.unshift({ t: tk.title, k: 'tasks', icon: 'square', go: go }); else D.favorites.splice(i, 1);
    });
  };
  Y.overlays.task = function (id) {
    var t = D.findTask(id);
    if (!t) return '<div class="drawer w480" role="dialog" aria-modal="true" aria-labelledby="td-h" data-overlay="task"><div class="dr-head"><h2 id="td-h" tabindex="-1">المهمة غير موجودة</h2><button class="icon-btn" type="button" data-close="task" aria-label="إغلاق">' + ic('x') + '</button></div><div class="dr-body"><p class="note-line">' + ic('info', 'ic-xs') + 'ربما حُذفت أو تُرُوجع عن إنشائها.</p></div></div>';
    var row = function (icon, k, v) { return '<div class="set-row" style="min-height:48px"><div class="row" style="flex-wrap:nowrap;gap:10px;color:var(--ink-3)">' + ic(icon, 'ic-sm') + '<span style="font-size:var(--fs-sm)">' + k + '</span></div><span class="sr-v">' + v + '</span></div>'; };
    var late = !t.done && t.day != null && t.day < T, g = t.goal && D.goal(t.goal);
    var fav = D.favorites.some(function (f) { return f.go === 'tasks&task=' + t.id; });
    var stepsDone = t.steps.filter(function (x) { return x.done; }).length;
    var when = t.day == null ? 'بلا موعد' : n(D.dayName(t.day) === D.dateLabel(t.day) ? D.dateLabel(t.day) + ' ديسمبر' : D.dayName(t.day) + '، ' + D.dateLabel(t.day) + ' ديسمبر') + (t.at ? '، ' + n(t.at) : '');
    return '<div class="drawer w480" role="dialog" aria-modal="true" aria-labelledby="td-h" data-overlay="task"><div class="dr-head"><div class="row" style="flex-wrap:nowrap;min-width:0">' +
      '<button class="check" type="button" role="checkbox" data-task="' + t.id + '" aria-checked="' + !!t.done + '" aria-label="إنجاز المهمة"><span class="box">' + ic('check') + '</span></button><h2 id="td-h" style="min-width:0">' + n(t.title) + '</h2></div>' +
      '<div class="row" style="flex-wrap:nowrap;gap:0"><button class="icon-btn star-btn" type="button" data-act="fav-task" data-id="' + t.id + '" aria-pressed="' + fav + '" aria-label="' + (fav ? 'إزالة من المفضلة' : 'إضافة إلى المفضلة') + '">' + ic('star') + '</button><button class="icon-btn" type="button" data-close="task" aria-label="إغلاق">' + ic('x') + '</button></div></div>' +
      '<div class="dr-body">' +
        (late ? '<div class="banner" style="margin:0">' + ic('clock') + '<span class="b-t">متأخرة ' + Y.ui.lateLabel(t) + '.</span><button class="btn btn-ghost btn-sm" type="button" data-act="task-move" data-id="' + t.id + '" data-to="today">نقل إلى اليوم</button></div>' : '') +
        (t.done ? '<div class="banner ok" style="margin:0">' + ic('check') + '<span class="b-t">أُنجزت ' + n(t.done) + '.</span></div>' : '') +
        '<div>' + row('list', 'القائمة', t.list || 'شخصي') + row('cal', 'الموعد', when) +
          row('hourglass', 'المدة', n((t.dur || 15) + ' دقيقة')) + row('flag', 'الأولوية', t.prio === 'high' ? 'عالية' : 'عادية') +
          row('target', 'الهدف', g ? '<a class="link-inline" href="?screen=goals&goal=' + g.id + '" data-go="goals&goal=' + g.id + '">' + n(g.title) + '</a>' : 'بلا هدف') +
          row('bell', 'التذكير', t.at ? 'قبل ' + n(30) + ' دقيقة' : 'بلا تذكير') + '</div>' +
        '<div><div class="section-label">خطوات <span class="muted">' + (t.steps.length ? n(stepsDone + ' من ' + t.steps.length) : 'لا خطوات بعد') + '</span></div>' +
          (t.steps.length ? '<ul class="tasks">' + t.steps.map(function (x, i) { return '<li class="task' + (x.done ? ' done' : '') + '"><button class="check sq" type="button" role="checkbox" data-act="step-toggle" data-id="' + t.id + '" data-v="' + i + '" data-i="' + i + '" aria-checked="' + x.done + '" aria-label="' + Y.esc(x.t) + '"><span class="box">' + ic('check') + '</span></button><span class="t-body"><span class="t-title">' + n(x.t) + '</span></span></li>'; }).join('') + '</ul>' : '') +
          '<form class="quick-add qa-step" data-form="step-add" data-id="' + t.id + '" novalidate>' + ic('plus') + '<label class="sr" for="st-' + t.id + '">خطوة جديدة</label><input type="text" id="st-' + t.id + '" data-draft="step.' + t.id + '" value="' + Y.esc(Y.draft('step', t.id, '')) + '" placeholder="خطوة جديدة…" autocomplete="off"><button class="btn btn-ghost btn-sm qa-go" type="submit">إضافة</button></form></div>' +
        '<div><div class="section-label">الملاحظات <span class="muted">' + n(t.notes.length) + '</span></div><div class="thread-n">' +
          t.notes.map(noteHtml).join('') + noteCompose('t-' + t.id, t.id, 'إضافة ملاحظة…') + '</div></div>' +
      '</div>' +
      '<div class="dr-foot"><button class="btn btn-primary" type="button" data-act="task-done-close" data-id="' + t.id + '">' + ic(t.done ? 'undo' : 'check') + (t.done ? 'إعادة فتحها' : 'إنجاز') + '</button>' +
        (t.done ? '' : '<button class="btn btn-ghost" type="button" data-act="sess-start" data-kind="focus" data-task="' + t.id + '">' + ic('timer') + 'بدء تركيز</button>') + '<span class="grow"></span>' +
        (t.done ? '' : t.day != null && t.day <= T ? '<button class="btn btn-quiet" type="button" data-act="task-move" data-id="' + t.id + '" data-to="tomorrow">تأجيل إلى الغد</button>' : '<button class="btn btn-quiet" type="button" data-act="task-move" data-id="' + t.id + '" data-to="today">إلى اليوم</button>') + '</div></div>';
  };
})();
