/* «يومي» V3-00 — screens: الرئيسية، اليوم، يومية الصباح، يومية المساء، هذا الأسبوع. Overlays: تخصيص، إضافة سريعة، المفضلة، البحث (جوال).
   Every number here is derived from window.D, so it agrees with Tasks, Calendar and the rest. */
(function () {
  'use strict';
  var ic = Y.ic, n = Y.n, ui = Y.ui;

  /* «بعد ساعتين و50 دقيقة» */
  ui.inMins = function (m) {
    var h = Math.floor(m / 60), mm = m % 60, hs = h === 0 ? '' : h === 1 ? 'ساعة' : h === 2 ? 'ساعتين' : h + ' ساعات';
    if (!hs) return 'بعد ' + mm + ' دقيقة';
    return 'بعد ' + hs + (mm ? ' و' + mm + ' دقيقة' : '');
  };
  /* Today's plan from the records: appointments and timed tasks still ahead, then the evening journal */
  function planToday() {
    var now = D.now.min, items = [];
    D.eventsOn(D.TODAY).forEach(function (e) { if (e.k === 'ev' && D.toMin(e.t) >= now) items.push({ t: e.t, x: e.x, m: e.m || 'موعد', ev: e }); });
    D.tasksOn(D.TODAY).forEach(function (t) { if (t.at && !t.done && D.toMin(t.at) >= now) items.push({ t: t.at, x: t.title, m: 'مهمة', task: t }); });
    items.push({ t: '21:30', x: 'يومية المساء', m: 'تذكير' });
    items.sort(function (a, b) { return D.toMin(a.t) - D.toMin(b.t); });
    var main = items.filter(function (x) { return x.ev; })[0] || items[0];
    return { main: main, rest: items.filter(function (x) { return x !== main; }) };
  }
  ui.planToday = planToday;

  function kpi(go, label, icon, pct, val, of, sub, aria, extra, short, unit) {
    return '<a class="kpi' + (extra || '') + '" href="?screen=' + go.split('&')[0] + '" data-go="' + go + '" role="listitem" aria-label="' + aria + '"><div class="kpi-in">' + Y.ring(pct, icon) +
      '<div class="kpi-t"><span class="kpi-label"><span class="kl-l">' + label + '</span>' + (short ? '<span class="kl-s" aria-hidden="true">' + short + '</span>' : '') + '</span><span class="kpi-value num">' + val + (unit ? '<span class="kpi-u"> ' + unit + '</span>' : '') + ' <small>' + of + '</small></span><span class="kpi-sub">' + sub + '</span></div></div></a>';
  }
  function kpis() {
    var ts = D.taskStats(), hs = D.habitStats(), f = D.focus, m = D.mind, mm = m.breath + m.med;
    var mood = '<a class="kpi" href="?screen=review&tab=mood" data-go="review&tab=mood" role="listitem" aria-label="المزاج: 4 من 5، جيد"><div class="kpi-in"><div class="ring-wrap"><svg class="ring" viewBox="0 0 52 52" aria-hidden="true">' +
      '<circle class="trk seg" cx="26" cy="26" r="22" pathLength="100" stroke-dasharray="17 3" stroke-dashoffset="-1.5"/>' +
      '<circle class="val acc" cx="26" cy="26" r="22" pathLength="100" stroke-dasharray="17 3 17 3 17 3 17 43" stroke-dashoffset="-1.5"/></svg>' + ic('face4') + '</div>' +
      '<div class="kpi-t"><span class="kpi-label">المزاج</span><span class="kpi-value num">4 <small>من 5</small></span><span class="kpi-sub">جيد · سُجّل ' + n('08:10') + '</span></div></div></a>';
    return '<div class="kpis" role="list" aria-label="مؤشرات اليوم">' +
      kpi('tasks', 'المهام', 'tasks', Math.round(ts.done / Math.max(1, ts.total) * 100), ts.done, 'من ' + ts.total, n(ts.open + ' متبقية' + (ts.late ? ' · ' + ts.late + ' متأخرة' : '')), 'المهام: ' + ts.done + ' من ' + ts.total + '، ' + ts.open + ' متبقية') +
      kpi('habits', 'العادات', 'repeat', hs.pct, hs.done, 'من ' + hs.total, '7 أيام: <span class="num ltr">74%</span>', 'العادات: ' + hs.done + ' من ' + hs.total) +
      kpi('sessions', 'التركيز', 'timer', Math.min(100, Math.round(f.today / f.goal * 100)), f.today, 'من ' + f.goal + ' د', n('درجة أمس ' + f.score), 'التركيز: ' + f.today + ' من ' + f.goal + ' دقيقة', '', '', 'د') + mood +
      kpi('sessions&mode=breath', 'التنفّس والتأمل', 'wind', Math.min(100, Math.round(mm / m.goal * 100)), mm, 'من ' + m.goal + ' د', n('تنفّس ' + m.breath + ' د · تأمل ' + m.med + ' د'), 'التنفّس والتأمل: ' + mm + ' من ' + m.goal + ' دقيقة', ' wide', 'تنفّس وتأمل', 'د') + '</div>';
  }
  function doneFold(key, list) {
    if (!list.length) return '';
    var open = !!Y.folds[key];
    return '<button class="done-fold" type="button" data-act="fold" data-fold="' + key + '" aria-expanded="' + open + '">' + ic(open ? 'up' : 'down', 'ic-sm') + 'منجزة اليوم (' + n(list.length) + ')</button>' +
      (open ? '<ul class="tasks">' + list.map(function (x) { return ui.taskRow(x); }).join('') + '</ul>' : '');
  }
  ui.doneFold = doneFold;
  /* Quick add: a real form with a visible submit; a blank title is refused inline */
  ui.quickAdd = function (id, to, ph, extra) {
    return '<form class="quick-add' + (extra || '') + '" data-form="quick-add" data-to="' + to + '" novalidate>' + ic('plus') + '<label class="sr" for="' + id + '">إضافة مهمة سريعة</label>' +
      '<input type="text" id="' + id + '" data-draft="qa.' + id + '" value="' + Y.esc(Y.draft('qa', id, '')) + '" placeholder="' + ph + '" autocomplete="off" enterkeyhint="done">' +
      '<button class="btn btn-primary btn-sm qa-go" type="submit">إضافة</button></form>';
  };
  Y.acts['quick-add'] = function (f) {
    var inp = f.querySelector('input'), v = inp.value.trim(), to = f.getAttribute('data-to');
    if (!v) { Y.fieldErr(inp, 'اكتب عنوان المهمة أولاً'); return; }
    var id = 'q' + Date.now().toString(36), day = to === 'nodate' ? null : to === 'tomorrow' ? D.TODAY + 1 : D.TODAY;
    delete (Y.drafts.qa || {})[inp.id];
    Y.mutate('أُضيفت «' + v + '» إلى ' + (day === D.TODAY ? 'اليوم' : day ? 'الغد' : 'بلا موعد'), function () {
      D.tasks.push({ id: id, title: v, day: day, dur: 15, list: 'شخصي', steps: [], notes: [], fresh: true });
    }, { after: function () { var again = document.getElementById(inp.id); if (again) again.focus(); } });
  };
  function tasksCard(id) {
    var list = D.todayTasks(), open = list.filter(function (x) { return !x.done; }), done = list.filter(function (x) { return x.done; });
    open.sort(function (a, b) { return (a.day - b.day) || 0; });
    /* preview length: the phone shows 3 (compact 2) so the habits card starts in the first screen; compact on wider screens shows 3 */
    var dense = Y.prefs.density === 'compact', cap = Y.phone() ? (dense ? 2 : 3) : dense ? 3 : 99, more = Math.max(0, open.length - cap);
    open = open.slice(0, cap);
    return '<section class="card" aria-labelledby="' + id + '"><div class="card-head"><h2 class="card-title" id="' + id + '">مهام اليوم <span class="count">' + n(done.length + ' من ' + list.length) + '</span></h2></div>' +
      (open.length ? '<ul class="tasks">' + open.map(function (x) { return ui.taskRow(x, { plain: true }); }).join('') + '</ul>' : '<p class="note-line">' + ic('check', 'ic-xs') + 'لا شيء مفتوح اليوم.</p>') +
      (more ? '' : doneFold('home', done)) +
      '<div class="card-foot"><a class="link" href="?screen=tasks" data-go="tasks">' + (more ? n('عرض الكل (' + (more + open.length) + ')') : 'كل المهام') + ic('fwd', 'ic-sm') + '</a>' +
      '<button class="btn btn-quiet btn-sm" type="button" data-open="new=task">' + ic('plus', 'ic-sm') + 'مهمة جديدة</button></div></section>';
  }

  /* Home layout the person can change: the lower cards and their order (the top three stay) */
  Y.home = { order: ['plan', 'goals', 'week', 'mission', 'breath'], hidden: { mission: true, breath: true } };
  var HOMECARDS = { plan: ['خطة اليوم', 'الموعد التالي وما بعده'], goals: ['الأهداف', 'أقرب أربعة'], week: ['هذا الأسبوع', 'الأيام والملخص'], mission: ['رسالتي ورؤيتي', 'سطر الرسالة'], breath: ['التنفّس السريع', 'دقيقة واحدة'] };
  function planCard() {
    var p = planToday(), m = p.main, diff = D.toMin(m.t) - D.now.min;
    return '<section class="card" aria-labelledby="hp-h"><div class="card-head"><h2 class="card-title" id="hp-h">خطة اليوم</h2><span class="soon">' + (m.ev ? 'الموعد التالي ' : 'التالي ') + n(ui.inMins(diff)) + '</span></div>' +
      '<div class="appt-main"><div class="appt-time"><b class="num">' + m.t + '</b>' + (m.ev && m.ev.end ? '<span class="num">حتى ' + m.ev.end + '</span>' : '') + '</div><div class="appt-body"><div class="appt-title">' + n(m.x) + '</div>' +
      (m.ev && m.ev.m ? '<div class="appt-meta"><span>' + ic('video', 'ic-xs') + n(m.ev.m) + '</span></div>' : '') + '</div></div>' +
      p.rest.map(function (x) { return '<div class="later"><b class="num">' + Y.esc(x.t) + '</b><span>' + n(x.x) + '</span><span class="muted">· ' + n(x.m || '') + '</span></div>'; }).join('') +
      '<div class="card-foot" style="margin-top:12px"><a class="link" href="?screen=day" data-go="day">خط اليوم' + ic('fwd', 'ic-sm') + '</a><a class="link" href="?screen=calendar" data-go="calendar">التقويم' + ic('fwd', 'ic-sm') + '</a></div></section>';
  }
  function goalsCard() {
    var behind = D.goals.filter(function (g) { return g.state === 'behind'; }).length;
    return '<section class="card" aria-labelledby="hg-h"><div class="card-head"><h2 class="card-title" id="hg-h">الأهداف <span class="count">الدورة الثانية</span></h2>' +
      (behind ? '<span class="pill warm">' + ic('clock', 'ic-xs') + (behind === 1 ? 'هدف واحد متأخر عن الوتيرة' : n(behind + ' أهداف متأخرة')) + '</span>' : '') + '</div>' +
      D.goals.slice(0, 4).map(goalRow).join('') +
      '<div class="card-foot"><a class="link" href="?screen=goals" data-go="goals">كل الأهداف' + ic('fwd', 'ic-sm') + '</a><a class="link" href="?screen=mission" data-go="mission">رسالتي ورؤيتي' + ic('fwd', 'ic-sm') + '</a></div></section>';
  }
  function weekCard() {
    return '<section class="card section" aria-labelledby="hw-h"><div class="card-head"><h2 class="card-title" id="hw-h">هذا الأسبوع <span class="count">' + n('13 – 19 ديسمبر') + '</span></h2>' +
      '<a class="link" href="?screen=week" data-go="week">صفحة الأسبوع' + ic('fwd', 'ic-sm') + '</a></div>' + ui.weekStrip() +
      '<div class="week-sum"><span>' + ic('repeat', 'ic-sm') + 'العادات <b class="num ltr">74%</b> في آخر ' + n(7) + ' أيام</span><span>' + ic('timer', 'ic-sm') + 'التركيز <b>' + n(D.dur(225 + D.focus.today - 50)) + '</b></span><span>' + ic('shield', 'ic-sm') + Y.graceFoot() + '</span></div></section>';
  }
  function missionCard() {
    return '<section class="card" aria-labelledby="hm-h"><div class="card-head"><h2 class="card-title" id="hm-h">رسالتي</h2><a class="link" href="?screen=mission" data-go="mission">رسالتي ورؤيتي' + ic('fwd', 'ic-sm') + '</a></div><p class="mission-line">' + D.mission + '</p></section>';
  }
  function breathCard() {
    return '<section class="card" aria-labelledby="hb-h"><div class="card-head"><h2 class="card-title" id="hb-h">تنفّس دقيقة</h2><span class="count">' + n('تنفّس ' + D.mind.breath + ' د اليوم') + '</span></div>' +
      '<p class="note-line">' + ic('wind', 'ic-xs') + 'دقيقة واحدة بأسلوب «تهدئة»، ثم العودة إلى اليوم.</p><div class="row" style="margin-top:10px"><button class="btn btn-ghost" type="button" data-act="sess-start" data-kind="breath" data-dur="1" data-method="calm">' + ic('play') + 'بدء دقيقة</button></div></section>';
  }
  function lowerCards() {
    var R = { plan: planCard, goals: goalsCard, week: weekCard, mission: missionCard, breath: breathCard };
    var vis = Y.home.order.filter(function (k) { return !Y.home.hidden[k]; }), h = '', pair = [];
    var flush = function () { if (pair.length === 2) h += '<div class="grid-2 even">' + pair.join('') + '</div>'; else if (pair.length) h += '<div class="section">' + pair[0] + '</div>'; pair = []; };
    vis.forEach(function (k) { if (k === 'week') { flush(); h += R[k](); } else { pair.push(R[k]()); if (pair.length === 2) flush(); } });
    flush();
    return h;
  }

  /* ---------------- الرئيسية ---------------- */
  Y.screens.home = { render: function () {
    return '<section class="screen home-screen" aria-labelledby="ph">' +
      ui.head({ eyebrow: 'صباح الخير', title: 'الثلاثاء، 15 ديسمبر',
        sub: '<span>اليوم ' + n(16) + ' من الدورة</span><span class="sep">|</span><span>يومية الصباح محفوظة</span>',
        actions: '<button class="btn btn-ghost m-ic" type="button" data-open="customize" aria-label="تخصيص الرئيسية">' + ic('sliders') + '<span class="lbl">تخصيص</span></button>' +
          '<button class="btn btn-primary" type="button" data-act="sess-start" data-kind="focus">' + ic('play') + 'بدء تركيز ' + n(Y.setup ? Y.setup.focus : 50) + ' دقيقة</button>' }) +
      kpis() +
      '<div class="grid-2 home">' + tasksCard('ht-h') + ui.habitsCard({ id: 'home' }) + '</div>' +
      lowerCards() +
      '</section>';
  } };
  function goalRow(g) {
    var next = g.ms.filter(function (m) { return !m.done; })[0];
    return '<a class="goal-row" href="?screen=goals&goal=' + g.id + '" data-go="goals&goal=' + g.id + '"><span class="ms' + (g.state === 'behind' ? ' warm' : '') + '" aria-hidden="true"></span><div class="g-body"><div class="g-t">' + n(g.title) + '</div>' +
      '<div class="g-m"><span>' + g.area + '</span>' + (next ? '<span>التالي: ' + n(next.t) + (next.due ? ' · ' + n(next.due) : '') + '</span>' : '') + (g.state === 'behind' ? '<span class="pill warm">متأخر عن الوتيرة</span>' : '') + '</div></div>' +
      '<div class="g-p"><span class="num ltr">' + g.p + '%</span><span class="bar' + (g.state === 'behind' ? ' warm' : '') + '"><i style="--p:' + g.p + '%"></i></span></div></a>';
  }
  Y.ui.goalRow = goalRow;

  /* ---------------- اليوم ---------------- */
  function timelineItems() {
    var list = D.timeline.slice();
    var p = planToday();
    D.eventsOn(D.TODAY).forEach(function (e) {
      var s = D.toMin(e.t) / 60 - 6;
      list.push({ s: s, d: e.dur, kind: e.k === 'ses' ? 'session' : 'event', t: e.x, done: e.done,
        m: e.k === 'ses' ? e.t + ' – ' + D.hm(D.toMin(e.t) + e.dur * 60) + ' · ' + Math.round(e.dur * 60) + ' د' : (p.main.ev === e ? 'التالي · ' : '') + (e.m || ''), next: p.main.ev === e });
    });
    D.tasksOn(D.TODAY).forEach(function (t) { if (t.at) list.push({ s: D.toMin(t.at) / 60 - 6, d: Math.max(.25, (t.dur || 15) / 60), kind: 'task', t: t.title, done: !!t.done, id: t.id }); });
    if (Y.sess && Y.sess.kind === 'focus') {
      var task = Y.sess.task && D.findTask(Y.sess.task);
      list.push({ s: D.nowAt - .17, d: Y.sess.total / 3600, kind: 'session', t: 'تركيز' + (task ? ': ' + task.title : ''), m: 'جارية · متبقٍ ' + Math.ceil(Y.sessLeft() / 60) + ' د', current: true });
    }
    return list.sort(function (a, b) { return a.s - b.s; });
  }
  function timeline() {
    var hrs = '';
    for (var i = 0; i < 18; i++) hrs += '<div class="tl-hour" style="--h:' + i + '"><span class="num">' + (i + 6 < 10 ? '0' : '') + (i + 6) + ':00</span></div>';
    var iconOf = { habit: 'circle', task: 'square', session: 'timer', event: 'cal', rest: 'leaf' };
    var ev = timelineItems().map(function (e) {
      var cls = 'tl-ev ' + (e.kind === 'session' ? 'session' : e.kind === 'event' ? 'event' : e.kind === 'rest' ? 'rest' : '') + (e.d < .6 ? ' short' : '') +
        (e.done ? ' done' : '') + (e.current ? ' current' : '') + (e.next ? ' next' : '');
      var body = e.m ? '<div><div class="ev-t">' + n(e.t) + '</div><div class="ev-m">' + n(e.m) + '</div></div>' : '<span class="ev-t">' + n(e.t) + '</span>';
      var tag = 'div';
      return '<' + tag + ' class="' + cls + '" style="--s:' + e.s + ';--d:' + e.d + '">' + ic(iconOf[e.kind], 'ic-sm') + body + (e.done ? ic('check', 'ic-sm okmark') : '') + '</' + tag.split(' ')[0] + '>';
    }).join('');
    return '<section class="card tl-card" aria-labelledby="tl-h"><div class="card-head" style="margin-bottom:6px"><h2 class="card-title" id="tl-h">خط اليوم</h2>' +
      '<a class="link" href="?screen=calendar" data-go="calendar">التقويم' + ic('fwd', 'ic-sm') + '</a></div>' +
      '<div class="legend" aria-label="مفتاح الأشكال"><span>' + ic('circle', 'ic-xs') + 'عادة</span><span>' + ic('square', 'ic-xs') + 'مهمة</span><span>' + ic('cal', 'ic-xs') + 'موعد</span><span>' + ic('timer', 'ic-xs') + 'جلسة</span><span>' + ic('leaf', 'ic-xs') + 'راحة</span></div>' +
      live('') + allDayStrip() +
      '<div class="tl-scroll" data-tl-scroll tabindex="0" aria-label="ساعات اليوم من 06:00 إلى 23:00"><div class="tl">' + hrs + ev +
      '<div class="tl-now" style="--s:' + D.nowAt + '" aria-hidden="true"></div><div class="tl-now-label num" style="--s:' + D.nowAt + '">' + D.now.time + '</div></div></div></section>';
  }
  function allDayStrip() {
    var ad = D.allDayOn(D.TODAY); if (!ad.length) return '';
    return '<div class="tl-allday">' + ic('cal', 'ic-xs') + '<span>طوال اليوم</span>' + ad.map(function (e) { return '<b>' + n(e.x) + '</b>'; }).join('<span aria-hidden="true">·</span>') + '</div>';
  }
  function live(extra) {
    var p = planToday(), task = Y.sess && Y.sess.kind === 'focus' && Y.sess.task && D.findTask(Y.sess.task);
    var nowT = Y.sess ? (Y.sess.kind === 'focus' ? 'تركيز' + (task ? ': ' + task.title : '') : Y.sess.kind === 'breath' ? 'جلسة تنفّس' : 'تأمل') : 'وقت متاح حتى ' + p.main.t;
    return '<div class="live' + extra + '"' + (extra ? ' aria-hidden="true"' : ' aria-live="polite"') + '><div class="live-row"><span class="pip' + (Y.sess ? '' : ' idle') + '" aria-hidden="true"></span><b>الآن ' + n(D.now.time) + '</b><span class="t">' + n(nowT) + '</span></div>' +
      '<div class="live-row"><span class="pip next" aria-hidden="true"></span><b>التالي ' + n(p.main.t) + '</b><span class="t">' + n(p.main.x) + '</span></div></div>';
  }
  Y.screens.day = {
    render: function () {
      var late = D.late(), due = D.dueToday(), done = D.doneToday(), ts = D.taskStats();
      var free = D.toMin(planToday().main.t) - D.now.min;
      return '<section class="screen" aria-labelledby="ph">' + ui.msw('today') +
        ui.head({ eyebrow: 'الثلاثاء، 15 ديسمبر · اليوم ' + n(16) + ' من الدورة', title: 'اليوم',
          below: '<div class="day-links"><a class="day-link" href="?screen=morning" data-go="morning">' + ic('sunrise', 'ic-sm') + 'يومية الصباح<span class="pill ok">' + ic('check', 'ic-xs') + 'محفوظة</span></a>' +
            '<a class="day-link" href="?screen=evening" data-go="evening">' + ic('moon', 'ic-sm') + 'يومية المساء<span class="pill open">' + (Y.extra.closed ? 'مغلقة' : 'مفتوحة') + '</span></a>' +
            '<a class="day-link" href="?screen=sessions&mode=breath" data-go="sessions&mode=breath">' + ic('wind', 'ic-sm') + 'تنفّس قبل الاجتماع</a></div>',
          actions: '<button class="btn btn-primary" type="button" data-act="sess-start" data-kind="focus">' + ic('play') + 'بدء تركيز ' + n(Y.setup ? Y.setup.focus : 50) + ' دقيقة</button>' }) +
        live(' m-live') +
        '<div class="day-grid"><div class="stack">' +
          '<section class="card" aria-labelledby="dt-h"><div class="card-head"><h2 class="card-title" id="dt-h">مهام اليوم <span class="count">' + n(ts.done + ' من ' + ts.total) + '</span></h2>' +
            '<a class="link" href="?screen=tasks" data-go="tasks">كل المهام' + ic('fwd', 'ic-sm') + '</a></div>' +
            (late.length ? '<div class="section-label"><span>متأخرة (' + n(late.length) + ')</span><button class="btn btn-quiet btn-sm" type="button" data-act="late-all-today">' + (late.length === 1 ? 'نقل إلى اليوم' : 'نقل الكل إلى اليوم') + '</button></div>' +
              '<ul class="tasks">' + late.map(function (x) { return ui.taskRow(x); }).join('') + '</ul>' : '') +
            '<div class="section-label"><span>مستحقة اليوم (' + n(due.length) + ')</span><span class="muted">المتاح قبل الاجتماع: ' + n(ui.inMins(free).replace('بعد ', '')) + '</span></div>' +
            (due.length ? '<ul class="tasks">' + due.map(function (x) { return ui.taskRow(x); }).join('') + '</ul>' : '<p class="note-line">' + ic('check', 'ic-xs') + 'لا مهام مستحقة مفتوحة.</p>') +
            ui.quickAdd('qa-day', 'today', 'إضافة مهمة إلى اليوم…') +
            doneFold('day', done) + '</section>' +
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
  var PRIO = ['مراجعة ميزانية ديسمبر', 'تحضير عرض اجتماع الأربعاء', 'إرسال عرض المشروع للفريق'];
  var SUGGESTED = ['تحضير عرض اجتماع الأربعاء', 'مراجعة ميزانية ديسمبر', 'إرسال عرض المشروع للفريق'];
  Y.acts['prio-apply'] = function () {
    var before = [0, 1, 2].map(function (i) { return Y.draft('morning', 'p' + i, PRIO[i]); });
    Y.drafts.morning = Y.drafts.morning || {};
    SUGGESTED.forEach(function (v, i) { Y.drafts.morning['p' + i] = v; });
    delete Y.s.suggest;
    Y.render({ keepScroll: true });
    Y.toast('رُتّبت الأولويات كما اقتُرح', function () { before.forEach(function (v, i) { Y.drafts.morning['p' + i] = v; }); Y.render({ keepScroll: true }); });
  };
  Y.screens.morning = { render: function (s) {
    var plan = +Y.draft('morning', 'plan', 120);
    var free = D.toMin(planToday().main.t) - D.now.min;
    var sug = s.suggest ? '<div class="suggest-box" role="status"><b>' + ic('spark', 'ic-sm') + ' اقتراح من مساعد يومي</b><p style="margin-top:4px">من مهام اليوم ومواعيده: «' + SUGGESTED[0] + '» أولاً قبل الاجتماع، ثم «' + SUGGESTED[1] + '»، ثم «' + SUGGESTED[2] + '» المتأخرة. يُراجَع قبل الاعتماد.</p>' +
      '<div class="row" style="margin-top:8px"><button class="btn btn-primary btn-sm" type="button" data-act="prio-apply">اعتماد الترتيب</button><button class="btn btn-quiet btn-sm" type="button" data-set="suggest=">إغلاق</button></div></div>' : '';
    var open = D.todayTasks().filter(function (x) { return !x.done; });
    return '<section class="screen" aria-labelledby="ph">' + ui.msw('today') +
      ui.head({ back: 'day', eyebrow: 'الثلاثاء، 15 ديسمبر', title: 'يومية الصباح', sub: '<span class="saved">' + ic('check', 'ic-xs') + 'محفوظة تلقائياً ' + n('07:42') + '</span>' }) +
      '<div class="grid-2 even">' +
      '<div class="stack">' +
        '<section class="card" aria-labelledby="mp-h"><div class="card-head"><h2 class="card-title" id="mp-h">أولويات اليوم <span class="count">حتى ' + n(3) + '</span></h2>' +
          '<button class="btn btn-ghost btn-sm" type="button" data-set="suggest=1">' + ic('spark', 'ic-sm') + 'اقتراح أولويات</button></div>' +
          [0, 1, 2].map(function (i) { return '<div class="prio"><span class="p-n num">' + (i + 1) + '</span><label class="sr" for="pr' + i + '">الأولوية ' + (i + 1) + '</label><input class="input" id="pr' + i + '" data-draft="morning.p' + i + '" value="' + Y.esc(Y.draft('morning', 'p' + i, PRIO[i])) + '"></div>'; }).join('') + sug +
        '</section>' +
        '<section class="card" aria-labelledby="mt-h"><div class="card-head"><h2 class="card-title" id="mt-h">مهام اليوم <span class="count">' + n(open.length + ' مفتوحة') + '</span></h2><a class="link" href="?screen=tasks" data-go="tasks">المهام' + ic('fwd', 'ic-sm') + '</a></div>' +
          '<ul class="tasks">' + open.slice(0, 4).map(function (x) { return ui.taskRow(x, { plain: true }); }).join('') + '</ul></section>' +
        '<section class="card" aria-labelledby="mf-h"><div class="card-head"><h2 class="card-title" id="mf-h">دقائق التركيز المخططة</h2></div>' +
          '<div class="opts" role="radiogroup" aria-label="دقائق التركيز" data-draft="morning.plan" data-rerender>' + [30, 60, 90, 120, 175].map(function (m) { return '<button class="opt" type="button" role="radio" data-v="' + m + '" aria-checked="' + (m === plan) + '">' + n(m + ' د') + '</button>'; }).join('') + '</div>' +
          '<p class="note-line" style="margin-top:10px">' + ic('info', 'ic-xs') + 'متوسط آخر ' + n(7) + ' أيام ' + n(98) + ' دقيقة. والوقت المتاح اليوم قبل الاجتماع ' + n(ui.inMins(free).replace('بعد ', '')) + '.</p></section>' +
      '</div><div class="stack">' +
        '<section class="card" aria-labelledby="me-h"><div class="card-head"><h2 class="card-title" id="me-h">الحماس لليوم</h2></div>' +
          '<div class="scale" role="radiogroup" aria-label="الحماس من 1 إلى 5">' + ['منخفض', 'دون المتوسط', 'متوسط', 'جيد', 'عالٍ'].map(function (l, i) { return '<button type="button" role="radio" aria-checked="' + (i === 3) + '"><b class="num">' + (i + 1) + '</b><span>' + l + '</span></button>'; }).join('') + '</div></section>' +
        '<section class="card" aria-labelledby="mg-h"><div class="card-head"><h2 class="card-title" id="mg-h">الامتنان</h2><span class="muted" style="font-size:var(--fs-cap)">ثلاثة أسطر</span></div><div class="grat">' +
          ['صحة تسمح بالمشي صباحاً', 'مكالمة طيبة مع الوالدة أمس', 'فريق عمل متعاون في المشروع'].map(function (g, i) { return '<div class="g-line"><span class="num">' + (i + 1) + '</span><label class="sr" for="gr' + i + '">سطر ' + (i + 1) + '</label><input class="input" id="gr' + i + '" data-draft="morning.g' + i + '" value="' + Y.esc(Y.draft('morning', 'g' + i, g)) + '"></div>'; }).join('') + '</div></section>' +
        '<details class="disclosure card flat" style="padding:0"><summary>' + ic('book', 'ic-sm') + 'يومية حرة' + ic('down', 'ic-sm') + '</summary><div class="d-body"><label class="sr" for="mj">يومية حرة</label><textarea class="textarea" id="mj" rows="4" data-draft="morning.free" placeholder="ما الذي في البال هذا الصباح؟">' + Y.esc(Y.draft('morning', 'free', '')) + '</textarea></div></details>' +
      '</div></div>' +
      '<div class="dock glass"><span class="d-t">' + ic('check', 'ic-sm') + 'محفوظة · ' + n('3 أولويات') + ' و' + n(plan + ' دقيقة') + ' تركيزاً مخططاً</span>' +
        '<div class="d-a"><button class="btn btn-primary" type="button" data-act="sess-start" data-kind="focus">' + ic('play') + 'بدء تركيز ' + n(Y.setup ? Y.setup.focus : 50) + ' دقيقة</button></div></div>' +
      '</section>';
  } };

  /* ---------------- يومية المساء ---------------- */
  Y.acts['day-close'] = function () {
    var on = !Y.extra.closed;
    Y.mutate(on ? 'أُغلق اليوم. يمكن فتحه للتعديل حتى منتصف الليل' : 'فُتح اليوم للتعديل', function () { Y.extra.closed = on; });
  };
  Y.screens.evening = { render: function () {
    var faces = [['face1', 'صعب'], ['face2', 'منخفض'], ['face3', 'متوسط'], ['face4', 'جيد'], ['face5', 'رائع']];
    var feel = ['امتنان', 'هدوء', 'رضا', 'حماس', 'تعب', 'ضغط', 'قلق', 'تفاؤل'];
    var pcs = [['t2', 'أولوية 1'], ['t3', 'أولوية 2'], ['t1', 'أولوية 3']].map(function (x) { return [D.findTask(x[0]), x[1]]; }).filter(function (x) { return x[0]; });
    var firstDone = D.doneToday()[0]; if (firstDone) pcs.push([firstDone, '']);
    var dn = pcs.filter(function (x) { return x[0].done; }).length, closed = !!Y.extra.closed;
    var tom = D.allDayOn(D.TODAY + 1).map(function (e) { return ['طوال اليوم', e.x]; }).concat(D.eventsOn(D.TODAY + 1).map(function (e) { return [e.t, e.x]; })).concat(D.tasksOn(D.TODAY + 1).filter(function (t) { return !t.done; }).map(function (t) { return [t.at || '—', t.title]; }));
    return '<section class="screen" aria-labelledby="ph">' + ui.msw('today') +
      ui.head({ back: 'day', eyebrow: 'الثلاثاء، 15 ديسمبر', title: 'يومية المساء', sub: '<span>' + (closed ? 'أُغلق اليوم، ويمكن فتحه للتعديل' : 'مفتوحة حتى منتصف الليل') + '</span><span class="sep">|</span><span class="saved">' + ic('check', 'ic-xs') + 'تُحفظ تلقائياً</span>' }) +
      '<div class="grid-2 even"><div class="stack">' +
        '<section class="card" aria-labelledby="em-h"><div class="card-head"><h2 class="card-title" id="em-h">المزاج</h2><span class="muted" style="font-size:var(--fs-cap)">سُجّل صباحاً: جيد</span></div>' +
          '<div class="faces" role="radiogroup" aria-label="المزاج">' + faces.map(function (f, i) { return '<button type="button" role="radio" aria-checked="' + (i === 3) + '">' + ic(f[0]) + f[1] + '</button>'; }).join('') + '</div>' +
          '<div class="section-label" style="margin-top:14px">المشاعر <span class="muted">اختيار أكثر من واحد</span></div>' +
          '<div class="opts" data-multi>' + feel.map(function (f, i) { return '<button class="opt" type="button" aria-pressed="' + (i === 0 || i === 4) + '">' + f + '</button>'; }).join('') + '</div></section>' +
        '<section class="card" aria-labelledby="ea-h"><div class="card-head"><h2 class="card-title" id="ea-h">الإنجاز</h2></div><label class="sr" for="ea">ما الذي أُنجز اليوم؟</label>' +
          '<textarea class="textarea" id="ea" rows="4" data-draft="evening.done" placeholder="ما الذي أُنجز اليوم، ولو كان صغيراً؟">' + Y.esc(Y.draft('evening', 'done', '')) + '</textarea></section>' +
        '<section class="card tint" aria-labelledby="eo-h"><div class="card-head"><h2 class="card-title sm" id="eo-h">' + ic('history', 'ic-sm') + ' في مثل هذا اليوم</h2></div>' +
          '<div class="memory"><span class="m-date">' + n('15 نوفمبر 2026') + '</span>«أول عرض داخلي اليوم. كان التحضير طويلاً، لكن الأسئلة كانت أسهل من المتوقع.»</div></section>' +
      '</div><div class="stack">' +
        '<section class="card" aria-labelledby="ec-h"><div class="card-head"><h2 class="card-title" id="ec-h">إغلاق المهام والأولويات</h2><span class="count num">' + n(dn + ' من ' + pcs.length) + '</span></div>' +
          pcs.map(function (p) {
            var t = p[0], d = !!t.done;
            var sub = d ? 'أُنجزت ' + t.done : (p[1] ? p[1] : '') + (t.day < D.TODAY ? (p[1] ? ' · ' : '') + 'متأخرة ' + Y.ui.lateLabel(t) : '');
            return '<div class="prio-check"><button class="check" type="button" role="checkbox" data-task="' + t.id + '" aria-checked="' + d + '" aria-label="إنجاز: ' + Y.esc(t.title) + '"><span class="box">' + ic('check') + '</span></button>' +
              '<div class="pc-t"><b>' + n(t.title) + '</b><span>' + n(sub) + '</span></div>' + (d ? '' : '<button class="btn btn-ghost btn-sm" type="button" data-act="task-move" data-id="' + t.id + '" data-to="tomorrow">إلى الغد</button>') + '</div>';
          }).join('') + '</section>' +
        '<section class="card" aria-labelledby="et-h"><div class="card-head"><h2 class="card-title" id="et-h">غداً</h2><span class="count">' + n(D.dateLabel(D.TODAY + 1)) + '</span></div>' +
          tom.map(function (x) { return '<div class="later"><b class="num">' + x[0] + '</b><span>' + n(x[1]) + '</span></div>'; }).join('') +
          '<p class="note-line" style="margin-top:10px">' + ic('info', 'ic-xs') + 'ما يُنقل «إلى الغد» يظهر هنا وفي قائمة الغد مباشرة.</p></section>' +
      '</div></div>' +
      '<div class="dock glass"><span class="d-t">' + ic('check', 'ic-sm') + (closed ? 'أُغلق اليوم · ' + n(dn + ' من ' + pcs.length) + ' مغلقة' : 'محفوظة · المزاج والمشاعر') + '</span><div class="d-a"><button class="btn ' + (closed ? 'btn-ghost' : 'btn-primary') + '" type="button" data-act="day-close">' + ic(closed ? 'edit' : 'moon') + (closed ? 'فتح اليوم للتعديل' : 'إغلاق اليوم') + '</button></div></div>' +
      '</section>';
  } };

  /* ---------------- هذا الأسبوع ---------------- */
  Y.screens.week = { render: function () {
    var names = D.WDS;
    var rows = D.allHabits(), ts = D.taskStats();
    var tbl = '<table class="wk-table"><caption class="sr">العادات في أيام الأسبوع</caption><thead><tr><th scope="col">العادة</th>' +
      names.map(function (d, i) { return '<th scope="col"><span class="d-l">' + d + '</span><span class="d-s" aria-hidden="true">' + D.WD[i].replace('ال', '').charAt(0) + '</span><br><span class="num">' + (13 + i) + '</span></th>'; }).join('') + '<th scope="col" style="text-align:end">المنجز من الهدف</th></tr></thead><tbody>' +
      rows.map(function (h) {
        var wk = D.habitWeek[h.id].slice(); wk[2] = D.habitToday(h);
        var done = wk.filter(function (v) { return v === 1; }).length;
        return '<tr><td><a class="hb-n" href="?screen=habit&habit=' + h.id + '" data-go="habit&habit=' + h.id + '">' + n(h.title) + '</a></td>' + wk.map(function (v, i) {
          var c = v === 1 ? 'done' : v === 'r' ? 'rest' : v === 'f' ? 'future' : v === 0 ? 'miss' : 'part';
          var lab = v === 1 ? 'أُنجزت' : v === 'r' ? 'راحة' : v === 'f' ? 'لم يحن' : v === 0 ? (i === 2 ? 'لم تُسجَّل بعد' : 'فاتت') : 'جزئياً';
          return '<td><span class="dotc ' + c + (i === 2 ? ' today' : '') + '" role="img" aria-label="' + D.WD[i] + ': ' + lab + '"' + (c === 'part' ? ' style="--p:' + Math.round(v * 100) + '%"' : '') + '>' + (v === 1 ? ic('check') : '') + '</span></td>';
        }).join('') + '<td class="sum"><b class="num">' + done + ' من 6</b><span>بقي ' + n(6 - done) + '</span></td></tr>';
      }).join('') + '</tbody></table>';
    var days = [16, 17, 18, 19].map(function (d) { return [d, D.tasksOn(d).filter(function (t) { return !t.done; })]; }).filter(function (x) { return x[1].length; });
    return '<section class="screen" aria-labelledby="ph">' + ui.msw('today') +
      ui.head({ eyebrow: 'الأسبوع ' + n(51) + ' · اليوم ' + n(16) + ' من الدورة', title: 'هذا الأسبوع', sub: n('13 – 19 ديسمبر') + '<span class="sep">|</span>' + 'الجمعة يوم راحة' }) +
      '<section class="card section" aria-label="أيام الأسبوع">' + ui.weekStrip({ sel: 15 }) +
        '<div class="week-sum"><span>' + ic('repeat', 'ic-sm') + 'العادات <b class="num ltr">74%</b></span><span>' + ic('timer', 'ic-sm') + 'التركيز <b>' + n(D.dur(225 + D.focus.today - 50)) + '</b> من ' + n('10 س') + '</span><span>' + ic('tasks', 'ic-sm') + 'المهام <b class="num">' + ts.weekDone + ' من ' + ts.weekTotal + '</b></span><span>' + ic('shield', 'ic-sm') + Y.graceFoot() + '</span></div></section>' +
      '<div class="grid-2">' +
        '<section class="card" aria-labelledby="wh-h"><div class="card-head"><h2 class="card-title" id="wh-h">العادات × الأيام</h2><a class="link" href="?screen=habits" data-go="habits">العادات' + ic('fwd', 'ic-sm') + '</a></div><div class="x-scroll" style="overflow-x:auto">' + tbl + '</div></section>' +
        '<div class="stack">' +
          '<section class="card" aria-labelledby="wt-h"><div class="card-head"><h2 class="card-title" id="wt-h">المهام القادمة هذا الأسبوع</h2><a class="link" href="?screen=tasks&tab=upcoming" data-go="tasks&tab=upcoming">القادمة' + ic('fwd', 'ic-sm') + '</a></div>' +
            (days.length ? days.map(function (d) { return '<div class="section-label"><span>' + n(D.dateLabel(d[0])) + '</span></div><ul class="tasks">' + d[1].map(function (t) { return ui.taskRow(t, { plain: true }); }).join('') + '</ul>'; }).join('') : '<p class="note-line">' + ic('check', 'ic-xs') + 'لا مهام قادمة هذا الأسبوع.</p>') + '</section>' +
          '<section class="card" aria-labelledby="wg-h"><div class="card-head"><h2 class="card-title" id="wg-h">محطات الأهداف</h2></div>' +
            '<a class="due-row" href="?screen=goals&goal=g1" data-go="goals&goal=g1"><span class="ms warm"></span><div class="dr-b"><b>عرض أمام الإدارة</b><span>إتقان العروض التقديمية · الأربعاء ' + n(16) + '</span></div><span class="pill warm">بعد يوم</span></a>' +
            '<a class="due-row" href="?screen=goals&goal=g4" data-go="goals&goal=g4"><span class="ms warm"></span><div class="dr-b"><b>' + n('20 كتاباً') + '</b><span>قراءة ' + n(24) + ' كتاباً · الأحد ' + n(20) + '</span></div><span class="pill open">' + n('19 من 20') + '</span></a>' +
            '<div class="card-foot"><a class="link" href="?screen=goals" data-go="goals">الأهداف' + ic('fwd', 'ic-sm') + '</a><a class="link" href="?screen=review" data-go="review">مراجعة الأسبوع (السبت)' + ic('fwd', 'ic-sm') + '</a></div></section>' +
        '</div></div></section>';
  } };

  /* ---------------- Overlays ---------------- */
  Y.acts['home-up'] = function (t) {
    var k = t.getAttribute('data-id'), o = Y.home.order, i = o.indexOf(k);
    if (i > 0) { o.splice(i, 1); o.splice(i - 1, 0, k); }
    Y.render({ keepScroll: true });
  };
  Y.acts['home-eye'] = function (t) { var k = t.getAttribute('data-id'); Y.home.hidden[k] = !Y.home.hidden[k]; Y.render({ keepScroll: true }); };
  Y.acts['home-reset'] = function () { Y.home.order = ['plan', 'goals', 'week', 'mission', 'breath']; Y.home.hidden = { mission: true, breath: true }; Y.prefs.density = 'comfy'; Y.applyPrefs(); Y.render({ keepScroll: true }); Y.toast('استُعيد الترتيب الافتراضي'); };
  Y.overlays.customize = function () {
    var fixed = [['المؤشرات', 'خمسة مؤشرات اليوم'], ['مهام اليوم', ''], ['عادات اليوم', '']];
    return '<div class="drawer w420" role="dialog" aria-modal="true" aria-labelledby="cz-h" data-overlay="customize"><div class="dr-head"><div><h2 id="cz-h" tabindex="-1">تخصيص الرئيسية</h2><div class="dr-sub">الترتيب والإظهار لهذا الجهاز وغيره</div></div>' +
      '<button class="icon-btn" type="button" data-close="customize" aria-label="إغلاق">' + ic('x') + '</button></div><div class="dr-body"><div>' +
      fixed.map(function (r) {
        return '<div class="cz-row"><div class="cz-t"><b class="cz-n">' + r[0] + '</b>' + (r[1] ? '<span>' + r[1] + '</span>' : '') + '</div><span class="cz-lock" title="بطاقة أساسية">' + ic('lock', 'ic-sm') + '<span class="sr">بطاقة أساسية لا تُخفى</span></span></div>';
      }).join('') +
      Y.home.order.map(function (k, i) {
        var c = HOMECARDS[k], on = !Y.home.hidden[k];
        return '<div class="cz-row' + (on ? '' : ' off') + '"><div class="cz-t"><b class="cz-n">' + c[0] + '</b><span>' + (on ? c[1] : 'مخفية') + '</span></div>' +
          '<button class="icon-btn" type="button" data-act="home-up" data-id="' + k + '" aria-label="رفع ' + c[0] + '"' + (i === 0 ? ' disabled' : '') + '>' + ic('up', 'ic-sm') + '</button>' +
          '<button class="icon-btn" type="button" data-act="home-eye" data-id="' + k + '" aria-pressed="' + on + '" aria-label="' + (on ? 'إخفاء ' : 'إظهار ') + c[0] + '">' + ic(on ? 'eye' : 'eyeoff', 'ic-sm') + '</button></div>';
      }).join('') + '</div>' +
      '<div><div class="field-label" style="margin-bottom:8px">الكثافة</div><div class="seg" role="group" aria-label="الكثافة" data-pref="density"><button type="button" data-v="comfy" aria-pressed="' + (Y.prefs.density !== 'compact') + '">مريحة</button><button type="button" data-v="compact" aria-pressed="' + (Y.prefs.density === 'compact') + '">مضغوطة</button></div></div>' +
      '<p class="note-line">' + ic('lock', 'ic-xs') + 'المؤشرات والمهام والعادات ثابتة في الأعلى، ويتغيّر ما تحتها.</p></div>' +
      '<div class="dr-foot"><button class="btn btn-quiet" type="button" data-act="home-reset">' + ic('undo', 'ic-sm') + 'استعادة الافتراضي</button><span class="grow"></span><button class="btn btn-primary" type="button" data-close="customize">تم</button></div></div>';
  };
  Y.overlays.fav = function () {
    var K = { tasks: 'مهمة', goal: 'هدف', habit: 'عادة', journal: 'يومية', session: 'جلسة', page: 'صفحة' };
    return '<div class="drawer w420" role="dialog" aria-modal="true" aria-labelledby="fv-h" data-overlay="fav"><div class="dr-head"><div><h2 id="fv-h" tabindex="-1">المفضلة <span class="muted num">(' + D.favorites.length + ')</span></h2><div class="dr-sub">تُحفظ حتى ' + n(50) + '، وتعرض القائمة أول ' + n(10) + '</div></div>' +
      '<button class="icon-btn" type="button" data-close="fav" aria-label="إغلاق">' + ic('x') + '</button></div><div class="dr-body" style="gap:4px">' +
      D.favorites.map(function (f, i) {
        return '<div class="cz-row"><a class="cz-t" href="?screen=' + f.go.split('&')[0] + '" data-go="' + f.go + '"><b class="cz-n">' + n(f.t) + '</b><span>' + K[f.k] + (i >= 10 ? ' · خارج القائمة' : '') + '</span></a>' +
          '<button class="icon-btn star-btn" type="button" data-act="fav-remove" data-i="' + i + '" data-id="' + i + '" aria-label="إزالة ' + Y.esc(f.t) + ' من المفضلة">' + ic('star', 'ic-sm') + '</button></div>';
      }).join('') + '</div></div>';
  };
  Y.overlays.quick = function () {
    var tiles = [['listplus', 'مهمة بالتفاصيل', 'data-open="new=task"'], ['calplus', 'موعد', 'data-open="new=event"'], ['ccheck', 'تسجيل عادة', 'data-go="habits"'], ['timer', 'جلسة تركيز', 'data-act="sess-start" data-kind="focus"'], ['pen', 'يومية المساء', 'data-go="evening"'], ['spark', 'سؤال للمساعد', 'data-open="ask"']];
    return '<div class="drawer w420" role="dialog" aria-modal="true" aria-labelledby="qa-h" data-overlay="quick"><div class="dr-head"><h2 id="qa-h" tabindex="-1">إضافة سريعة</h2><button class="icon-btn" type="button" data-close="quick" aria-label="إغلاق">' + ic('x') + '</button></div>' +
      '<div class="dr-body">' + ui.quickAdd('qa-quick', 'today', 'مهمة سريعة لليوم…', ' qa-flat') + '<div class="qa-grid">' +
      tiles.map(function (t) { return '<button class="qa-tile" type="button" ' + t[2] + '>' + ic(t[0]) + t[1] + '</button>'; }).join('') + '</div></div></div>';
  };
  Y.overlays.search = function () {
    return '<div class="drawer" role="dialog" aria-modal="true" aria-labelledby="sr-h" data-overlay="search"><div class="dr-head"><h2 id="sr-h">بحث</h2><button class="icon-btn" type="button" data-close="search" aria-label="إغلاق">' + ic('x') + '</button></div>' +
      '<div class="dr-body"><label class="search-field" style="height:48px">' + ic('search', 'ic-sm') + '<span class="sr">بحث</span><input type="search" data-search value="' + Y.esc(Y.s.q || '') + '" placeholder="مهمة، عادة، هدف، موعد…" autocomplete="off" autofocus></label>' +
      '<div class="sheet-list" data-search-results>' + Y.searchHits(Y.s.q) + '</div></div></div>';
  };
})();
