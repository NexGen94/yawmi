/* «يومي» V3-00 — shell, router, overlays and shared parts. Classic script (opens from disk, no modules, no fetch).
   All state lives in the URL so every screen and overlay can be captured without clicking. */
(function () {
  'use strict';
  var Y = window.Y = { screens: {}, ui: {} };
  var doc = document.documentElement;

  /* ---------- State from the URL ---------- */
  var KEYS = ['screen', 'theme', 'ask', 'card', 'state', 'controls', 'audit', 'mode', 'run', 'view', 'new', 'task', 'customize',
    'fav', 'search', 'quick', 'newmenu', 'tab', 'section', 'suggest', 'method', 'motion', 'rail', 'step'];
  var p = new URLSearchParams(location.search + '&' + location.hash.replace(/^#/, ''));
  var S = Y.s = {};
  KEYS.forEach(function (k) { var v = p.get(k); if (v !== null && v !== '') S[k] = v; });
  if (!S.screen || !document) S.screen = 'home';
  if (S.ask === 'open') S.ask = '1';

  function syncUrl() {
    var q = new URLSearchParams();
    KEYS.forEach(function (k) { if (S[k] != null && S[k] !== '') q.set(k, S[k]); });
    try { history.replaceState(null, '', location.pathname + '?' + q.toString()); } catch (e) { /* file:// in some engines */ }
  }

  /* ---------- Small helpers ---------- */
  var ic = Y.ic = function (n, cls) { return '<svg class="ic' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><use href="#i-' + n + '"/></svg>'; };
  Y.esc = function (t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  /* Wrap runs of Latin digits, times and percentages so they stay isolated inside Arabic text */
  var n = Y.n = function (t) { return String(t).replace(/(\d[\d,.:%·–\-+]*\d%?|\d%?)/g, '<span class="num">$1</span>'); };
  Y.ring = function (pct, icon, cls) {
    return '<div class="ring-wrap' + (cls ? ' ' + cls : '') + '"><svg class="ring" viewBox="0 0 52 52" aria-hidden="true"><circle class="trk" cx="26" cy="26" r="22"/>' +
      '<circle class="val" cx="26" cy="26" r="22" pathLength="100" stroke-dasharray="' + pct + ' 100"/></svg>' + (icon ? ic(icon) : '') + '</div>';
  };
  Y.attr = function (o) { var s = ''; for (var k in o) if (o[k] != null && o[k] !== false) s += ' ' + k + '="' + Y.esc(o[k]) + '"'; return s; };

  /* ---------- Navigation model ---------- */
  var NAV = [
    { label: 'يومي', items: [
      { s: 'home', t: 'الرئيسية', i: 'home' },
      { s: 'day', t: 'اليوم', i: 'sun', also: ['morning', 'evening'] },
      { s: 'week', t: 'هذا الأسبوع', i: 'week' },
      { s: 'calendar', t: 'التقويم', i: 'cal' }
    ]},
    { label: 'التقدّم', items: [
      { s: 'tasks', t: 'المهام', i: 'tasks', count: 6 },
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
    tasks: 'المهام', habits: 'العادات', habit: 'قراءة 20 صفحة', achievements: 'إنجازاتي', goals: 'الأهداف', sessions: 'الجلسات',
    mission: 'رسالتي ورؤيتي', review: 'المراجعة', settings: 'الإعدادات', ask: 'مساعد يومي'
  };
  var PARENT = { morning: 'day', evening: 'day', habit: 'habits', achievements: 'habits' };

  /* ---------- Shell: sidebar ---------- */
  function navItem(it) {
    var cur = S.screen === it.s || (it.also && it.also.indexOf(S.screen) > -1);
    return '<a class="nav-item" href="?screen=' + it.s + '" data-go="' + it.s + '"' + (cur ? ' aria-current="page"' : '') + ' title="' + it.t + '">' +
      ic(it.i) + '<span class="lbl">' + it.t + '</span>' + (it.count ? '<span class="nav-count num">' + it.count + '</span>' : '') + '</a>';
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
      '<button class="fav-all" type="button" data-open="fav">عرض الكل (' + n(fav.length) + ')</button></div><div class="fav-list">' +
      fav.slice(0, 10).map(function (f) {
        return '<a class="nav-item fav-item" href="?screen=' + f.s + '" data-go="' + f.s + '" title="' + f.t + '">' + ic(f.icon, 'ic-sm kind') + '<span class="lbl">' + f.t + '</span></a>';
      }).join('') + '</div></section>';
    var off = S.state === 'offline';
    h += '<div class="sb-foot">' + navItem({ s: 'settings', t: 'الإعدادات', i: 'settings' }) +
      '<div class="conn"><span class="dot" aria-hidden="true"></span><span class="conn-text">' + (off ? 'بلا اتصال · ' + n(3) + ' بانتظار الإرسال' : 'متصل · كل شيء محفوظ') + '</span></div></div>';
    document.getElementById('sidebar').innerHTML = h;
  }

  /* ---------- Shell: top bar (desktop) and mobile header ---------- */
  function crumbs() {
    var t = Y.TITLES[S.screen] || '';
    var par = PARENT[S.screen];
    var h = '<nav class="crumbs" aria-label="المسار"><a href="?screen=home" data-go="home">يومي</a>' + ic('fwd', 'ic-xs');
    if (par) h += '<a href="?screen=' + par + '" data-go="' + par + '">' + Y.TITLES[par] + '</a>' + ic('fwd', 'ic-xs');
    return h + '<span aria-current="page">' + t + '</span></nav>';
  }
  function searchPop() {
    var r = function (icon, t, m, go) { return '<button class="pop-item" type="button" data-go="' + go + '">' + ic(icon) + '<span class="pi-t">' + t + '</span><span class="pi-m">' + m + '</span></button>'; };
    return '<div class="pop" role="listbox" aria-label="نتائج البحث">' +
      '<div class="pop-group">المهام</div>' +
      r('square', 'إرسال <mark>عرض</mark> المشروع للفريق', 'متأخرة', 'tasks&task=t1') +
      r('square', 'تحضير <mark>عرض</mark> اجتماع الأربعاء', 'اليوم', 'tasks&task=t3') +
      '<div class="pop-group">التقويم والأهداف</div>' +
      r('cal', '<mark>عرض</mark> المشروع للإدارة', n('الأربعاء 16 · 10:00'), 'calendar') +
      r('target', 'إتقان ال<mark>عرو</mark>ض التقديمية', n('60%'), 'goals') +
      '<div class="pop-foot">نتائج من المهام والعادات والأهداف والتقويم واليوميات</div></div>';
  }
  function newMenu() {
    return '<div class="pop pop-end" role="menu" aria-label="جديد" data-overlay="newmenu">' +
      '<button class="pop-item" role="menuitem" type="button" data-open="new=task">' + ic('listplus') + '<span class="pi-t">مهمة</span></button>' +
      '<button class="pop-item" role="menuitem" type="button" data-open="new=event">' + ic('calplus') + '<span class="pi-t">موعد</span></button>' +
      '<button class="pop-item" role="menuitem" type="button" data-toast="محرر العادة خارج هذه العينة">' + ic('repeat') + '<span class="pi-t">عادة</span></button>' +
      '<button class="pop-item" role="menuitem" type="button" data-go="habits">' + ic('ccheck') + '<span class="pi-t">تسجيل عادة</span></button></div>';
  }
  function topbar() {
    var askOpen = S.ask === '1' || S.ask === 'action';
    var h = crumbs() +
      '<div class="search"><label class="search-field">' + ic('search', 'ic-sm') + '<span class="sr">بحث</span>' +
      '<input type="search" placeholder="بحث في المهام والعادات والأهداف…" data-search value="' + (S.search ? 'عرض' : '') + '" aria-expanded="' + (S.search ? 'true' : 'false') + '"></label>' +
      (S.search ? searchPop() : '') + '</div>' +
      '<div class="tb-end"><span class="tb-sync">' + (S.state === 'offline' ? ic('wifioff', 'ic-sm') + 'بلا اتصال' : ic('cloud', 'ic-sm') + 'محفوظ قبل دقيقة') + '</span>' +
      '<div style="position:relative"><button class="btn btn-ghost" type="button" data-open="newmenu" aria-haspopup="menu" aria-expanded="' + (S.newmenu ? 'true' : 'false') + '">' + ic('plus') + 'جديد</button>' + (S.newmenu ? newMenu() : '') + '</div>' +
      '<button class="ask-pill" type="button" data-open="ask" aria-expanded="' + askOpen + '" aria-controls="assistant">' + ic('spark') + 'سؤال</button></div>';
    document.getElementById('topbar').innerHTML = h;
  }
  function mheader() {
    var t = Y.TITLES[S.screen] || 'يومي';
    var h = '<div class="m-title"><svg class="mark" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><use href="#i-mark"/></svg><span>' + t + '</span></div>' +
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
      '<h1 class="display" id="ph">' + o.title + '</h1>' + (o.sub ? '<p class="ph-sub">' + o.sub + '</p>' : '') + (o.below || '') +
      '</div>' + (o.actions ? '<div class="ph-actions">' + o.actions + '</div>' : '') + '</div>';
  };
  Y.ui.taskRow = function (t, o) {
    o = o || {};
    var done = !!t.done;
    var meta = [];
    if (t.when === 'late') meta.push('<span class="late-chip">' + ic('clock', 'ic-xs') + n(t.late) + '</span>');
    if (t.focus && !o.plain) meta.push('<span>' + ic('timer', 'ic-xs') + 'في جلسة التركيز الآن</span>');
    if (o.date && t.date) meta.push('<span>' + ic('cal', 'ic-xs') + n(t.date) + '</span>');
    if (t.at) meta.push('<span>' + ic('clock', 'ic-xs') + 'مجدولة ' + n(t.at) + '</span>');
    else if (!t.focus || o.plain) meta.push('<span>' + ic('hourglass', 'ic-xs') + n(t.dur + ' د') + '</span>');
    if (t.prio === 'high') meta.push('<span>' + ic('flag', 'ic-xs') + 'أولوية عالية</span>');
    if (t.goal) meta.push('<span class="goal-chip">' + ic('target', 'ic-xs') + n(t.goal) + '</span>');
    if (done && t.done !== true) meta = ['<span>أُنجزت ' + n(t.done) + '</span>'];
    var title = n(t.title);
    return '<li class="task' + (done ? ' done' : '') + '">' +
      '<button class="check" type="button" role="checkbox" aria-checked="' + done + '" aria-label="إنجاز: ' + Y.esc(t.title) + '"><span class="box">' + ic('check') + '</span></button>' +
      '<button class="t-body" type="button" data-open="task=' + t.id + '"><span class="t-title">' + title + '</span><span class="t-meta">' + meta.join('') + '</span></button>' +
      '<div class="t-end">' + (o.today ? '<button class="today-btn" type="button" data-toast="نُقلت إلى اليوم">اليوم</button>' : '') +
      '<button class="icon-btn more" type="button" aria-label="خيارات: ' + Y.esc(t.title) + '">' + ic('more') + '</button></div></li>';
  };
  function habitItem(h) {
    var action, prog;
    if (h.kind === 'count') {
      var pct = Math.round(h.v / h.of * 100);
      var fmt = function (x) { return h.fmt ? x.toLocaleString('en-US') : x; };
      prog = '<div class="h-prog"><span class="bar"><i style="--p:' + pct + '%"></i></span><span class="h-count num">' + fmt(h.v) + ' من ' + fmt(h.of) + '</span></div>';
      action = '<button class="step-btn" type="button" data-step="' + h.id + '" aria-label="إضافة ' + h.step + ' ' + h.unit + ' إلى ' + Y.esc(h.title) + '"><span class="num ltr">' + h.stepLabel + '</span></button>';
    } else {
      prog = '<div class="h-prog"><span class="h-count">' + (h.done ? 'أُنجزت' : n(h.sub || 'اليوم')) + '</span></div>';
      action = '<button class="check" type="button" role="checkbox" aria-checked="' + !!h.done + '" aria-label="إنجاز: ' + Y.esc(h.title) + '"><span class="box">' + ic('check') + '</span></button>';
    }
    return '<li class="habit"><span class="h-ico">' + ic(h.icon) + '</span><a class="h-body" href="?screen=habit" data-go="habit"><div class="h-title">' + n(h.title) + '</div>' + prog + '</a>' + action + '</li>';
  }
  Y.ui.habitsCard = function (o) {
    o = o || {};
    var h = '<section class="card habits-card" aria-labelledby="hh-' + (o.id || 'x') + '"><div class="card-head"><h2 class="card-title" id="hh-' + (o.id || 'x') + '">عادات اليوم <span class="count">' + n('4 من 9') + '</span></h2>' +
      '<a class="link" href="?screen=habits" data-go="habits">كل العادات' + ic('fwd', 'ic-sm') + '</a></div>';
    D.habitGroups.forEach(function (g) {
      var dn = g.habits.filter(function (x) { return x.done; }).length;
      var all = dn === g.habits.length;
      h += '<div class="h-group"><div class="h-group-head">' + (g.now ? '<span class="tag-now">الآن</span>' : '') + g.name +
        '<span class="muted">' + (all ? 'اكتملت ' : '') + n(dn + ' من ' + g.habits.length) + '</span></div>';
      if (all) h += '<div class="done-chips">' + g.habits.map(function (x) { return '<span class="done-chip">' + ic('check', 'ic-sm') + n(x.title) + '</span>'; }).join('') + '</div>';
      else h += '<ul class="habit-grid">' + g.habits.map(habitItem).join('') + '</ul>';
      h += '</div>';
    });
    if (o.foot !== false) h += '<div class="card-foot"><span class="h-count">' + ic('shield', 'ic-xs') + ' يوم سماح واحد متاح هذا الأسبوع</span><a class="link" href="?screen=achievements" data-go="achievements">إنجازاتي' + ic('fwd', 'ic-sm') + '</a></div>';
    return h + '</section>';
  };
  Y.ui.weekStrip = function (o) {
    o = o || {};
    return '<ol class="week" aria-label="أيام هذا الأسبوع">' + D.week.map(function (d) {
      var cls = 'wd' + (d.today ? ' today' : '') + (d.future ? ' future' : '') + (d.rest ? ' rest' : '') + (o.sel === d.d ? ' sel' : '');
      var label = (d.today ? 'اليوم ' : '') + d.n + ' ' + d.d + (d.p != null ? '، العادات ' + d.p + '%' : '') + (d.ev ? '، ' + d.ev : '');
      return '<li class="' + cls + '" aria-label="' + label + '"' + (d.today ? ' aria-current="date"' : '') + '><span class="wd-name">' + (d.today ? 'اليوم' : d.n) + '</span>' +
        '<span class="wd-num num">' + d.d + '</span><span class="vbar">' + (d.p != null ? '<i style="--p:' + d.p + '%"></i>' : '') + '</span>' +
        '<span class="wd-meta">' + (d.p != null ? '<span class="num ltr">' + d.p + '%</span>' : '—') + '</span>' +
        '<span class="wd-ev">' + (d.focus ? n(d.focus + ' د') : d.rest ? ic('leaf', 'ic-xs') + d.ev : d.ev ? ic('cal', 'ic-xs') + d.ev : '') + '</span></li>';
    }).join('') + '</ol>';
  };
  Y.ui.offline = function () {
    return S.state === 'offline' ? '<div class="banner offline" role="status">' + ic('wifioff') + '<span class="b-t"><b>بلا اتصال.</b> التعديلات محفوظة على هذا الجهاز، و' + n(3) + ' منها بانتظار الإرسال عند عودة الاتصال.</span><button class="btn btn-ghost btn-sm" type="button" data-toast="جارٍ إعادة المحاولة">' + ic('refresh', 'ic-sm') + 'إعادة المحاولة</button></div>' : '';
  };
  Y.ui.skeleton = function () {
    var card = function (rows) {
      var r = ''; for (var i = 0; i < rows; i++) r += '<div class="skel-row"><span class="skel skel-c"></span><div style="flex:1"><div class="skel skel-line" style="width:' + (55 + (i * 13) % 35) + '%"></div><div class="skel skel-line" style="width:30%;height:9px"></div></div></div>';
      return '<div class="card" aria-hidden="true"><div class="skel skel-line" style="width:40%;height:18px;margin-bottom:12px"></div>' + r + '</div>';
    };
    return '<div class="screen" aria-busy="true"><span class="sr">جارٍ التحميل</span><div class="page-head" aria-hidden="true"><div style="width:min(420px,70%)"><div class="skel skel-line" style="width:30%"></div><div class="skel skel-line" style="height:26px;width:70%"></div></div></div>' +
      '<div class="grid-2">' + card(5) + card(4) + '</div></div>';
  };

  /* ---------- Overlays ---------- */
  var ORDER = ['newmenu', 'search', 'quick', 'new', 'task', 'customize', 'fav', 'run', 'ask'];
  var openers = {};
  Y.overlays = {};
  function anyModal() { return S.quick || S['new'] || S.task || S.customize || S.fav || S.run || (S.search && innerWidth < 640); }
  function layer() {
    var h = '';
    if (anyModal()) h += '<div class="scrim" data-close="' + topOpen() + '"></div>';
    ['search', 'quick', 'new', 'task', 'customize', 'fav', 'run'].forEach(function (k) {
      if (S[k] && Y.overlays[k] && !(k === 'search' && innerWidth >= 640)) h += Y.overlays[k](S[k]);
    });
    if ((S.ask === '1' || S.ask === 'action') && S.screen !== 'ask') h += Y.overlays.ask();
    document.getElementById('layer').innerHTML = h;
    doc.dataset.ask = S.ask === '1' ? 'open' : S.ask === 'action' ? 'action' : 'closed';
  }
  function topOpen() { for (var i = 0; i < ORDER.length; i++) if (S[ORDER[i]] && !(ORDER[i] === 'ask' && S.ask === '0')) return ORDER[i]; return null; }
  Y.open = function (spec, opener) {
    var kv = spec.split('='), k = kv[0], v = kv[1] || '1';
    if (k === 'ask' && (S.ask === '1' || S.ask === 'action') && !kv[1]) { Y.close('ask'); return; }
    if (k === 'newmenu' && S.newmenu) { Y.close('newmenu'); return; }
    var oe = opener || document.activeElement;
    /* an item of the "جديد" menu closes the menu, so focus goes back to the menu's button */
    if (oe && oe.closest && oe.closest('[data-overlay="newmenu"]')) oe = document.querySelector('[data-open="newmenu"]');
    openers[k] = { el: oe, key: focusKey(oe) };
    if (k !== 'newmenu') delete S.newmenu;
    S[k] = v;
    Y.render({ keepScroll: true });
    var box = document.querySelector('[data-overlay="' + k + '"]');
    var f = box && (box.querySelector('[autofocus]') || box.querySelector('h2[tabindex]') || box.querySelector('[role="menuitem"], button, input, textarea, a'));
    if (k === 'search' && innerWidth >= 640) f = document.querySelector('[data-search]');
    if (f) f.focus({ preventScroll: true });
  };
  Y.close = function (k) {
    if (!k) return;
    delete S[k];
    if (k === 'ask') S.ask = '0';
    if (k === 'new' || k === 'task') delete S.step;
    Y.render({ keepScroll: true });
    var o = openers[k]; delete openers[k];
    if (o && o.el && document.body.contains(o.el)) o.el.focus({ preventScroll: true });
    else if (!(o && refocus(o.key))) { var c = document.getElementById('content'); c.focus({ preventScroll: true }); }
  };

  /* ---------- Toasts ---------- */
  Y.toast = function (msg, undo) {
    var box = document.getElementById('toasts');
    var t = document.createElement('div');
    t.className = 'toast';
    t.innerHTML = '<span>' + n(msg) + '</span>' + (undo ? '<button type="button">' + ic('undo', 'ic-sm') + 'تراجع</button>' : '');
    box.appendChild(t);
    var b = t.querySelector('button');
    if (b) b.addEventListener('click', function () { undo(); t.remove(); Y.toast('تم التراجع'); });
    setTimeout(function () { t.remove(); }, 4200);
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
    var st = '<label class="sr" for="s-state">الحالة</label><select id="s-state" data-sample="state">' +
      [['', 'حالة عادية'], ['empty', 'فارغة'], ['loading', 'تحميل'], ['offline', 'بلا اتصال']].map(function (o) { return '<option value="' + o[0] + '"' + ((S.state || '') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>';
    var askCur = S.ask === '1' ? '1' : S.ask === 'action' ? 'action' : '0';
    document.getElementById('sample').innerHTML = '<span class="s-tag">' + ic('grid', 'ic-xs') + 'عينة V3-00</span>' +
      '<div class="s-body">' + sel + seg('theme', [['light', 'فاتح'], ['dark', 'داكن']], S.theme === 'dark' ? 'dark' : 'light') +
      seg('ask', [['0', 'بلا مساعد'], ['1', 'المساعد'], ['action', 'فعل']], askCur) + st +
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

  /* ---------- Focus that survives a re-render ----------
     Every render replaces the DOM, so the focused control is a new node afterwards. Remember it by its
     action attribute (or id) and focus its replacement, so keyboard users never drop to <body>. */
  var KEYATTR = ['data-go', 'data-open', 'data-close', 'data-set', 'data-act', 'data-sample', 'data-overlay'];
  function focusKey(el) {
    if (!el || el === document.body || el === doc) return null;
    if (el.id) return '#' + el.id;
    for (var i = 0; i < KEYATTR.length; i++) if (el.hasAttribute(KEYATTR[i])) return '[' + KEYATTR[i] + '="' + el.getAttribute(KEYATTR[i]).replace(/"/g, '\\"') + '"]';
    return null;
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
    if (o.overlaysOnly !== true) {
      main.innerHTML = (S.state === 'loading' && !scr.ownLoading) ? Y.ui.skeleton() : Y.ui.offline() + scr.render(S);
      if (scr.after) scr.after(main, S);
    }
    layer(); sample(); syncUrl();
    ['content', 'layer', 'sidebar', 'topbar', 'mheader'].forEach(function (id) { Y.runs(document.getElementById(id)); });
    document.getElementById('fab').hidden = S.screen === 'ask' || !!S.run;
    document.title = (Y.TITLES[S.screen] || 'يومي') + ' · يومي · V3-00';
    if (o.keepScroll) window.scrollTo(0, y); else if (o.nav) window.scrollTo(0, 0);
    if (!o.nav && (document.activeElement === document.body || !document.activeElement)) refocus(fk);
    if (S.audit) setTimeout(Y.audit, 60);
  };
  Y.go = function (spec) {
    var parts = spec.split('&');
    if (S.screen === 'ask' && parts[0] !== 'ask') S.ask = '0'; /* leaving the expanded assistant closes it */
    ['mode', 'run', 'view', 'new', 'task', 'customize', 'fav', 'search', 'quick', 'newmenu', 'tab', 'section', 'suggest', 'method', 'step', 'card'].forEach(function (k) { delete S[k]; });
    S.screen = parts[0];
    parts.slice(1).forEach(function (kv) { var a = kv.split('='); S[a[0]] = a[1] || '1'; });
    if (S.screen === 'ask' && (S.ask === '1' || S.ask === 'action')) S.ask = S.ask === 'action' ? 'action' : '1';
    Y.render({ nav: true });
    focusHeading();
  };
  function focusHeading() {
    var hd = document.getElementById('content').querySelector('h1');
    if (hd) { hd.setAttribute('tabindex', '-1'); hd.focus({ preventScroll: true }); }
  }

  /* ---------- Events ---------- */
  document.addEventListener('click', function (e) {
    doc.classList.remove('boot');
    var t = e.target.closest('[data-go],[data-open],[data-close],[data-set],[data-act],[data-toast],[data-sample],.check,[data-step],.switch,[data-radio] > button,.seg > button,.opts > .opt,.scope > button,.day7 > button,.themes > button');
    if (!t) { if (S.newmenu && !e.target.closest('.pop')) Y.close('newmenu'); return; }
    if (t.matches('a[href]')) e.preventDefault();
    if (t.dataset.go) { Y.go(t.dataset.go); return; }
    if (t.dataset.open) { Y.open(t.dataset.open, t); return; }
    if (t.dataset.close) { Y.close(t.dataset.close); return; }
    if (t.dataset.set) {
      t.dataset.set.split('&').forEach(function (kv) { var a = kv.split('='); if (a[1] === '') delete S[a[0]]; else S[a[0]] = a[1]; });
      Y.render({ keepScroll: true }); return;
    }
    if (t.dataset.sample) { sampleAct(t.dataset.sample, t); return; }
    if (t.dataset.act) { act(t.dataset.act, t); return; }
    if (t.dataset.toast) { Y.toast(t.dataset.toast); return; }
    if (t.classList.contains('check')) {
      var on = t.getAttribute('aria-checked') !== 'true';
      t.setAttribute('aria-checked', on);
      var row = t.closest('.task'); if (row) row.classList.toggle('done', on);
      t.classList.add('pop'); setTimeout(function () { t.classList.remove('pop'); }, 220);
      if (on && row) Y.toast('أُنجزت المهمة', function () { t.setAttribute('aria-checked', 'false'); row.classList.remove('done'); });
      return;
    }
    if (t.dataset.step !== undefined) {
      var hb = t.closest('.habit'), bar = hb && hb.querySelector('.bar > i'), cnt = hb && hb.querySelector('.h-count');
      if (bar) { var pv = parseFloat(bar.style.getPropertyValue('--p')) || 0; bar.style.setProperty('--p', Math.min(100, pv + 15) + '%'); }
      Y.toast('سُجّل التقدّم'); return;
    }
    if (t.classList.contains('switch')) { t.setAttribute('aria-checked', t.getAttribute('aria-checked') !== 'true'); return; }
    var grp = t.parentElement;
    if (grp.matches('[data-multi]')) { t.setAttribute('aria-pressed', t.getAttribute('aria-pressed') !== 'true'); return; }
    var attr = t.hasAttribute('aria-checked') ? 'aria-checked' : 'aria-pressed';
    Array.prototype.forEach.call(grp.children, function (b) { if (b.tagName === 'BUTTON') b.setAttribute(attr, b === t ? 'true' : 'false'); });
  });
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.dataset.sample === 'screen') { Y.go(t.value); }
    if (t.dataset.sample === 'state') { if (t.value) S.state = t.value; else delete S.state; Y.render({ keepScroll: true }); }
  });
  document.addEventListener('input', function (e) {
    if (e.target.matches('[data-search]')) {
      var has = e.target.value.trim().length > 0;
      if (has !== !!S.search) { var pos = e.target.selectionStart; if (has) S.search = '1'; else delete S.search; topbar(); syncUrl(); var f = document.querySelector('[data-search]'); f.focus(); f.value = e.target.value || ''; try { f.setSelectionRange(pos, pos); } catch (x) { } }
    }
  });
  /* Keyboard: only what accessibility needs. Esc closes the topmost overlay and returns focus. No other keys. */
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      var k = topOpen();
      if (k) { e.preventDefault(); Y.close(k); }
    }
    /* Tab stays inside an open modal dialog (aria-modal), cycling first and last */
    if (e.key === 'Tab') {
      var dlg = document.querySelector('#layer [aria-modal="true"]:last-of-type');
      if (!dlg) return;
      var items = Array.prototype.filter.call(dlg.querySelectorAll('a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])'), function (x) { return x.getClientRects().length; });
      if (!items.length) return;
      var first = items[0], last = items[items.length - 1], a = document.activeElement;
      if (!dlg.contains(a)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && a === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
    }
  });
  function act(a, t) {
    if (a === 'collapse') { doc.classList.toggle('rail'); S.rail = doc.classList.contains('rail') ? '1' : ''; if (!S.rail) delete S.rail; syncUrl(); return; }
    if (a === 'theme') { S.theme = S.theme === 'dark' ? 'light' : 'dark'; Y.render({ keepScroll: true }); return; }
    if (a === 'card-confirm' || a === 'card-undo' || a === 'card-cancel') {
      S.card = a === 'card-confirm' ? 'done' : a === 'card-undo' ? 'undone' : 'cancel';
      Y.render({ keepScroll: true, overlaysOnly: S.screen !== 'ask' });
      if (a === 'card-confirm') Y.toast('نُقلت المهمة إلى الغد', function () { S.card = 'undone'; Y.render({ keepScroll: true, overlaysOnly: S.screen !== 'ask' }); });
      return;
    }
    if (a === 'ask-action') { S.ask = 'action'; delete S.card; Y.render({ keepScroll: true, overlaysOnly: S.screen !== 'ask' }); return; }
    if (a === 'ask-new') { S.ask = '1'; delete S.card; Y.render({ keepScroll: true, overlaysOnly: S.screen !== 'ask' }); return; }
    if (a === 'expand-ask') { var mode = S.ask === 'action' ? 'action' : '1'; Y.go('ask'); S.ask = mode; Y.render({ nav: true }); focusHeading(); return; }
    if (a === 'collapse-ask') { var m2 = S.ask === 'action' ? 'action' : '1'; Y.go('home'); S.ask = m2; Y.render({ nav: true }); focusHeading(); return; }
    if (Y.acts && Y.acts[a]) Y.acts[a](t);
  }
  function sampleAct(v, t) {
    if (v === 'collapse') { doc.dataset.controls = 'collapsed'; S.controls = ''; delete S.controls; return; }
    if (v === 'expand') { doc.dataset.controls = 'open'; return; }
    var kv = v.split('=');
    if (kv[0] === 'theme') S.theme = kv[1];
    if (kv[0] === 'ask') { S.ask = kv[1]; delete S.card; }
    Y.render({ keepScroll: true, overlaysOnly: kv[0] === 'ask' });
  }

  /* ---------- Audit (only with ?audit=1): overflow, clipped headings, small touch targets ---------- */
  Y.audit = function () {
    var out = [], W = doc.clientWidth;
    if (doc.scrollWidth > W + 1) out.push('PAGE-OVERFLOW-X ' + doc.scrollWidth + '>' + W);
    var all = document.querySelectorAll('#app *');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (!el.getClientRects().length) continue;
      var r = el.getBoundingClientRect();
      if (r.right > W + 1 && !el.closest('.road-scroll, .seg, .set-nav, .fav-list, .tl-scroll, .yr-wrap, .s-seg, .x-scroll')) {
        var cs = getComputedStyle(el);
        if (cs.position !== 'fixed') out.push('OUT-RIGHT ' + desc(el) + ' ' + Math.round(r.right));
      }
      if (r.left < -1 && !el.closest('.road-scroll, .seg, .set-nav, .fav-list, .tl-scroll, .yr-wrap, .x-scroll')) out.push('OUT-LEFT ' + desc(el) + ' ' + Math.round(r.left));
    }
    document.querySelectorAll('#app h1, #app h2, #app h3, #app .card-title, #app .kpi-value, #layer h2, #layer h3').forEach(function (h) {
      if (h.getClientRects().length && !h.classList.contains('sr') && h.scrollWidth > h.clientWidth + 1) out.push('CLIPPED ' + desc(h) + ' ' + h.scrollWidth + '>' + h.clientWidth);
    });
    if (W < 640) {
      document.querySelectorAll('#app a, #app button, #app input, #app select, #app textarea, #layer a, #layer button, #layer input, #layer select, #layer textarea').forEach(function (b) {
        if (!b.getClientRects().length || b.closest('[hidden]')) return;
        var r = b.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return;
        if (b.matches('.t-body, .h-body, .wd, .mc')) return; /* large row targets whose box is the row */
        if (b.matches('input, textarea') && b.parentElement.getBoundingClientRect().height >= 43.5) return; /* the field box is the target */
        if (r.height < 43.5 || r.width < 43.5) out.push('SMALL ' + desc(b) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
      });
    }
    /* MIXED: a flex or grid box whose sentence is split into separate items (text node beside an inline .num/b/mark) */
    document.querySelectorAll('#app *, #layer *, #sidebar *, #topbar *, #mheader *').forEach(function (el) {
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

  Y.KEYS = KEYS;
})();
