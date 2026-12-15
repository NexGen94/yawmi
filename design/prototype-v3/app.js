/* «يومي» V3-00 — shell, router, overlays and shared parts. Classic script (opens from disk, no modules, no fetch).
   The URL carries the screen and the open overlays, so every view can be captured without clicking. Records live in
   window.D (data.js); every change goes through Y.mutate, which saves a copy first so «تراجع» restores it. */
(function () {
  'use strict';
  var Y = window.Y = { screens: {}, ui: {}, acts: {}, overlays: {}, drafts: {}, pending: [], folds: {}, inits: [] };
  var doc = document.documentElement;

  /* ---------- State from the URL ---------- */
  var KEYS = ['screen', 'theme', 'ask', 'askq', 'askstate', 'state', 'controls', 'audit', 'mode', 'run', 'sess', 'view', 'new', 'task', 'customize',
    'fav', 'search', 'q', 'quick', 'newmenu', 'confirm', 'tab', 'section', 'suggest', 'method', 'motion', 'rail', 'step', 'goal', 'habit', 'day'];
  var STICKY = ['theme', 'state', 'controls', 'audit', 'rail', 'motion', 'ask', 'askstate'];
  var PAGEKEYS = ['mode', 'run', 'view', 'new', 'task', 'customize', 'fav', 'search', 'q', 'quick', 'newmenu', 'confirm', 'tab', 'section', 'suggest', 'method', 'step', 'goal', 'habit', 'day', 'askq'];
  /* Every URL value is checked before use: fixed words from a list, ids and numbers by pattern; anything else is dropped */
  var ID = /^[a-z0-9]{1,24}$/;
  var VALID = {
    theme: /^(light|dark)$/, ask: /^(0|1|open)$/, askq: /^(plan|late|week|goal|none)$/, askstate: /^(loading|error|unavailable)$/,
    state: /^(empty|loading|error|offline)$/, controls: /^(0|1|open)$/, audit: /^1$/, mode: /^(focus|breath|meditate)$/,
    run: /^(focus|breath|meditate)$/, sess: /^min$/, view: /^(month|week|agenda|tree|roadmap|due)$/, 'new': /^(event|task)$/,
    task: ID, customize: /^1$/, fav: /^(1|all)$/, search: /^1$/, quick: /^1$/, newmenu: /^1$/, confirm: /^(account|history)$/,
    tab: /^(week|journal|mood|upcoming|nodate|done)$/, section: /^(me|remind|ai|device)$/, suggest: /^1$/, method: /^[a-z]{1,16}$/,
    motion: /^0$/, rail: /^1$/, step: /^after$/, goal: /^(g[0-9]{1,3}|none)$/, habit: /^h[0-9]{1,3}$/, day: /^[0-9]{1,2}$/
  };
  function parse(search) {
    var p = new URLSearchParams(search), o = {};
    KEYS.forEach(function (k) {
      var v = p.get(k);
      if (v === null || v === '') return;
      if (k === 'q') { o.q = v.slice(0, 80); return; } /* free text: always escaped where shown */
      if (k === 'screen' || (VALID[k] && VALID[k].test(v))) o[k] = v;
    });
    if (!o.screen || !Object.prototype.hasOwnProperty.call(Y.TITLES, o.screen)) o.screen = 'home';
    if (o.ask === 'open') o.ask = '1';
    if (o.ask && o.ask !== '1') o.ask = '0';
    return o;
  }
  var S;
  function buildUrl() {
    var q = new URLSearchParams();
    KEYS.forEach(function (k) { if (S[k] != null && S[k] !== '') q.set(k, S[k]); });
    return location.pathname + '?' + q.toString();
  }
  function syncUrl() { try { history.replaceState(null, '', buildUrl()); } catch (e) { /* some engines refuse on file:// */ } }

  /* ---------- Small helpers ---------- */
  var ic = Y.ic = function (n, cls) { return '<svg class="ic' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><use href="#i-' + n + '"/></svg>'; };
  /* Grace days per month come from Settings (D-157 default 2); one was used on the 14th in this sample */
  /* Scroll the window only (scrollIntoView also moves the app shell), leaving room for the sticky top bar */
  Y.scrollToEl = function (el, center) {
    var bar = document.getElementById('topbar'), mh = document.getElementById('mheader');
    var top = Math.max(bar ? bar.getBoundingClientRect().bottom : 0, mh ? mh.getBoundingClientRect().bottom : 0, 0);
    var r = el.getBoundingClientRect(), y = window.scrollY + r.top - top - 16;
    if (center) y = window.scrollY + r.top - (window.innerHeight - r.height) / 2;
    window.scrollTo(0, Math.max(0, y));
  };
  /* Arabic count agreement for minutes: 1 دقيقة واحدة, 2 دقيقتان, 3-10 دقائق, otherwise دقيقة */
  Y.minsLabel = function (m) { return m === 1 ? 'دقيقة واحدة' : m === 2 ? 'دقيقتان' : m >= 3 && m <= 10 ? m + ' دقائق' : m + ' دقيقة'; };
  Y.graceN = function () { var g = Y.prefs && Y.prefs.grace; return g === 0 || g === 1 ? g : 2; };
  Y.graceLabel = function () { return ['بلا أيام سماح', 'يوم واحد كل شهر', 'يومان كل شهر'][Y.graceN()]; };
  Y.graceFoot = function () { var g = Y.graceN(); return g === 0 ? 'أيام السماح مطفأة' : g === 1 ? 'استُعمل يوم السماح الوحيد هذا الشهر' : 'يوم سماح واحد متاح من ' + n(2) + ' هذا الشهر'; };
  Y.esc = function (t) { return String(t).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]; }); };
  /* Wrap runs of Latin digits, times and percentages so they stay isolated inside Arabic text */
  var n = Y.n = function (t) { return Y.esc(String(t)).replace(/(\d[\d,.:%·–\-+]*\d%?|\d%?)/g, '<span class="num">$1</span>'); };
  Y.ring = function (pct, icon, cls) {
    return '<div class="ring-wrap' + (cls ? ' ' + cls : '') + '"><svg class="ring" viewBox="0 0 52 52" aria-hidden="true"><circle class="trk" cx="26" cy="26" r="22"/>' +
      '<circle class="val" cx="26" cy="26" r="22" pathLength="100" stroke-dasharray="' + pct + ' 100"/></svg>' + (icon ? ic(icon) : '') + '</div>';
  };
  Y.attr = function (o) { var s = ''; for (var k in o) if (o[k] != null && o[k] !== false) s += ' ' + k + '="' + Y.esc(o[k]) + '"'; return s; };
  Y.phone = function () { return innerWidth < 640; };

  /* ---------- Navigation model ---------- */
  var NAV = [
    { label: 'يومي', items: [
      { s: 'home', t: 'الرئيسية', i: 'home' },
      { s: 'day', t: 'اليوم', i: 'sun', also: ['morning', 'evening'] },
      { s: 'week', t: 'هذا الأسبوع', i: 'week' },
      { s: 'calendar', t: 'التقويم', i: 'cal' }
    ]},
    { label: 'التقدّم', items: [
      { s: 'tasks', t: 'المهام', i: 'tasks', count: true },
      { s: 'habits', t: 'العادات', i: 'repeat', also: ['habit', 'achievements'] },
      { s: 'goals', t: 'الأهداف', i: 'target' },
      { s: 'review', t: 'المراجعة', i: 'chart' }
    ]},
    { label: '', items: [
      { s: 'sessions', t: 'الجلسات', i: 'timer' },
      { s: 'mission', t: 'رسالتي ورؤيتي', i: 'compass' }
    ]}
  ];
  var TABS = [
    { s: 'home', t: 'الرئيسية', i: 'home', on: ['home', 'settings', 'ask'] },
    { s: 'day', t: 'اليوم', i: 'sun', on: ['day', 'morning', 'evening', 'week', 'calendar'] },
    { s: 'habits', t: 'التقدّم', i: 'chart', on: ['tasks', 'habits', 'habit', 'achievements', 'goals', 'review', 'mission'] },
    { s: 'sessions', t: 'الجلسات', i: 'timer', on: ['sessions'] }
  ];
  Y.TITLES = {
    home: 'الرئيسية', day: 'اليوم', morning: 'يومية الصباح', evening: 'يومية المساء', week: 'هذا الأسبوع', calendar: 'التقويم',
    tasks: 'المهام', habits: 'العادات', habit: 'العادة', achievements: 'إنجازاتي', goals: 'الأهداف', sessions: 'الجلسات',
    mission: 'رسالتي ورؤيتي', review: 'المراجعة', settings: 'الإعدادات', ask: 'مساعد يومي'
  };
  var PARENT = { morning: 'day', evening: 'day', habit: 'habits', achievements: 'habits' };
  function title(s) { if (s === 'habit') { var h = D.habit(S.habit || 'h4'); return h ? h.title : Y.TITLES.habit; } return Y.TITLES[s] || ''; }

  S = Y.s = parse(location.search + '&' + location.hash.replace(/^#/, ''));

  /* ---------- Shell: sidebar ---------- */
  function navItem(it) {
    var cur = S.screen === it.s || (it.also && it.also.indexOf(S.screen) > -1);
    var cnt = it.count ? D.taskStats().open : 0;
    return '<a class="nav-item" href="?screen=' + it.s + '" data-go="' + it.s + '"' + (cur ? ' aria-current="page"' : '') + ' title="' + it.t + '">' +
      ic(it.i) + '<span class="lbl">' + it.t + '</span>' + (cnt ? '<span class="nav-count num" aria-label="' + cnt + ' مفتوحة">' + cnt + '</span>' : '') + '</a>';
  }
  function sidebar() {
    var h = '<div class="sb-top"><a class="brand" href="?screen=home" data-go="home" aria-label="يومي، الرئيسية">' +
      '<svg class="mark" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><use href="#i-mark"/></svg>' +
      '<span class="brand-name">يومي</span></a>' +
      '<button class="icon-btn sb-collapse" type="button" data-act="collapse" aria-label="طيّ القائمة" title="طيّ القائمة">' + ic('panel') + '</button>' +
      '<button class="icon-btn sb-expand" type="button" data-act="collapse" aria-label="فتح القائمة" title="فتح القائمة">' + ic('panel', 'flip') + '</button></div>';
    h += '<nav class="sb-nav" aria-label="الوجهات">';
    NAV.forEach(function (g, gi) {
      if (gi === 2) h += '<div class="sb-sep" role="separator"></div>';
      h += '<div class="sb-group">' + (g.label ? '<div class="sb-label">' + g.label + '</div>' : '') + g.items.map(navItem).join('') + '</div>';
    });
    h += '</nav>';
    var fav = D.favorites;
    h += '<section class="sb-fav" aria-labelledby="fav-h"><div class="fav-head"><span class="sb-label" id="fav-h">' + ic('star', 'ic-xs') + 'المفضلة</span>' +
      (fav.length > 10 ? '<button class="fav-all" type="button" data-open="fav">عرض الكل (' + n(fav.length) + ')</button>' : '') + '</div><div class="fav-list">' +
      fav.slice(0, 10).map(function (f) {
        return '<a class="nav-item fav-item" href="?screen=' + Y.esc(f.go.split('&')[0]) + '" data-go="' + Y.esc(f.go) + '" title="' + Y.esc(f.t) + '">' + ic(f.icon, 'ic-sm kind') + '<span class="lbl">' + n(f.t) + '</span></a>';
      }).join('') + '</div></section>';
    var off = S.state === 'offline';
    h += '<div class="sb-foot">' + navItem({ s: 'settings', t: 'الإعدادات', i: 'settings' }) +
      '<div class="conn"><span class="dot" aria-hidden="true"></span><span class="conn-text">' + (off ? 'بلا اتصال · ' + (Y.pending.length ? n(Y.pending.length) + ' بانتظار الإرسال' : 'كل شيء على الجهاز') : 'متصل · كل شيء محفوظ') + '</span></div></div>';
    document.getElementById('sidebar').innerHTML = h;
  }

  /* ---------- Search over the local records ---------- */
  Y.searchHits = function (q) {
    q = String(q || '').trim();
    if (!q) return '<div class="pop-foot">بحث في المهام والعادات والأهداف والتقويم</div>';
    var hit = function (s) { return String(s).indexOf(q) > -1; };
    var mark = function (s) { var i = String(s).indexOf(q); return i < 0 ? n(s) : n(s.slice(0, i)) + '<mark>' + n(q) + '</mark>' + n(s.slice(i + q.length)); };
    var r = function (icon, t, m, go) { return '<button class="pop-item" type="button" data-go="' + go + '">' + ic(icon) + '<span class="pi-t">' + mark(t) + '</span><span class="pi-m">' + n(m) + '</span></button>'; };
    var groups = [
      ['المهام', D.tasks.filter(function (t) { return hit(t.title); }).slice(0, 4).map(function (t) {
        return r('square', t.title, t.done ? 'منجزة' : t.day == null ? 'بلا موعد' : t.day < D.TODAY ? 'متأخرة' : D.dayName(t.day), 'tasks&task=' + t.id); })],
      ['العادات', D.allHabits().filter(function (h) { return hit(h.title); }).slice(0, 3).map(function (h) { return r('repeat', h.title, h.group, 'habit&habit=' + h.id); })],
      ['الأهداف', D.goals.filter(function (g) { return hit(g.title); }).slice(0, 3).map(function (g) { return r('target', g.title, g.p + '%', 'goals&goal=' + g.id); })],
      ['التقويم', D.events.filter(function (e) { return hit(e.x) && e.day >= D.TODAY; }).slice(0, 3).map(function (e) { return r('cal', e.x, D.dateLabel(e.day) + ' · ' + (e.allday ? 'طوال اليوم' : e.t), 'calendar&day=' + e.day); })]
    ].filter(function (g) { return g[1].length; });
    if (!groups.length) return '<div class="pop-empty" role="status"><b>لا نتائج لـ«' + Y.esc(q) + '»</b><span>البحث في المهام والعادات والأهداف والتقويم القادم.</span>' +
      '<button class="btn btn-ghost btn-sm" type="button" data-act="new-task-from" data-title="' + Y.esc(q) + '">' + ic('plus', 'ic-sm') + 'مهمة جديدة بهذا العنوان</button></div>';
    return groups.map(function (g) { return '<div class="pop-group">' + g[0] + '</div>' + g[1].join(''); }).join('');
  };

  /* ---------- Shell: top bar (desktop) and mobile header ---------- */
  function crumbs() {
    var par = PARENT[S.screen];
    var h = '<nav class="crumbs" aria-label="المسار"><a href="?screen=home" data-go="home">يومي</a>' + ic('fwd', 'ic-xs');
    if (par) h += '<a href="?screen=' + par + '" data-go="' + par + '">' + Y.TITLES[par] + '</a>' + ic('fwd', 'ic-xs');
    return h + '<span aria-current="page">' + n(title(S.screen)) + '</span></nav>';
  }
  function newMenu() {
    return '<div class="pop pop-end" role="menu" aria-label="جديد" data-overlay="newmenu">' +
      '<button class="pop-item" role="menuitem" type="button" data-open="new=task">' + ic('listplus') + '<span class="pi-t">مهمة</span></button>' +
      '<button class="pop-item" role="menuitem" type="button" data-open="new=event">' + ic('calplus') + '<span class="pi-t">موعد</span></button>' +
      '<button class="pop-item" role="menuitem" type="button" data-go="habits">' + ic('ccheck') + '<span class="pi-t">تسجيل عادة</span></button></div>';
  }
  function topbar() {
    var askOpen = S.ask === '1';
    var showPop = S.search && S.q && !Y.phone();
    var h = crumbs() +
      '<div class="search"><label class="search-field">' + ic('search', 'ic-sm') + '<span class="sr">بحث</span>' +
      '<input type="search" placeholder="بحث في المهام والعادات والأهداف…" data-search value="' + Y.esc(S.q || '') + '" aria-expanded="' + (showPop ? 'true' : 'false') + '" aria-controls="search-pop" autocomplete="off"></label>' +
      (showPop ? '<div class="pop" id="search-pop" role="region" aria-label="نتائج البحث" data-overlay="search"><div data-search-results>' + Y.searchHits(S.q) + '</div></div>' : '') + '</div>' +
      '<div class="tb-end"><span class="tb-sync">' + (S.state === 'offline' ? ic('wifioff', 'ic-sm') + 'بلا اتصال' : ic('cloud', 'ic-sm') + 'محفوظ قبل دقيقة') + '</span>' +
      '<div style="position:relative"><button class="btn btn-ghost" type="button" data-open="newmenu" aria-haspopup="menu" aria-expanded="' + (S.newmenu ? 'true' : 'false') + '">' + ic('plus') + 'جديد</button>' + (S.newmenu ? newMenu() : '') + '</div>' +
      '<button class="ask-pill" type="button" data-open="ask" aria-expanded="' + askOpen + '" aria-controls="assistant">' + ic('spark') + 'سؤال</button></div>';
    document.getElementById('topbar').innerHTML = h;
  }
  function mheader() {
    var t = title(S.screen) || 'يومي';
    var h = '<div class="m-title"><svg class="mark" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><use href="#i-mark"/></svg><span>' + n(t) + '</span></div>' +
      '<div class="m-capsule"><button class="icon-btn" type="button" data-open="search" aria-label="بحث">' + ic('search') + '</button>' +
      '<button class="icon-btn spark-btn" type="button" data-open="ask" aria-label="سؤال لمساعد يومي">' + ic('spark') + '</button>' +
      '<span class="dot" role="img" aria-label="' + (S.state === 'offline' ? 'بلا اتصال' : 'متصل') + '"></span>' +
      '<a class="icon-btn" href="?screen=settings" data-go="settings" aria-label="الإعدادات">' + ic('settings') + '</a></div>';
    document.getElementById('mheader').innerHTML = h;
  }
  function tabbar() {
    document.getElementById('tabbar').innerHTML = TABS.map(function (t) {
      var cur = t.on.indexOf(S.screen) > -1;
      return '<a class="tab" href="?screen=' + t.s + '" data-go="' + t.s + '"' + (cur ? ' aria-current="page"' : '') + '>' + ic(t.i) + '<span>' + t.t + '</span></a>';
    }).join('');
  }

  /* Mobile section switchers under «اليوم» and «التقدّم» */
  Y.ui.msw = function (group) {
    var sets = {
      today: [['day', 'اليوم'], ['week', 'هذا الأسبوع'], ['calendar', 'التقويم']],
      progress: [['habits', 'العادات'], ['tasks', 'المهام'], ['goals', 'الأهداف'], ['review', 'المراجعة']]
    };
    var cur = PARENT[S.screen] || S.screen;
    return '<nav class="msw" aria-label="أقسام"><div class="seg">' + sets[group].map(function (x) {
      return '<a href="?screen=' + x[0] + '" data-go="' + x[0] + '"' + (cur === x[0] ? ' aria-current="page"' : '') + '>' + x[1] + '</a>';
    }).join('') + '</div></nav>';
  };

  /* ---------- Shared parts ---------- */
  Y.ui.head = function (o) {
    return '<div class="page-head"><div>' +
      (o.back ? '<a class="back-link" href="?screen=' + o.back + '" data-go="' + o.back + '">' + ic('back') + Y.TITLES[o.back] + '</a>' : '') +
      (o.eyebrow ? '<p class="eyebrow">' + o.eyebrow + '</p>' : '') +
      '<h1 class="display' + (o.title === title(S.screen) ? ' ph-dup' : '') + '" id="ph">' + o.title + '</h1>' + (o.sub ? '<p class="ph-sub">' + o.sub + '</p>' : '') + (o.below || '') +
      '</div>' + (o.actions ? '<div class="ph-actions">' + o.actions + '</div>' : '') + '</div>';
  };
  Y.ui.lateLabel = function (t) { var d = D.TODAY - t.day; return d === 1 ? 'منذ أمس' : 'منذ ' + d + ' أيام'; };
  Y.ui.taskRow = function (t, o) {
    o = o || {};
    var done = !!t.done, meta = [];
    var inFocus = Y.sess && Y.sess.kind === 'focus' && Y.sess.task === t.id;
    if (!done && t.day != null && t.day < D.TODAY) meta.push('<span class="late-chip">' + ic('clock', 'ic-xs') + n(Y.ui.lateLabel(t)) + '</span>');
    if (inFocus && !o.plain) meta.push('<span>' + ic('timer', 'ic-xs') + 'في جلسة التركيز الآن</span>');
    if (o.date && t.day != null) meta.push('<span>' + ic('cal', 'ic-xs') + n(D.dateLabel(t.day)) + '</span>');
    if (t.at) meta.push('<span>' + ic('clock', 'ic-xs') + 'مجدولة ' + n(t.at) + '</span>');
    else if (!inFocus || o.plain) meta.push('<span>' + ic('hourglass', 'ic-xs') + n((t.dur || 15) + ' د') + '</span>');
    if (t.prio === 'high') meta.push('<span>' + ic('flag', 'ic-xs') + 'أولوية عالية</span>');
    if (t.rep) meta.push('<span>' + ic('repeat', 'ic-xs') + n(t.rep) + '</span>');
    if (t.alert) meta.push('<span>' + ic('bell', 'ic-xs') + n('قبل ' + t.alert) + '</span>');
    var g = t.goal && D.goal(t.goal);
    if (g) meta.push('<span class="goal-chip">' + ic('target', 'ic-xs') + n(g.short) + '</span>');
    if (done) meta = ['<span>أُنجزت ' + n(t.done) + '</span>'];
    return '<li class="task' + (done ? ' done' : '') + '">' +
      '<button class="check" type="button" role="checkbox" data-task="' + t.id + '" aria-checked="' + done + '" aria-label="إنجاز: ' + Y.esc(t.title) + '"><span class="box">' + ic('check') + '</span></button>' +
      '<button class="t-body" type="button" data-open="task=' + t.id + '"><span class="t-title">' + n(t.title) + '</span><span class="t-meta">' + meta.join('') + '</span></button>' +
      (o.today && !done ? '<div class="t-end"><button class="today-btn" type="button" data-act="task-move" data-id="' + t.id + '" data-to="today">إلى اليوم</button></div>' : '') + '</li>';
  };
  Y.ui.stepLabel = function (h) { return '<span class="num ltr">+' + h.step + '</span> ' + h.unit; };
  Y.ui.habitCount = function (h) { var f = function (x) { return h.fmt ? x.toLocaleString('en-US') : x; }; return f(h.v) + ' من ' + f(h.of); };
  function habitItem(h) {
    var action, prog;
    if (h.kind === 'count') {
      var pct = Math.min(100, Math.round(h.v / h.of * 100));
      prog = '<div class="h-prog"><span class="bar"><i style="--p:' + pct + '%"></i></span><span class="h-count num">' + Y.ui.habitCount(h) + '</span></div>';
      action = '<button class="step-btn" type="button" data-step="' + h.id + '" aria-label="إضافة ' + h.step + ' ' + h.unit + ' إلى ' + Y.esc(h.title) + '">' + Y.ui.stepLabel(h) + '</button>';
    } else {
      prog = '<div class="h-prog"><span class="h-count">' + (h.done ? 'أُنجزت' : n(h.sub || 'اليوم')) + '</span></div>';
      action = '<button class="check" type="button" role="checkbox" data-habit="' + h.id + '" aria-checked="' + !!h.done + '" aria-label="إنجاز: ' + Y.esc(h.title) + '"><span class="box">' + ic('check') + '</span></button>';
    }
    return '<li class="habit"><span class="h-ico">' + ic(h.icon) + '</span><a class="h-body" href="?screen=habit&habit=' + h.id + '" data-go="habit&habit=' + h.id + '"><div class="h-title">' + n(h.title) + '</div>' + prog + '</a>' + action + '</li>';
  }
  Y.ui.habitItem = habitItem;
  Y.ui.habitsCard = function (o) {
    o = o || {};
    var st = D.habitStats();
    var h = '<section class="card habits-card" aria-labelledby="hh-' + (o.id || 'x') + '"><div class="card-head"><h2 class="card-title" id="hh-' + (o.id || 'x') + '">عادات اليوم <span class="count">' + n(st.done + ' من ' + st.total) + '</span></h2>' +
      '<a class="link" href="?screen=habits" data-go="habits">كل العادات' + ic('fwd', 'ic-sm') + '</a></div>';
    D.habitGroups.forEach(function (g) {
      var dn = g.habits.filter(D.habitDone).length;
      var all = dn === g.habits.length;
      h += '<div class="h-group"><div class="h-group-head">' + (g.now ? '<span class="tag-now">الآن</span>' : '') + g.name +
        '<span class="muted">' + (all ? 'اكتملت ' : '') + n(dn + ' من ' + g.habits.length) + '</span></div>';
      if (all) h += '<div class="done-chips">' + g.habits.map(function (x) { return '<a class="done-chip" href="?screen=habit&habit=' + x.id + '" data-go="habit&habit=' + x.id + '">' + ic('check', 'ic-sm') + n(x.title) + '</a>'; }).join('') + '</div>';
      else h += '<ul class="habit-grid">' + g.habits.map(habitItem).join('') + '</ul>';
      h += '</div>';
    });
    if (o.foot !== false) h += '<div class="card-foot"><span class="h-count">' + ic('shield', 'ic-xs') + ' ' + Y.graceFoot() + '</span><a class="link" href="?screen=achievements" data-go="achievements">إنجازاتي' + ic('fwd', 'ic-sm') + '</a></div>';
    return h + '</section>';
  };
  Y.ui.weekStrip = function (o) {
    o = o || {};
    var tp = D.habitStats().pct;
    return '<ol class="week" aria-label="أيام هذا الأسبوع">' + D.week.map(function (d, i) {
      var p = d.today ? tp : d.p, nm = D.WD[i];
      var cls = 'wd' + (d.today ? ' today' : '') + (d.future ? ' future' : '') + (d.rest ? ' rest' : '') + (o.sel === d.d ? ' sel' : '');
      var label = (d.today ? 'اليوم ' : '') + nm + ' ' + d.d + (p != null ? '، العادات ' + p + '%' : '') + (d.ev ? '، ' + d.ev : '');
      return '<li class="' + cls + '" aria-label="' + label + '"' + (d.today ? ' aria-current="date"' : '') + '><span class="wd-name">' + (d.today ? 'اليوم' : nm) + '</span>' +
        '<span class="wd-num num">' + d.d + '</span><span class="vbar">' + (p != null ? '<i style="--p:' + p + '%"></i>' : '') + '</span>' +
        '<span class="wd-meta">' + (p != null ? '<span class="num ltr">' + p + '%</span>' : '—') + '</span>' +
        '<span class="wd-ev">' + (d.focus ? n(d.focus + ' د') : d.today ? n(D.focus.today + ' د') : d.rest ? ic('leaf', 'ic-xs') + d.ev : d.ev ? ic('cal', 'ic-xs') + d.ev : '') + '</span></li>';
    }).join('') + '</ol>';
  };
  Y.ui.offline = function () {
    if (S.state !== 'offline') return '';
    var k = Y.pending.length;
    return '<div class="banner offline" role="status">' + ic('wifioff') + '<span class="b-t"><b>بلا اتصال.</b> التعديلات تُحفظ على هذا الجهاز' +
      (k ? '، و' + n(k) + (k === 1 ? ' منها بانتظار' : ' منها بانتظار') + ' الإرسال عند عودة الاتصال.' : '، وتُرسل عند عودة الاتصال.') + '</span>' +
      '<button class="btn btn-ghost btn-sm" type="button" data-act="retry-sync">' + ic('refresh', 'ic-sm') + 'إعادة المحاولة</button></div>';
  };
  Y.ui.skeleton = function () {
    var card = function (rows) {
      var r = ''; for (var i = 0; i < rows; i++) r += '<div class="skel-row"><span class="skel skel-c"></span><div style="flex:1"><div class="skel skel-line" style="width:' + (55 + (i * 13) % 35) + '%"></div><div class="skel skel-line" style="width:30%;height:9px"></div></div></div>';
      return '<div class="card" aria-hidden="true"><div class="skel skel-line" style="width:40%;height:18px;margin-bottom:12px"></div>' + r + '</div>';
    };
    return '<div class="screen" aria-busy="true"><span class="sr">جارٍ التحميل</span><div class="page-head" aria-hidden="true"><div style="width:min(420px,70%)"><div class="skel skel-line" style="width:30%"></div><div class="skel skel-line" style="height:26px;width:70%"></div></div></div>' +
      '<div class="grid-2">' + card(5) + card(4) + '</div></div>';
  };
  /* A screen that failed to load: what happened, that nothing on this device was lost, and one way forward */
  Y.ui.error = function () {
    var t = title(S.screen);
    return '<section class="screen" aria-labelledby="ph"><h1 class="sr" id="ph">' + n(t) + '</h1><div class="card err-card" role="alert">' +
      '<span class="e-ico">' + ic('cloud', 'ic-xl') + '</span><h2>تعذّر تحميل «' + n(t) + '»</h2>' +
      '<p>انقطع الاتصال بالخادم أثناء التحميل. ما حُفظ على هذا الجهاز لم يُفقد، وتُرسل التعديلات عند عودة الاتصال.</p>' +
      '<div class="row"><button class="btn btn-primary" type="button" data-act="retry">' + ic('refresh') + 'إعادة المحاولة</button>' +
      (S.screen !== 'home' ? '<button class="btn btn-ghost" type="button" data-go="home">الرئيسية</button>' : '') + '</div></div></section>';
  };

  /* ---------- Changes to the records: copy first, apply, show, offer «تراجع» ---------- */
  function snapshot() { return JSON.stringify({ tasks: D.tasks, events: D.events, habitGroups: D.habitGroups, favorites: D.favorites, focus: D.focus, mind: D.mind, extra: Y.extra || {} }); }
  function restore(s) { s = JSON.parse(s); D.tasks = s.tasks; D.events = s.events; D.habitGroups = s.habitGroups; D.favorites = s.favorites; D.focus = s.focus; D.mind = s.mind; Y.extra = s.extra; }
  Y.extra = {};
  Y.mutate = function (label, fn, o) {
    o = o || {};
    var snap = snapshot(), queued = false;
    var res = fn();
    if (res === false) return false;
    if (S.state === 'offline') { Y.pending.push(label || 'تعديل'); queued = true; }
    Y.render({ keepScroll: true });
    if (o.after) o.after();
    if (label) Y.toast(label, o.noUndo ? null : function () {
      restore(snap);
      if (queued) Y.pending.pop();
      Y.render({ keepScroll: true });
      if (o.undone) o.undone();
    });
    return true;
  };

  /* ---------- Overlays: one stack, so painting, Esc, the focus trap and focus return all agree ---------- */
  var ORDER = ['newmenu', 'search', 'quick', 'new', 'task', 'customize', 'fav', 'confirm', 'run', 'ask'];
  var openers = {};
  Y.stack = [];
  function present(k) { return k === 'ask' ? (S.ask === '1' && S.screen !== 'ask') : !!S[k]; }
  function seedStack() { Y.stack = ORDER.filter(present); }
  function isModal(k) {
    if (k === 'newmenu') return false;
    if (k === 'search') return Y.phone();
    if (k === 'ask') return Y.phone();
    return true;
  }
  function topOpen() { Y.stack = Y.stack.filter(present); return Y.stack.length ? Y.stack[Y.stack.length - 1] : null; }
  Y.topOpen = topOpen;
  function layer() {
    Y.stack = Y.stack.filter(present);
    var top = topOpen(), h = '';
    var topModal = null;
    for (var i = Y.stack.length - 1; i >= 0; i--) if (isModal(Y.stack[i]) && paintsInLayer(Y.stack[i])) { topModal = Y.stack[i]; break; }
    Y.stack.forEach(function (k) {
      if (!paintsInLayer(k)) return;
      if (k === topModal) h += '<div class="scrim" data-close="' + k + '"></div>';
      h += k === 'ask' ? Y.overlays.ask() : (Y.overlays[k] ? Y.overlays[k](S[k]) : '');
    });
    document.getElementById('layer').innerHTML = h;
    doc.dataset.ask = S.ask === '1' ? 'open' : 'closed';
    return top;
  }
  function paintsInLayer(k) { return k !== 'newmenu' && !(k === 'search' && !Y.phone()); }
  Y.open = function (spec, opener) {
    var kv = spec.split('='), k = kv[0], v = kv[1] || '1';
    if (k === 'ask' && S.ask === '1' && !kv[1]) { Y.close('ask'); return; }
    if (k === 'newmenu' && S.newmenu) { Y.close('newmenu'); return; }
    var oe = opener || document.activeElement;
    /* an item of the «جديد» menu or of «إضافة سريعة» replaces it, so focus later returns to what opened that */
    ['newmenu', 'quick'].forEach(function (host) {
      if (host !== k && oe && oe.closest && oe.closest('[data-overlay="' + host + '"]')) {
        var back = openers[host]; delete S[host]; delete openers[host];
        Y.stack = Y.stack.filter(function (x) { return x !== host; });
        oe = back && back.el && document.body.contains(back.el) ? back.el : document.querySelector(host === 'newmenu' ? '[data-open="newmenu"]' : '#fab');
      }
    });
    openers[k] = { el: oe, key: focusKey(oe) };
    if (k !== 'newmenu') delete S.newmenu;
    if (k === 'ask') S.ask = '1'; else S[k] = v;
    Y.stack = Y.stack.filter(function (x) { return x !== k; }); Y.stack.push(k);
    Y.render({ keepScroll: true });
    Y.focusIn(k);
  };
  Y.focusIn = function (k) {
    var box = document.querySelector('[data-overlay="' + k + '"]');
    var f = box && (box.querySelector('[autofocus]') || box.querySelector('h2[tabindex]') || box.querySelector('[role="menuitem"], button, input, textarea, a'));
    if (k === 'search' && !Y.phone()) f = document.querySelector('[data-search]');
    if (f) f.focus({ preventScroll: true });
  };
  Y.close = function (k, o) {
    if (!k) return;
    delete S[k];
    if (k === 'ask') { S.ask = '0'; delete S.askq; }
    if (k === 'search') delete S.q;
    if (k === 'run') delete S.step;
    if (k === 'new') { delete Y.drafts['new:event']; delete Y.drafts['new:task']; }
    Y.stack = Y.stack.filter(function (x) { return x !== k; });
    Y.render({ keepScroll: true });
    if (o && o.noFocus) return;
    var op = openers[k]; delete openers[k];
    if (op && op.el && document.body.contains(op.el) && op.el.getClientRects().length) op.el.focus({ preventScroll: true });
    else if (!(op && refocus(op.key))) { var top = topOpen(); if (top) Y.focusIn(top); else document.getElementById('content').focus({ preventScroll: true }); }
  };

  /* ---------- Toasts: always above the lowest floating bar, dock or sheet footer ---------- */
  function liftToasts() {
    var box = document.getElementById('toasts'), b = 24;
    document.querySelectorAll('.dock, .dr-foot, .sess-bar, .tabbar, .fab, .as-foot, .im-actions').forEach(function (el) {
      if (!el.getClientRects().length) return;
      var r = el.getBoundingClientRect();
      if (r.top < innerHeight && r.bottom > innerHeight - 240) b = Math.max(b, Math.round(innerHeight - r.top + 12));
    });
    box.style.bottom = b + 'px';
  }
  Y.toast = function (msg, undo) {
    var box = document.getElementById('toasts');
    if (undo) box.querySelectorAll('.toast.has-undo').forEach(function (x) { x.remove(); }); /* only the latest change can be undone */
    var t = document.createElement('div');
    t.className = 'toast' + (undo ? ' has-undo' : '');
    t.innerHTML = '<span>' + n(msg) + '</span>' + (undo ? '<button type="button">' + ic('undo', 'ic-sm') + 'تراجع</button>' : '');
    box.appendChild(t);
    liftToasts();
    var b = t.querySelector('button');
    if (b) b.addEventListener('click', function () { t.remove(); undo(); Y.toast('تم التراجع'); });
    setTimeout(function () { t.remove(); }, undo ? 6000 : 3600);
  };

  /* ---------- Sample controls ---------- */
  var GROUPS = [
    ['يومي', ['home', 'day', 'morning', 'evening', 'week', 'calendar']],
    ['التقدّم', ['tasks', 'habits', 'habit', 'achievements', 'goals', 'review']],
    ['الذات والجلسات', ['sessions', 'mission']],
    ['أخرى', ['settings', 'ask']]
  ];
  function sample() {
    var sel = '<label class="sr" for="s-screen">الشاشة</label><select id="s-screen" data-sample="screen">' + GROUPS.map(function (g) {
      return '<optgroup label="' + g[0] + '">' + g[1].map(function (s) { return '<option value="' + s + '"' + (S.screen === s ? ' selected' : '') + '>' + Y.TITLES[s] + '</option>'; }).join('') + '</optgroup>';
    }).join('') + '</select>';
    var seg = function (key, opts, cur) {
      return '<div class="s-seg" role="group">' + opts.map(function (o) { return '<button type="button" data-sample="' + key + '=' + o[0] + '" aria-pressed="' + (cur === o[0]) + '">' + o[1] + '</button>'; }).join('') + '</div>';
    };
    var pick = function (id, key, label, opts, cur) {
      return '<label class="sr" for="' + id + '">' + label + '</label><select id="' + id + '" data-sample="' + key + '">' +
        opts.map(function (o) { return '<option value="' + o[0] + '"' + ((cur || '') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>';
    };
    document.getElementById('sample').innerHTML = '<span class="s-tag">' + ic('grid', 'ic-xs') + 'عينة V3-00</span>' +
      '<div class="s-body">' + sel + seg('theme', [['light', 'فاتح'], ['dark', 'داكن']], S.theme === 'dark' ? 'dark' : 'light') +
      seg('ask', [['0', 'بلا مساعد'], ['1', 'المساعد']], S.ask === '1' ? '1' : '0') +
      pick('s-askstate', 'askstate', 'حالة المساعد', [['', 'المساعد يعمل'], ['loading', 'المساعد: تحميل'], ['error', 'المساعد: خطأ'], ['unavailable', 'المساعد: غير متاح']], S.askstate) +
      pick('s-state', 'state', 'الحالة', [['', 'حالة عادية'], ['empty', 'فارغة'], ['loading', 'تحميل'], ['error', 'خطأ في التحميل'], ['offline', 'بلا اتصال']], S.state) +
      '<button class="s-x" type="button" data-sample="collapse" aria-label="طيّ أدوات العينة">' + ic('x', 'ic-sm') + '</button></div>' +
      '<button class="s-open" type="button" data-sample="expand">' + ic('sliders', 'ic-xs') + 'الأدوات</button>';
  }

  /* ---------- Text runs ----------
     A flex or grid box makes every text node and inline child its own item, so "20 <span class=num>د</span>"
     would be spaced by the gap. Keep each sentence one item: wrap consecutive text and inline nodes in a span. */
  var INLINE = '.num, b, mark, small, strong, em, bdi';
  Y.runs = function (root) {
    if (!root) return;
    root.querySelectorAll('*').forEach(function (el) {
      if (el.tagName === 'svg' || el.closest('svg')) return;
      var cs = getComputedStyle(el), d = cs.display;
      if (d.indexOf('flex') < 0 && d.indexOf('grid') < 0) return;
      /* a column box stacks its items on purpose (a number over its label): leave it to the markup */
      if (d.indexOf('flex') >= 0 && cs.flexDirection.indexOf('column') === 0) return;
      var hasText = false, hasInline = false;
      for (var c = el.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3 && /[^\s]/.test(c.nodeValue)) hasText = true;
        if (c.nodeType === 1 && c.matches(INLINE)) hasInline = true;
      }
      if (!hasText || !hasInline) return;
      var run = [];
      var flush = function () {
        if (run.some(function (x) { return x.nodeType === 1 || /[^\s]/.test(x.nodeValue); })) {
          var w = document.createElement('span');
          w.className = 'run';
          el.insertBefore(w, run[0]);
          run.forEach(function (x) { w.appendChild(x); });
        }
        run = [];
      };
      Array.prototype.slice.call(el.childNodes).forEach(function (c) {
        if (c.nodeType === 3 || (c.nodeType === 1 && c.matches(INLINE))) run.push(c); else flush();
      });
      flush();
    });
  };

  /* ---------- Focus that survives a re-render ---------- */
  var KEYATTR = ['data-go', 'data-open', 'data-close', 'data-set', 'data-act', 'data-sample', 'data-task', 'data-habit', 'data-step', 'data-overlay'];
  function focusKey(el) {
    if (!el || el === document.body || el === doc) return null;
    if (el.id) return '#' + el.id;
    var k = null;
    for (var i = 0; i < KEYATTR.length; i++) if (el.hasAttribute(KEYATTR[i])) { k = '[' + KEYATTR[i] + '="' + el.getAttribute(KEYATTR[i]).replace(/"/g, '\\"') + '"]'; break; }
    if (k && el.hasAttribute('data-id')) k += '[data-id="' + el.getAttribute('data-id') + '"]';
    if (k && el.hasAttribute('data-v')) k += '[data-v="' + el.getAttribute('data-v') + '"]';
    return k;
  }
  function refocus(key) {
    if (!key) return false;
    var el = null;
    try { el = document.querySelector(key); } catch (x) { }
    if (el && el.getClientRects().length) {
      if (el.tagName === 'H1' || el.tagName === 'H2') el.setAttribute('tabindex', '-1');
      el.focus({ preventScroll: true }); return document.activeElement === el;
    }
    return false;
  }
  Y.focusKey = focusKey; Y.refocus = refocus;

  /* ---------- Render ---------- */
  Y.render = function (o) {
    o = o || {};
    var fk = focusKey(document.activeElement);
    doc.dataset.theme = S.theme === 'dark' ? 'dark' : 'light';
    doc.dataset.state = S.state || 'normal';
    doc.dataset.screen = S.screen;
    var main = document.getElementById('content');
    var y = window.scrollY;
    var scr = Y.screens[S.screen] || Y.screens.home;
    sidebar(); topbar(); mheader(); tabbar();
    main.innerHTML = S.state === 'error' ? Y.ui.error() : (S.state === 'loading' && !scr.ownLoading) ? Y.ui.skeleton() : Y.ui.offline() + scr.render(S);
    if (scr.after && S.state !== 'error') scr.after(main, S);
    layer(); sample(); syncUrl();
    var sb = document.getElementById('sessbar');
    if (sb) sb.innerHTML = Y.ui.sessBar ? Y.ui.sessBar() : '';
    doc.classList.toggle('has-sess', !!(sb && sb.innerHTML));
    ['content', 'layer', 'sidebar', 'topbar', 'mheader', 'sessbar'].forEach(function (id) { Y.runs(document.getElementById(id)); });
    document.getElementById('fab').hidden = S.screen === 'ask' || !!S.run;
    document.title = title(S.screen) + ' · يومي · V3-00';
    if (o.keepScroll) window.scrollTo(0, y); else if (o.nav) window.scrollTo(0, 0);
    if (o.nav) focusHeading();
    else if (document.activeElement === document.body || !document.activeElement) refocus(fk);
    if (scr.post && S.state !== 'error') scr.post(main, S, o);
    if (document.getElementById('toasts').children.length) liftToasts();
    if (S.audit) setTimeout(Y.audit, 60);
  };
  Y.go = function (spec, o) {
    o = o || {};
    var parts = spec.split('&');
    if (S.screen === 'ask' && parts[0] !== 'ask') S.ask = '0'; /* leaving the expanded assistant closes it */
    PAGEKEYS.forEach(function (k) { if (k !== 'run' || !Y.sess) delete S[k]; });
    delete S.run; if (Y.sess) { Y.sess.min = true; S.sess = 'min'; }
    S.screen = parts[0];
    parts.slice(1).forEach(function (kv) { var a = kv.split('='); S[a[0]] = decodeURIComponent(a[1] || '1'); });
    if (S.screen === 'ask') { S.ask = '1'; }
    seedStack();
    for (var k in openers) delete openers[k];
    if (!o.noPush) { try { history.pushState(null, '', buildUrl()); } catch (e) { } }
    Y.render({ nav: true });
  };
  function focusHeading() {
    var hd = document.getElementById('content').querySelector('h1');
    if (hd) { hd.setAttribute('tabindex', '-1'); hd.focus({ preventScroll: true }); }
  }
  Y.focusHeading = focusHeading;
  /* Browser Back and Forward retrace the screens; the look settings and the sample state stay as they are */
  window.addEventListener('popstate', function () {
    var keep = {}; STICKY.forEach(function (k) { keep[k] = S[k]; });
    var nx = parse(location.search);
    for (var k in S) delete S[k];
    for (var k2 in nx) S[k2] = nx[k2];
    STICKY.forEach(function (k3) { if (keep[k3] != null) S[k3] = keep[k3]; else delete S[k3]; });
    if (S.screen === 'ask') S.ask = '1';
    if (Y.sess) { if (S.run) Y.sess.min = false; else { Y.sess.min = true; S.sess = 'min'; } } else { delete S.run; delete S.sess; }
    seedStack();
    Y.render({ nav: true });
  });

  /* ---------- Drafts: typed text survives any re-render ---------- */
  Y.draft = function (key, field, fallback) { var d = Y.drafts[key]; return d && d[field] != null ? d[field] : fallback; };
  function putDraft(el, value) {
    var a = el.getAttribute('data-draft').split('.'), key = a[0], f = a[1];
    (Y.drafts[key] = Y.drafts[key] || {})[f] = value;
  }

  /* ---------- Events ---------- */
  document.addEventListener('click', function (e) {
    doc.classList.remove('boot');
    var t = e.target.closest('[data-go],[data-open],[data-close],[data-set],[data-act],[data-toast],[data-sample],.check,[data-step],.switch,[data-radio] > button,.seg > button,.opts > .opt,.scope > button,.day7 > button,.themes > button,.faces > button,.scale > button');
    if (!t) {
      if (S.newmenu && !e.target.closest('.pop')) Y.close('newmenu', { noFocus: true });
      if (S.search && !Y.phone() && !e.target.closest('.search')) { delete S.search; delete S.q; Y.stack = Y.stack.filter(function (x) { return x !== 'search'; }); topbar(); syncUrl(); }
      return;
    }
    if (t.matches('a[href]')) e.preventDefault();
    if (t.disabled || t.getAttribute('aria-disabled') === 'true') return;
    if (t.dataset.go) { Y.go(t.dataset.go); return; }
    if (t.dataset.open) { Y.open(t.dataset.open, t); return; }
    if (t.dataset.close) { Y.close(t.dataset.close); return; }
    if (t.dataset.set) {
      t.dataset.set.split('&').forEach(function (kv) { var a = kv.split('='); if (a[1] === '') delete S[a[0]]; else S[a[0]] = a[1]; });
      Y.render({ keepScroll: true }); return;
    }
    if (t.dataset.sample) { sampleAct(t.dataset.sample, t); return; }
    if (t.dataset.act) { act(t.dataset.act, t, e); return; }
    if (t.dataset.toast) { Y.toast(t.dataset.toast); return; }
    if (t.dataset.task) { act('task-check', t); return; }
    if (t.dataset.habit) { act('habit-check', t); return; }
    if (t.dataset.step !== undefined) { act('habit-step', t); return; }
    if (t.classList.contains('check')) { t.setAttribute('aria-checked', t.getAttribute('aria-checked') !== 'true'); return; }
    if (t.classList.contains('switch')) {
      var on = t.getAttribute('aria-checked') !== 'true';
      t.setAttribute('aria-checked', on);
      if (t.hasAttribute('data-draft')) putDraft(t, on);
      if (t.hasAttribute('data-pref')) Y.prefs[t.getAttribute('data-pref')] = on, Y.applyPrefs && Y.applyPrefs();
      if (t.hasAttribute('data-rerender')) { var tid = t.id; Y.render({ keepScroll: true }); var back = tid && document.getElementById(tid); if (back) back.focus(); }
      return;
    }
    var grp = t.parentElement;
    if (grp.matches('[data-multi]')) { var ma = t.hasAttribute('aria-checked') ? 'aria-checked' : 'aria-pressed'; t.setAttribute(ma, t.getAttribute(ma) !== 'true'); return; }
    var attr = t.hasAttribute('aria-checked') ? 'aria-checked' : 'aria-pressed';
    Array.prototype.forEach.call(grp.children, function (b) { if (b.tagName === 'BUTTON') b.setAttribute(attr, b === t ? 'true' : 'false'); });
    if (grp.hasAttribute('data-draft')) putDraft(grp, t.getAttribute('data-v'));
    if (grp.hasAttribute('data-pref')) { Y.prefs[grp.getAttribute('data-pref')] = t.getAttribute('data-v'); if (Y.applyPrefs) Y.applyPrefs(); if (grp.getAttribute('data-pref') === 'density') { Y.render({ keepScroll: true }); var dn = document.querySelector('[data-pref="density"] [aria-checked="true"], [data-pref="density"] [aria-pressed="true"]'); if (dn) dn.focus(); } }
  });
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.dataset.sample === 'screen') { Y.go(t.value); return; }
    if (t.dataset.sample === 'state') { setState(t.value); return; }
    if (t.dataset.sample === 'askstate') { if (t.value) S.askstate = t.value; else delete S.askstate; Y.render({ keepScroll: true }); return; }
    if (t.hasAttribute('data-draft') && t.tagName === 'SELECT') putDraft(t, t.value);
    if (t.hasAttribute('data-change') && Y.acts[t.getAttribute('data-change')]) Y.acts[t.getAttribute('data-change')](t);
  });
  document.addEventListener('input', function (e) {
    var t = e.target;
    if (t.hasAttribute('data-draft')) { putDraft(t, t.value); if (t.getAttribute('aria-invalid') === 'true' && t.value.trim()) clearErr(t); }
    if (t.matches('[data-search]')) {
      var q = t.value, had = !!(S.search && S.q);
      if (q.trim()) { S.search = '1'; S.q = q; if (Y.stack.indexOf('search') < 0) Y.stack.push('search'); } else if (!Y.phone()) { delete S.search; delete S.q; } else delete S.q;
      var res = document.querySelector('[data-search-results]');
      if (!Y.phone() && had !== !!(S.search && S.q)) {
        var pos = t.selectionStart; topbar(); Y.runs(document.getElementById('topbar'));
        var f = document.querySelector('[data-search]'); f.focus(); try { f.setSelectionRange(pos, pos); } catch (x) { }
      } else if (res) { res.innerHTML = Y.searchHits(q); Y.runs(res); }
      syncUrl();
    }
  });
  document.addEventListener('submit', function (e) {
    var f = e.target;
    if (f.hasAttribute('data-form') && Y.acts[f.getAttribute('data-form')]) { e.preventDefault(); Y.acts[f.getAttribute('data-form')](f); }
  });
  /* Keyboard: only what accessibility needs. Esc closes the topmost overlay and returns focus. Tab stays inside a modal. */
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      var k = topOpen();
      if (k) { e.preventDefault(); Y.close(k); }
      return;
    }
    if (e.key === 'Tab') {
      var top = topOpen();
      if (!top || !isModal(top)) return;
      var dlg = document.querySelector('#layer [data-overlay="' + top + '"]');
      if (!dlg) return;
      var items = Array.prototype.filter.call(dlg.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'), function (x) { return x.getClientRects().length; });
      if (!items.length) return;
      var first = items[0], last = items[items.length - 1], a = document.activeElement;
      if (!dlg.contains(a)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && a === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
    }
  });

  /* Inline field errors */
  Y.fieldErr = function (input, msg) {
    if (!input) return;
    input.setAttribute('aria-invalid', 'true');
    var id = (input.id || 'f') + '-err', m = document.getElementById(id);
    if (!m) { m = document.createElement('p'); m.className = 'field-err'; m.id = id; (input.closest('.quick-add, .n-compose') || input).insertAdjacentElement('afterend', m); }
    m.innerHTML = ic('info', 'ic-xs') + Y.esc(msg);
    input.setAttribute('aria-describedby', id);
    input.focus();
  };
  function clearErr(input) { input.removeAttribute('aria-invalid'); var m = document.getElementById((input.id || 'f') + '-err'); if (m) m.remove(); }

  /* ---------- State picker: offline edits wait in a queue; going back online sends them ---------- */
  function setState(v) {
    var was = S.state;
    if (v) S.state = v; else delete S.state;
    if (was === 'offline' && v !== 'offline' && Y.pending.length) {
      var k = Y.pending.length; Y.pending = [];
      D.tasks.forEach(function (t) { (t.notes || []).forEach(function (x) { delete x.pending; }); });
      Y.render({ keepScroll: true }); Y.toast('عاد الاتصال، وأُرسلت ' + (k === 1 ? 'التعديلات المعلّقة (1)' : 'التعديلات المعلّقة (' + k + ')'));
      return;
    }
    if (v === 'offline' && was !== 'offline') seedOffline();
    Y.render({ keepScroll: true });
  }
  function seedOffline() {
    if (Y.pending.length) return;
    var t2 = D.findTask('t2');
    if (t2) { t2.notes.push({ t: 'تذكير: إرسال الملخص للعائلة بعد المراجعة.', at: 'اليوم 10:38', pending: true }); Y.pending.push('ملاحظة'); }
  }

  /* ---------- Actions ---------- */
  function act(a, t, e) {
    var id = t && t.getAttribute('data-id');
    if (a === 'collapse') { doc.classList.toggle('rail'); if (doc.classList.contains('rail')) S.rail = '1'; else delete S.rail; syncUrl(); return; }
    if (a === 'theme') { S.theme = S.theme === 'dark' ? 'light' : 'dark'; Y.render({ keepScroll: true }); return; }
    if (a === 'retry') {
      S.state = 'loading'; Y.render({ keepScroll: true });
      setTimeout(function () { if (S.state === 'loading') { delete S.state; Y.render({ nav: true }); Y.toast('تم التحميل'); } }, 700);
      return;
    }
    if (a === 'retry-sync') { Y.toast('ما زال الجهاز بلا اتصال. التعديلات باقية عليه، وتُرسل وحدها عند عودته'); return; }
    if (a === 'fold') { var k = t.getAttribute('data-fold'); Y.folds[k] = !Y.folds[k]; Y.render({ keepScroll: true }); return; }
    if (a === 'task-check') {
      var tk = D.findTask(t.getAttribute('data-task')); if (!tk) return;
      var on = !tk.done;
      Y.mutate(on ? 'أُنجزت «' + tk.title + '»' : 'أُعيدت «' + tk.title + '» إلى المفتوحة', function () { if (on) tk.done = D.now.time; else delete tk.done; });
      return;
    }
    if (a === 'task-move') {
      var tm = D.findTask(id), to = t.getAttribute('data-to'); if (!tm) return;
      Y.mutate(to === 'today' ? 'نُقلت «' + tm.title + '» إلى اليوم' : 'نُقلت «' + tm.title + '» إلى الغد', function () { tm.day = to === 'today' ? D.TODAY : D.TODAY + 1; delete tm.done; });
      if (t.closest('[data-overlay="task"]')) Y.close('task');
      return;
    }
    if (a === 'late-all-today') {
      /* only the tasks the button was shown for (a goal filter may hide others) */
      var ids = (t.getAttribute('data-ids') || '').split(',').filter(Boolean);
      var late = D.late().filter(function (x) { return !ids.length || ids.indexOf(x.id) >= 0; }); if (!late.length) return;
      Y.mutate(late.length === 1 ? 'نُقلت «' + late[0].title + '» إلى اليوم' : 'نُقلت ' + late.length + ' مهام متأخرة إلى اليوم', function () { late.forEach(function (x) { x.day = D.TODAY; }); });
      return;
    }
    if (a === 'habit-check') {
      var hc = D.habit(t.getAttribute('data-habit')); if (!hc) return;
      var hon = !hc.done;
      Y.mutate(hon ? 'سُجّلت «' + hc.title + '»' : 'أُلغي تسجيل «' + hc.title + '»', function () { hc.done = hon; });
      return;
    }
    if (a === 'habit-step') {
      var hs = D.habit(t.getAttribute('data-step')); if (!hs) return;
      var by = +(t.getAttribute('data-by') || hs.step);
      Y.mutate('أُضيف ' + by + ' ' + hs.unit + ' إلى «' + hs.title + '»: ' + Y.ui.habitCount({ v: hs.v + by, of: hs.of, fmt: hs.fmt }), function () { hs.v += by; });
      return;
    }
    if (a === 'habit-complete') {
      var hf = D.habit(id); if (!hf) return;
      if (hf.v >= hf.of) { Y.toast('اكتملت العادة اليوم'); return; }
      Y.mutate('اكتملت «' + hf.title + '» اليوم', function () { hf.v = hf.of; });
      return;
    }
    if (a === 'fav-remove') {
      var i = +t.getAttribute('data-i'), fr = D.favorites[i]; if (!fr) return;
      Y.mutate('أُزيلت «' + fr.t + '» من المفضلة', function () { D.favorites.splice(i, 1); });
      return;
    }
    if (a === 'new-task-from') {
      var tt = t.getAttribute('data-title') || '';
      Y.drafts['new:task'] = { title: tt };
      delete S.search; delete S.q; Y.stack = Y.stack.filter(function (x) { return x !== 'search'; });
      Y.open('new=task', document.querySelector('[data-search]'));
      return;
    }
    if (Y.acts[a]) Y.acts[a](t, e);
  }
  Y.act = act;
  function sampleAct(v) {
    if (v === 'collapse') { doc.dataset.controls = 'collapsed'; delete S.controls; return; }
    if (v === 'expand') { doc.dataset.controls = 'open'; return; }
    var kv = v.split('=');
    if (kv[0] === 'theme') S.theme = kv[1];
    if (kv[0] === 'ask') { S.ask = kv[1]; if (kv[1] === '1' && Y.stack.indexOf('ask') < 0) Y.stack.push('ask'); if (kv[1] !== '1') delete S.askq; }
    Y.render({ keepScroll: true });
  }

  /* ---------- Display preferences (settings) ---------- */
  Y.prefs = { text: 'md', motion: false, solid: false, density: 'comfy' };
  Y.applyPrefs = function () {
    doc.dataset.text = Y.prefs.text;
    doc.classList.toggle('reduce', !!Y.prefs.motion || S.motion === '0');
    doc.classList.toggle('solid', !!Y.prefs.solid);
    doc.classList.toggle('dense', Y.prefs.density === 'compact');
  };

  /* ---------- Audit (only with ?audit=1): overflow, clipped headings, small touch targets ---------- */
  Y.audit = function () {
    var out = [], W = doc.clientWidth;
    if (doc.scrollWidth > W + 1) out.push('PAGE-OVERFLOW-X ' + doc.scrollWidth + '>' + W);
    var all = document.querySelectorAll('#app *, #sessbar *, #toasts *');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (!el.getClientRects().length) continue;
      var r = el.getBoundingClientRect();
      if (r.right > W + 1 && !el.closest('.road-scroll, .seg, .set-nav, .fav-list, .tl-scroll, .yr-wrap, .s-seg, .x-scroll, .wkg-scroll')) {
        var cs = getComputedStyle(el);
        if (cs.position !== 'fixed') out.push('OUT-RIGHT ' + desc(el) + ' ' + Math.round(r.right));
      }
      if (r.left < -1 && !el.closest('.road-scroll, .seg, .set-nav, .fav-list, .tl-scroll, .yr-wrap, .x-scroll, .wkg-scroll')) out.push('OUT-LEFT ' + desc(el) + ' ' + Math.round(r.left));
    }
    document.querySelectorAll('#app h1, #app h2, #app h3, #app .card-title, #app .kpi-value, #layer h2, #layer h3').forEach(function (h) {
      if (h.getClientRects().length && !h.classList.contains('sr') && !(h.classList.contains('ph-dup') && h.clientWidth <= 1) && h.scrollWidth > h.clientWidth + 1) out.push('CLIPPED ' + desc(h) + ' ' + h.scrollWidth + '>' + h.clientWidth);
    });
    if (W < 640) {
      document.querySelectorAll('#app a, #app button, #app input, #app select, #app textarea, #layer a, #layer button, #layer input, #layer select, #layer textarea, #sessbar button, #toasts button').forEach(function (b) {
        if (!b.getClientRects().length || b.closest('[hidden]')) return;
        var r = b.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return;
        if (b.matches('.t-body, .h-body, .wd, .mc')) return; /* large row targets whose box is the row */
        if (b.matches('input, textarea') && b.parentElement.getBoundingClientRect().height >= 43.5) return; /* the field box is the target */
        if (r.height < 43.5 || r.width < 43.5) out.push('SMALL ' + desc(b) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
      });
    }
    /* MIXED: a flex or grid box whose sentence is split into separate items (text node beside an inline .num/b/mark) */
    document.querySelectorAll('#app *, #layer *, #sidebar *, #topbar *, #mheader *, #sessbar *').forEach(function (el) {
      if (!el.getClientRects().length) return;
      var d = getComputedStyle(el).display;
      if (d.indexOf('flex') < 0 && d.indexOf('grid') < 0) return;
      var hasText = false, hasInline = false;
      for (var c = el.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3 && /[^\s·]/.test(c.nodeValue)) hasText = true;
        if (c.nodeType === 1 && c.matches('.num, b, mark, small, strong, em')) hasInline = true;
      }
      if (hasText && hasInline) out.push('MIXED ' + desc(el));
    });
    /* NUMBLOCK: an isolated number turned into a block or flex box by a broad "x span" rule, breaking its sentence */
    document.querySelectorAll('#app .num, #layer .num').forEach(function (el) {
      if (!el.getClientRects().length || el.closest('.wh')) return; /* day header: name over date by design */
      var d = getComputedStyle(el).display;
      var p = el.parentElement, pd = getComputedStyle(p).display;
      var txt = false;
      for (var c = p.firstChild; c; c = c.nextSibling) if (c.nodeType === 3 && /[^\s]/.test(c.nodeValue)) txt = true;
      if (d !== 'inline' && d !== 'inline-block' && txt && pd.indexOf('flex') < 0 && pd.indexOf('grid') < 0) out.push('NUMBLOCK ' + desc(p) + ' [' + d + ']');
    });
    var box = document.getElementById('audit');
    box.hidden = false;
    box.textContent = 'AUDIT ' + S.screen + ' w=' + W + ' issues=' + out.length + '\n' + out.slice(0, 80).join('\n');
  };
  function desc(el) {
    var s = el.tagName.toLowerCase();
    if (el.className && typeof el.className === 'string') s += '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.');
    var tx = (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24);
    return s + ' "' + tx + '"';
  }

  /* ---------- First paint ---------- */
  Y.init = function () {
    seedStack();
    if (S.state === 'offline') seedOffline();
    Y.inits.forEach(function (f) { f(); });
    Y.applyPrefs();
    Y.render({ init: true });
  };
  Y.KEYS = KEYS; Y.parse = parse;
})();
