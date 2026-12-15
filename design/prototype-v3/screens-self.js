/* «يومي» V3-00 — screens: الجلسات (تركيز / تنفّس / تأمل)، رسالتي ورؤيتي، المراجعة، الإعدادات، مساعد يومي الموسّع.
   Overlays: شاشة الجلسة الغامرة، لوحة المساعد، نافذة التأكيد. Shared bar: «العودة إلى الجلسة».
   The session runs on the real clock (Date.now), so pause, resume and +5 work; only its nodes are patched each tick. */
(function () {
  'use strict';
  var ic = Y.ic, n = Y.n, ui = Y.ui, S = Y.s;

  /* ---------------- Session engine ---------------- */
  Y.setup = { focus: 50, task: 't2', breathFirst: false, breathDur: 5, medDur: 10, bell: 'mid' };
  Y.sess = null;
  function method(id) { return D.breath.filter(function (b) { return b.id === id; })[0] || D.breath[0]; }
  function elapsed() { var s = Y.sess; if (!s) return 0; return ((s.pausedAt || Date.now()) - s.start - s.pausedTotal) / 1000; }
  Y.sessLeft = function () { return Y.sess ? Math.max(0, Y.sess.total - elapsed()) : 0; };
  function mmss(sec) { sec = Math.max(0, Math.round(sec)); var m = Math.floor(sec / 60), s = sec % 60; return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s; }
  function endAt() { return D.hm(D.now.min + Math.ceil(Y.sessLeft() / 60)); }
  function kindName(k) { return k === 'focus' ? 'تركيز' : k === 'breath' ? 'تنفّس' : 'تأمل'; }
  function phasesOf(bm) {
    if (bm.phases) return [['شهيق', 4], ['ثانٍ', 1], ['زفير طويل', 8]];
    var rr = bm.ratio.split(':').map(Number), unit = 60 / bm.rate / (rr[0] + rr[1]);
    return [['شهيق', Math.round(rr[0] * unit * 10) / 10], ['زفير', Math.round(rr[1] * unit * 10) / 10]];
  }
  function newSess(kind, mins, o) {
    o = o || {};
    return { kind: kind, total: mins * 60, start: Date.now() - (o.ago || 0) * 1000, pausedAt: null, pausedTotal: 0, task: kind === 'focus' ? (o.task !== undefined ? o.task : Y.setup.task) : null,
      method: o.method || S.method || 'calm', bell: o.bell || Y.setup.bell, min: !!o.min, sound: true, then: o.then || null };
  }
  /* start a session and show it full screen */
  Y.acts['sess-start'] = function (t) {
    var kind = t.getAttribute('data-kind') || 'focus', mins = +(t.getAttribute('data-dur') || (kind === 'focus' ? Y.setup.focus : kind === 'breath' ? Y.setup.breathDur : Y.setup.medDur));
    var task = t.getAttribute('data-task'), meth = t.getAttribute('data-method') || (kind === 'breath' ? (S.method || 'calm') : null);
    if (Y.sess && !confirmReplace()) return;
    var then = null;
    if (kind === 'focus' && (t.getAttribute('data-breath-first') === '1' || (Y.setup.breathFirst && !t.hasAttribute('data-dur') && !task))) {
      then = { kind: 'focus', mins: mins, task: task || Y.setup.task };
      kind = 'breath'; mins = +(t.getAttribute('data-bdur') || 1); meth = 'focus';
    }
    Y.sess = newSess(kind, mins, { task: task || undefined, method: meth, then: then });
    if (t.closest('[data-overlay="task"]')) { delete S.task; Y.stack = Y.stack.filter(function (x) { return x !== 'task'; }); }
    delete S.step; delete S.sess;
    Y.open('run=' + kind, t.closest('[data-overlay="task"]') ? (document.querySelector('#content [data-act="sess-start"]') || document.getElementById('content')) : t);
  };
  function confirmReplace() { Y.toast('جلسة ' + kindName(Y.sess.kind) + ' جارية. تُنهى أولاً، أو يُعاد إليها من الشريط'); return false; }
  Y.acts['sess-pause'] = function () {
    var s = Y.sess; if (!s) return;
    if (s.pausedAt) { s.pausedTotal += Date.now() - s.pausedAt; s.pausedAt = null; } else s.pausedAt = Date.now();
    Y.render({ keepScroll: true });
    Y.toast(s.pausedAt ? 'أُوقفت الجلسة مؤقتاً' : 'استُؤنفت الجلسة');
  };
  Y.acts['sess-extend'] = function () { if (!Y.sess) return; Y.sess.total += 300; tick(); Y.toast('مُدّدت الجلسة 5 دقائق، وتنتهي عند ' + endAt()); };
  Y.acts['sess-sound'] = function () { if (!Y.sess) return; Y.sess.sound = !Y.sess.sound; Y.render({ keepScroll: true }); };
  Y.acts['sess-min'] = function () { Y.close('run'); };
  Y.acts['sess-back'] = function (t) { if (!Y.sess) return; Y.sess.min = false; delete S.sess; Y.open('run=' + Y.sess.kind, t); };
  /* «إنهاء»: focus and meditation are saved to today's totals (with «تراجع»); breathing asks how it felt first */
  Y.acts['sess-end'] = function () {
    var s = Y.sess; if (!s) return;
    if (s.kind === 'breath' && !s.then) { s.pausedAt = s.pausedAt || Date.now(); S.step = 'after'; Y.render({ keepScroll: true }); Y.focusIn('run'); return; }
    finish(false);
  };
  Y.acts['sess-save'] = function () { finish(false); };
  Y.acts['sess-skip'] = function () { var s = Y.sess; Y.sess = null; endView(); Y.render({ keepScroll: true }); Y.toast('لم تُحفظ جلسة ' + kindName(s.kind)); };
  function endView() { delete S.step; delete S.sess; delete S.run; Y.stack = Y.stack.filter(function (x) { return x !== 'run'; }); }
  function finish(auto) {
    var s = Y.sess; if (!s) return;
    var mins = Math.max(1, Math.round(elapsed() / 60)), task = s.task && D.findTask(s.task);
    if (s.then) { /* breathing first, then the focus session */
      var nx = s.then, wasMin = !!s.min || !S.run;
      Y.sess = newSess(nx.kind, nx.mins, { task: nx.task, min: wasMin });
      if (wasMin) { /* minimised warm-up: the focus session starts in the bar, never hidden */
        delete S.run; delete S.step; S.sess = 'min'; Y.stack = Y.stack.filter(function (x) { return x !== 'run'; });
        Y.render({ keepScroll: true }); Y.toast('انتهى التنفّس، وبدأت جلسة التركيز. العودة إليها من الشريط');
        return;
      }
      S.run = nx.kind; delete S.sess; Y.render({ keepScroll: true }); Y.focusIn('run'); Y.toast('انتهى التنفّس، وبدأت جلسة التركيز');
      return;
    }
    Y.sess = null; endView();
    var from = D.hm(D.now.min - mins), to = D.now.time;
    var label = s.kind === 'focus' ? 'حُفظت جلسة تركيز ' + Y.minsLabel(mins) + (task ? ' على «' + task.title + '»' : '') : s.kind === 'breath' ? 'حُفظت جلسة تنفّس ' + Y.minsLabel(mins) : 'حُفظت جلسة تأمل ' + Y.minsLabel(mins);
    Y.mutate((auto ? 'اكتملت الجلسة. ' : '') + label, function () {
      if (s.kind === 'focus') { D.focus.today += mins; D.focus.sessions.push({ from: from, to: to, t: task ? task.title : 'بلا مهمة', min: mins }); }
      else if (s.kind === 'breath') D.mind.breath += mins; else D.mind.med += mins;
    });
    var op = document.querySelector('[data-act="sess-start"]'); if (op) op.focus({ preventScroll: true });
  }
  /* Esc or the minimise button keeps the session running and shows the bar on every screen */
  var baseClose = Y.close;
  Y.close = function (k, o) {
    if (k === 'run' && Y.sess) {
      if (S.step === 'after') { S.step = undefined; delete S.step; }
      Y.sess.min = true; S.sess = 'min';
    }
    return baseClose(k, o);
  };
  /* A typed «حذف» never outlives its dialog: Cancel, Esc, the backdrop, navigation and Back all clear it */
  var baseRender = Y.render;
  Y.render = function (o) { if (Y.stack.indexOf('confirm') < 0 && Y.drafts.confirm) delete Y.drafts.confirm; return baseRender(o); };
  /* Navigation keeps the session; Back to the expanded assistant remembers where it came from */
  var baseGo = Y.go;
  Y.go = function (spec, o) { if (spec.split('&')[0] === 'ask' && S.screen !== 'ask') Y.lastScreen = S.screen; return baseGo(spec, o); };

  /* The ball grows on the inhale, holds, and shrinks on the exhale, timed by the chosen method's phases */
  function orbScale(bm, e) {
    if (document.documentElement.classList.contains('reduce') || matchMedia('(prefers-reduced-motion: reduce)').matches) return 0.9;
    var ph = phasesOf(bm), cyc = ph.reduce(function (a, p) { return a + p[1]; }, 0), into = e % cyc, acc = 0, i = 0;
    while (i < ph.length - 1 && into >= acc + ph[i][1]) { acc += ph[i][1]; i++; }
    var p = Math.min(1, (into - acc + 0.5) / ph[i][1]), name = ph[i][0];
    var top = ph.length > 2 ? 0.92 : 1; /* the physiological sigh tops up with a second short inhale */
    return name === 'شهيق' ? 0.72 + (top - 0.72) * p : name === 'ثانٍ' ? 0.92 + 0.08 * p : 1 - 0.28 * p;
  }
  var t0 = Date.now();
  function tickPreview() {
    var o = document.querySelector('[data-tick="orb"]');
    if (o) o.style.setProperty('--s', orbScale(method(o.getAttribute('data-method')), (Date.now() - t0) / 1000));
  }
  function tick() {
    tickPreview();
    var s = Y.sess; if (!s) return;
    var left = Y.sessLeft();
    if (left <= 0 && !s.pausedAt) {
      if (s.kind === 'breath' && !s.then && S.run) { s.pausedAt = Date.now(); S.step = 'after'; Y.render({ keepScroll: true }); return; }
      finish(true); return;
    }
    var txt = mmss(left), pct = Math.round((1 - left / s.total) * 100);
    document.querySelectorAll('[data-tick="left"]').forEach(function (el) { el.textContent = txt; });
    document.querySelectorAll('[data-tick="end"]').forEach(function (el) { el.textContent = endAt(); });
    document.querySelectorAll('[data-tick="ring"]').forEach(function (el) { el.setAttribute('stroke-dasharray', pct + ' 100'); });
    document.querySelectorAll('[data-tick="bar"]').forEach(function (el) { el.style.setProperty('--p', pct + '%'); });
    if (s.kind === 'breath') {
      var ball = document.querySelector('.im-orb'); if (ball) ball.style.setProperty('--s', orbScale(method(s.method), elapsed()));
      var ph = phasesOf(method(s.method)), cyc = ph.reduce(function (a, p) { return a + p[1]; }, 0), e = elapsed(), into = e % cyc, i = 0, acc = 0;
      while (i < ph.length - 1 && into >= acc + ph[i][1]) { acc += ph[i][1]; i++; }
      var lab = document.querySelector('[data-tick="phase"]'), cnt = document.querySelector('[data-tick="count"]'), cy = document.querySelector('[data-tick="cycle"]');
      if (lab && lab.textContent !== ph[i][0]) lab.textContent = ph[i][0];
      if (cnt) cnt.textContent = Math.max(1, Math.ceil(acc + ph[i][1] - into));
      if (cy) cy.textContent = Math.min(Math.floor(e / cyc) + 1, Math.round(s.total / cyc)) + ' من ' + Math.round(s.total / cyc);
      document.querySelectorAll('.phases > span').forEach(function (el, j) { el.classList.toggle('on', j === i); });
    }
  }
  setInterval(tick, 500);
  Y.inits.push(function () {
    /* A session in the URL starts 10 min 48 s in, so a capture shows 39:12 left of 50 minutes */
    var k = S.run || (S.sess === 'min' ? (S.mode || 'focus') : null);
    if (!k || ['focus', 'breath', 'meditate'].indexOf(k) < 0) { delete S.run; delete S.sess; return; }
    var mins = k === 'focus' ? 50 : k === 'breath' ? 5 : 10, ago = k === 'focus' ? 648 : k === 'breath' ? 70 : 200;
    Y.sess = newSess(k, mins, { ago: ago, method: S.method || 'calm', min: !S.run });
    if (!S.run) S.sess = 'min';
  });

  /* «العودة إلى الجلسة» bar, under every screen while a session is minimised */
  ui.sessBar = function () {
    var s = Y.sess; if (!s || !s.min || S.run) return '';
    var task = s.task && D.findTask(s.task);
    var t = kindName(s.kind) + (s.kind === 'focus' && task ? ': ' + task.title : s.kind === 'breath' ? ' · ' + method(s.method).name : '');
    return '<div class="sess-bar glass" role="region" aria-label="جلسة جارية"><span class="sb-ico">' + ic(s.kind === 'focus' ? 'timer' : s.kind === 'breath' ? 'wind' : 'leaf', 'ic-sm') + '</span>' +
      '<span class="sb-t"><b>' + n(t) + '</b><span>' + (s.pausedAt ? 'موقوفة مؤقتاً · ' : 'متبقٍ ') + '<span class="num" data-tick="left">' + mmss(Y.sessLeft()) + '</span></span></span>' +
      '<button class="icon-btn" type="button" data-act="sess-pause" aria-label="' + (s.pausedAt ? 'استئناف الجلسة' : 'إيقاف الجلسة مؤقتاً') + '">' + ic(s.pausedAt ? 'play' : 'pause', 'ic-sm') + '</button>' +
      '<button class="btn btn-primary btn-sm" type="button" data-act="sess-back">العودة إلى الجلسة</button></div>';
  };

  /* ---------------- الجلسات ---------------- */
  function modeSwitch(m) {
    return '<div class="seg seg-lg" role="tablist" aria-label="نوع الجلسة">' + [['focus', 'تركيز', 'timer'], ['breath', 'تنفّس', 'wind'], ['meditate', 'تأمل', 'leaf']].map(function (x) {
      return '<button type="button" role="tab" data-set="mode=' + (x[0] === 'focus' ? '' : x[0]) + '&method=" aria-selected="' + (m === x[0]) + '">' + ic(x[2], 'ic-sm') + x[1] + '</button>';
    }).join('') + '</div>';
  }
  Y.acts.setup = function (t) {
    var k = t.getAttribute('data-k'), v = t.getAttribute('data-v');
    if (k === 'focus') Y.setup.focus = Math.max(5, Math.min(180, v.charAt(0) === '+' || v.charAt(0) === '-' ? Y.setup.focus + +v : +v));
    else if (k === 'breathFirst') Y.setup.breathFirst = !Y.setup.breathFirst;
    else if (k === 'breathDur' || k === 'medDur') { Y.setup[k] = +v; if (k === 'medDur' && +v <= 5 && Y.setup.bell === 'five') Y.setup.bell = 'mid'; }
    else if (k === 'bell' && v === 'five' && Y.setup.medDur <= 5) return;
    else Y.setup[k] = v;
    Y.render({ keepScroll: true });
  };
  Y.acts['setup-task'] = function (sel) { Y.setup.task = sel.value || null; Y.render({ keepScroll: true }); };
  Y.acts['setup-mins'] = function (inp) { var v = parseInt(inp.value, 10); if (v >= 5 && v <= 180) Y.setup.focus = v; else Y.fieldErr(inp, 'من 5 إلى 180 دقيقة'); Y.render({ keepScroll: true }); };
  function sessionsToday() {
    var rows = D.focus.sessions.map(function (x) { return '<div class="log-row"><span class="lr-d num">' + x.from + ' – ' + x.to + '</span><span class="lr-v">' + n(x.t) + '</span><span class="pill ok">' + n(x.min + ' د') + '</span></div>'; });
    if (Y.sess && Y.sess.kind === 'focus') { var tk = Y.sess.task && D.findTask(Y.sess.task); rows.push('<div class="log-row"><span class="lr-d num">' + D.now.time + ' –</span><span class="lr-v">' + n(tk ? tk.title : 'بلا مهمة') + '</span><span class="pill warm">' + (Y.sess.pausedAt ? 'موقوفة' : 'جارية') + '</span></div>'); }
    return rows.join('');
  }
  function focusMode() {
    var hrs = [0, 10, 35, 80, 100, 72, 30, 15, 40, 55, 25, 10, 0, 5, 0], f = Y.setup.focus;
    var open = D.todayTasks().filter(function (t) { return !t.done; });
    var custom = [25, 50, 90].indexOf(f) < 0;
    return '<div class="grid-2" style="grid-template-columns:minmax(0,1.2fr) minmax(0,1fr)"><div class="stack">' +
      '<section class="card" aria-labelledby="fs-h"><div class="card-head"><h2 class="card-title" id="fs-h">جلسة جديدة</h2><span class="count">' + n(D.focus.today + ' من ' + D.focus.goal + ' د اليوم') + '</span></div>' +
        '<div class="focus-start"><div class="ring-wrap big"><svg class="ring" viewBox="0 0 52 52" aria-hidden="true"><circle class="trk" cx="26" cy="26" r="22"/><circle class="val acc" cx="26" cy="26" r="22" pathLength="100" stroke-dasharray="100 100"/></svg><div class="ring-c"><b class="num">' + f + '</b><span>دقيقة</span></div></div>' +
        '<div class="fs-r"><div class="opts" role="radiogroup" aria-label="المدة">' + [25, 50, 90].map(function (m) { return '<button class="opt" type="button" role="radio" data-act="setup" data-k="focus" data-v="' + m + '" aria-checked="' + (m === f) + '">' + n(m + ' د') + '</button>'; }).join('') +
          '<span class="opt-note' + (custom ? ' on' : '') + '">' + (custom ? 'مخصّصة' : 'أو بالأزرار') + '</span></div>' +
        '<div class="stepper" role="group" aria-label="تعديل المدة"><button class="btn btn-ghost btn-sm" type="button" data-act="setup" data-k="focus" data-v="-5" aria-label="إنقاص 5 دقائق"><span class="num ltr">−5</span></button><label class="sr" for="fm">الدقائق</label><input class="input num" id="fm" inputmode="numeric" value="' + f + '" data-change="setup-mins"><button class="btn btn-ghost btn-sm" type="button" data-act="setup" data-k="focus" data-v="+5" aria-label="زيادة 5 دقائق"><span class="num ltr">+5</span></button></div>' +
        '<div class="select-wrap"><label class="sr" for="ft">المهمة</label><select class="select" id="ft" data-change="setup-task">' + open.map(function (t) { return '<option value="' + t.id + '"' + (Y.setup.task === t.id ? ' selected' : '') + '>' + Y.esc(t.title) + '</option>'; }).join('') + '<option value=""' + (!Y.setup.task ? ' selected' : '') + '>بلا مهمة</option></select>' + ic('down', 'ic-sm') + '</div>' +
        '<div class="set-row" style="min-height:44px;padding:0;border:0"><div class="sr-t"><b>جلسة تنفّس أولاً</b><span>دقيقة واحدة بأسلوب «تركيز»، ثم يبدأ التركيز</span></div><button class="switch" type="button" role="switch" data-act="setup" data-k="breathFirst" data-v="1" aria-checked="' + Y.setup.breathFirst + '" aria-label="جلسة تنفّس أولاً"></button></div>' +
        '<div class="row"><button class="btn btn-primary btn-lg" type="button" data-act="sess-start" data-kind="focus">' + ic('play') + 'بدء ' + n(Y.minsLabel(f)) + '</button><span class="muted" style="font-size:var(--fs-sm)">تنتهي عند ' + n(D.hm(D.now.min + f + (Y.setup.breathFirst ? 1 : 0))) + '</span></div></div></div></section>' +
      '<section class="card" aria-labelledby="fp-h"><div class="card-head"><h2 class="card-title" id="fp-h">الخطط</h2></div>' +
        [['صباح عميق', '90 د تركيز', '1:30', 'data-dur="90"'], ['دفعة قصيرة', '25 د تركيز على المهمة المختارة', '0:25', 'data-dur="25"'], ['قبل الاجتماع', 'تنفّس دقيقتان · ثم تركيز 45 د', '0:47', 'data-dur="45" data-breath-first="1" data-bdur="2"']].map(function (p) {
          return '<div class="plan-row"><span class="h-ico">' + ic('timer') + '</span><div class="pr-t"><b>' + p[0] + '</b><span>' + n(p[1]) + '</span></div><span class="num muted">' + p[2] + '</span><button class="btn btn-ghost btn-sm" type="button" data-act="sess-start" data-kind="focus" ' + p[3] + ' aria-label="بدء ' + p[0] + '">' + ic('play', 'ic-sm') + 'بدء</button></div>';
        }).join('') + '</section>' +
    '</div><div class="stack">' +
      '<section class="card" aria-labelledby="fsc-h"><div class="card-head"><h2 class="card-title sm" id="fsc-h">درجة التركيز</h2><span class="count">أمس</span></div>' +
        '<div class="gauge" role="img" aria-label="درجة أمس ' + D.focus.score + ' من 100"><svg viewBox="0 0 180 104" aria-hidden="true"><path class="trk" d="M14 94a76 76 0 0 1 152 0"/><path class="val" d="M14 94a76 76 0 0 1 152 0" pathLength="100" stroke-dasharray="' + D.focus.score + ' 100"/></svg><div class="g-c"><b class="num">' + D.focus.score + '</b><span>من ' + n(100) + '</span></div></div>' +
        '<p class="note-line" style="margin-top:8px;justify-content:center">' + ic('info', 'ic-xs') + 'من المدة المخططة، والانقطاعات، وإكمال المهمة.</p></section>' +
      '<section class="card" aria-labelledby="fh-h"><div class="card-head"><h2 class="card-title sm" id="fh-h">توزيع الساعات</h2><span class="count">آخر ' + n(14) + ' يوماً</span></div>' +
        '<div class="hours24" role="img" aria-label="أعلى تركيز بين 9 و11 صباحاً">' + hrs.map(function (v) { return '<i' + (v ? '' : ' class="z"') + ' style="--p:' + Math.max(v, 3) + '%"></i>'; }).join('') + '</div>' +
        '<div class="hours24-l">' + hrs.map(function (v, i) { return '<span class="num">' + (i % 2 ? '' : 6 + i) + '</span>'; }).join('') + '</div></section>' +
      '<section class="card sess-list" aria-labelledby="fl-h"><div class="card-head"><h2 class="card-title sm" id="fl-h">جلسات اليوم</h2><span class="count">' + n(D.focus.today + ' د') + '</span></div>' + sessionsToday() + '</section>' +
    '</div></div>';
  }
  function breathMode(sel) {
    var cur = method(sel), bd = Y.setup.breathDur;
    var mins = [5, 3, 0, 6, 4, 'r', D.mind.breath];
    var days = ['أربعاء', 'خميس', 'جمعة', 'سبت', 'أحد', 'اثنين', 'ثلاثاء'];
    var tot = mins.reduce(function (a, m) { return a + (m === 'r' ? 0 : m); }, 0);
    return '<div class="grid-2" style="grid-template-columns:minmax(0,1fr) minmax(0,1.5fr)"><div class="stack">' +
      '<section class="card" aria-labelledby="bs-h"><div class="card-head"><h2 class="card-title" id="bs-h">' + cur.name + '</h2><span class="count">' + n(cur.ratio) + (cur.phases ? ' ث' : '') + ' · ' + n(cur.rate) + ' أنفاس/د</span></div>' +
        '<div class="orb-wrap" aria-hidden="true"><div class="orb" data-tick="orb" data-method="' + Y.esc(cur.id) + '"></div></div>' +
        '<div class="opts" role="radiogroup" aria-label="المدة" style="justify-content:center">' + [1, 3, 5, 10].map(function (m) { return '<button class="opt" type="button" role="radio" data-act="setup" data-k="breathDur" data-v="' + m + '" aria-checked="' + (m === bd) + '">' + n(m + ' د') + '</button>'; }).join('') + '</div>' +
        '<div class="row" style="justify-content:center;margin-top:14px"><button class="btn btn-primary btn-lg" type="button" data-act="sess-start" data-kind="breath" data-dur="' + bd + '" data-method="' + cur.id + '">' + ic('play') + 'بدء ' + n(bd === 1 ? 'دقيقة' : bd + (bd < 11 && bd > 2 ? ' دقائق' : ' دقيقة')) + '</button></div>' +
        '<p class="note-line" style="margin-top:14px">' + ic('info', 'ic-xs') + n(D.breathSafety) + '</p></section>' +
      '<section class="card" aria-labelledby="b7-h"><div class="card-head"><h2 class="card-title sm" id="b7-h">آخر ' + n(7) + ' أيام</h2><span class="count">' + n(tot + ' دقيقة') + '</span></div>' +
        '<div class="bars7" role="img" aria-label="دقائق التنفّس في آخر سبعة أيام">' + mins.map(function (m, i) { return '<div class="b' + (i === 6 ? ' today' : '') + (m === 0 || m === 'r' ? ' zero' : '') + '"><em class="num">' + (m === 'r' ? '—' : m) + '</em><i style="--p:' + (m === 'r' ? 3 : Math.min(100, Math.max(m / 6 * 100, 3))) + '%"></i><span>' + days[i] + '</span></div>'; }).join('') + '</div></section>' +
    '</div><section class="card" aria-labelledby="bm-h"><div class="card-head"><h2 class="card-title" id="bm-h">الأساليب <span class="count">' + n(7) + '</span></h2></div>' +
      '<div class="method-grid" role="radiogroup" aria-label="أسلوب التنفّس">' + D.breath.map(function (b) {
        return '<button class="method" type="button" role="radio" data-set="method=' + b.id + '" aria-checked="' + (b.id === cur.id) + '"><span class="m-h"><b>' + b.name + '</b><span class="m-r num">' + b.ratio + (b.phases ? ' ث' : '') + ' · ' + b.rate + '/د</span></span>' +
          '<p><strong>متى:</strong> ' + b.when + '</p><p><strong>قد يساعد على:</strong> ' + b.may + '</p></button>';
      }).join('') + '</div></section></div>';
  }
  function meditateMode() {
    var md = Y.setup.medDur, bell = Y.setup.bell;
    return '<div class="grid-2" style="grid-template-columns:minmax(0,1.2fr) minmax(0,1fr)"><section class="card" aria-labelledby="md-h"><div class="card-head"><h2 class="card-title" id="md-h">تأمل صامت</h2><span class="count">' + n(D.mind.med + ' د اليوم') + '</span></div>' +
        '<div class="still" aria-hidden="true"><i></i></div>' +
        '<div class="field"><span class="field-label" id="mdd-l">المدة</span><div class="opts" role="radiogroup" aria-labelledby="mdd-l">' + [5, 10, 15, 20].map(function (m) { return '<button class="opt" type="button" role="radio" data-act="setup" data-k="medDur" data-v="' + m + '" aria-checked="' + (m === md) + '">' + n(m + ' د') + '</button>'; }).join('') + '</div></div>' +
        '<div class="field" style="margin-top:14px"><span class="field-label" id="mdb-l">الجرس</span><div class="seg" role="radiogroup" aria-labelledby="mdb-l">' + [['none', 'بلا'], ['mid', 'في المنتصف'], ['five', 'كل ' + n(5) + ' د']].map(function (b) { var off = b[0] === 'five' && md <= 5; return '<button type="button" role="radio" data-act="setup" data-k="bell" data-v="' + b[0] + '" aria-checked="' + (bell === b[0]) + '"' + (off ? ' disabled aria-disabled="true"' : '') + '>' + b[1] + '</button>'; }).join('') + '</div>' + (md <= 5 ? '<span class="field-hint">«كل ' + n(5) + ' د» لا يناسب جلسة من ' + n(5) + ' دقائق.</span>' : '') + '</div>' +
        '<div class="row" style="margin-top:18px"><button class="btn btn-primary btn-lg" type="button" data-act="sess-start" data-kind="meditate" data-dur="' + md + '">' + ic('play') + 'بدء ' + n(md + (md === 10 || md === 5 ? ' دقائق' : ' دقيقة')) + '</button></div>' +
        '<p class="note-line" style="margin-top:14px">' + ic('info', 'ic-xs') + 'التأمل تمرين انتباه وليس علاجاً.</p></section>' +
      '<div class="stack"><details class="disclosure card flat" style="padding:0" open><summary>' + ic('book', 'ic-sm') + 'كيف أتأمل؟' + ic('down', 'ic-sm') + '</summary><div class="d-body"><ol style="list-style:decimal;padding-inline-start:20px;display:flex;flex-direction:column;gap:6px;font-size:var(--fs-sm);color:var(--ink-2)">' +
        '<li>جلسة مريحة، والظهر معتدل، والعينان مغمضتان أو تنظران إلى الأسفل.</li><li>ملاحظة النفَس عند الأنف أو البطن، دون تغييره.</li><li>إذا شرد الانتباه، يُلاحَظ ذلك بلطف ويعود إلى النفَس.</li><li>عند الجرس الأخير، لحظة هدوء قبل النهوض.</li></ol></div></details>' +
        '<section class="card sess-list" aria-labelledby="ml-h"><div class="card-head"><h2 class="card-title sm" id="ml-h">آخر الجلسات</h2></div>' +
          [['اليوم 07:35', D.mind.med + ' د · بلا جرس'], ['الاثنين 14', '10 د · في المنتصف'], ['الأحد 13', '10 د · في المنتصف'], ['السبت 12', '15 د · كل 5 د']].map(function (l) { return '<div class="log-row"><span class="lr-d">' + n(l[0]) + '</span><span class="lr-v">' + n(l[1]) + '</span></div>'; }).join('') + '</section></div></div>';
  }
  Y.screens.sessions = { render: function (s) {
    var m = s.mode === 'breath' ? 'breath' : s.mode === 'meditate' ? 'meditate' : 'focus';
    var sub = { focus: n(D.focus.today + ' من ' + D.focus.goal + ' دقيقة اليوم') + '<span class="sep">|</span>درجة أمس ' + n(D.focus.score), breath: n(D.mind.breath + ' دقائق اليوم') + '<span class="sep">|</span>' + n('7 أساليب'), meditate: n(D.mind.med + ' دقائق اليوم') + '<span class="sep">|</span>' + n('4 جلسات هذا الأسبوع') }[m];
    return '<section class="screen" aria-labelledby="ph">' + ui.head({ title: 'الجلسات', sub: sub, actions: modeSwitch(m) }) +
      '<div class="section">' + (m === 'breath' ? breathMode(s.method || 'calm') : m === 'meditate' ? meditateMode() : focusMode()) + '</div></section>';
  } };

  /* ---------------- Immersive session view ---------------- */
  Y.overlays.run = function () {
    var s = Y.sess;
    if (!s) return '';
    var top = function (label, icon) {
      return '<div class="im-top"><span class="im-k">' + ic(icon, 'ic-sm') + label + '</span><div class="row" style="gap:8px;flex-wrap:nowrap">' +
        '<button class="im-btn" type="button" data-act="sess-sound" aria-pressed="' + s.sound + '" aria-label="صوت الجرس">' + ic('volume', 'ic-sm') + '</button>' +
        '<button class="im-btn" type="button" data-act="sess-min" aria-label="تصغير والعودة، وتبقى الجلسة جارية">' + ic('min', 'ic-sm') + '</button></div></div>';
    };
    var pause = '<button class="btn im-solid" type="button" data-act="sess-pause">' + ic(s.pausedAt ? 'play' : 'pause') + (s.pausedAt ? 'استئناف' : 'إيقاف مؤقت') + '</button>';
    var paused = s.pausedAt ? '<p class="im-paused" role="status">موقوفة مؤقتاً</p>' : '';
    var h = '<div class="immersive' + (s.pausedAt ? ' is-paused' : '') + '" role="dialog" aria-modal="true" aria-labelledby="im-h" data-overlay="run">';
    var bm = method(s.method);
    if (S.step === 'after') {
      var mins = Math.max(1, Math.round(elapsed() / 60));
      h += top('بعد الجلسة', 'wind') + '<div class="im-mid"><h2 class="im-task" id="im-h" tabindex="-1">كيف الشعور الآن؟</h2><p class="im-sub">' + n(mins + (mins === 1 ? ' دقيقة' : ' دقائق')) + ' بأسلوب «' + bm.name + '»</p>' +
        '<div class="faces im-faces" role="radiogroup" aria-label="الشعور بعد الجلسة">' + [['face1', 'أسوأ'], ['face3', 'كما هو'], ['face4', 'أفضل قليلاً'], ['face5', 'أفضل بكثير']].map(function (f, i) {
          return '<button type="button" role="radio" aria-checked="' + (i === 2) + '">' + ic(f[0]) + f[1] + '</button>';
        }).join('') + '</div></div><div class="im-actions"><button class="btn im-solid" type="button" data-act="sess-save">' + ic('check') + 'حفظ</button><button class="btn im-ghost" type="button" data-act="sess-skip">تخطٍّ دون حفظ</button></div>';
    } else if (s.kind === 'breath') {
      var ph = phasesOf(bm), cyc = ph.reduce(function (a, p) { return a + p[1]; }, 0), total = Math.round(s.total / cyc);
      h += top('تنفّس · ' + bm.name + (s.then ? ' · ثم تركيز' : ''), 'wind') + '<div class="im-mid"><div class="im-orb"><div class="im-c"><h2 class="im-phase" id="im-h" tabindex="-1" data-tick="phase">' + ph[0][0] + '</h2><span class="im-count num" data-tick="count">' + Math.ceil(ph[0][1]) + '</span></div></div>' +
        '<div class="phases" aria-label="مراحل النفَس">' + ph.map(function (p, i) { return '<span' + (i === 0 ? ' class="on"' : '') + ' style="--f:' + p[1] + '"><i></i><b>' + p[0] + ' ' + n(String(p[1])) + ' ث</b></span>'; }).join('') + '</div>' +
        '<p class="im-meta"><span>الدورة <span class="num" data-tick="cycle">1 من ' + total + '</span></span><span>متبقٍ <span class="num" data-tick="left">' + mmss(Y.sessLeft()) + '</span></span></p>' + paused + '</div>' +
        '<div class="im-actions"><button class="btn im-ghost" type="button" data-act="sess-end">' + (s.then ? 'تخطّي إلى التركيز' : 'إنهاء') + '</button>' + pause + '</div>';
    } else if (s.kind === 'meditate') {
      var bellTxt = s.bell === 'none' ? 'بلا جرس' : s.bell === 'five' ? 'الجرس كل 5 د' : 'الجرس في المنتصف';
      h += top('تأمل صامت', 'leaf') + '<div class="im-mid"><span class="im-sub">متبقٍ</span><h2 class="im-time num" id="im-h" tabindex="-1" data-tick="left">' + mmss(Y.sessLeft()) + '</h2><p class="im-sub">من ' + n(mmss(s.total)) + ' · ' + n(bellTxt) + '</p>' +
        '<div style="margin-top:28px"><div class="medline" role="img" aria-label="تقدّم الجلسة"><i data-tick="bar" style="--p:' + Math.round((1 - Y.sessLeft() / s.total) * 100) + '%"></i>' + (s.bell === 'mid' ? '<b style="--x:50%"></b>' : '') + '</div><div class="medline-l"><span class="num">0:00</span>' + (s.bell === 'mid' ? '<span>الجرس</span>' : '<span></span>') + '<span class="num">' + mmss(s.total) + '</span></div></div>' +
        '<p class="im-sub" style="margin-top:24px;max-width:42ch">ملاحظة النفَس، والعودة إليه بلطف كلما شرد الانتباه.</p>' + paused + '</div>' +
        '<div class="im-actions"><button class="btn im-ghost" type="button" data-act="sess-end">إنهاء وحفظ</button>' + pause + '</div>';
    } else {
      var task = s.task && D.findTask(s.task), nx = ui.planToday().main, pct = Math.round((1 - Y.sessLeft() / s.total) * 100);
      h += top('تركيز', 'timer') + '<div class="im-mid"><div class="im-ring"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="trk" cx="50" cy="50" r="46"/><circle class="val" cx="50" cy="50" r="46" pathLength="100" data-tick="ring" stroke-dasharray="' + pct + ' 100"/></svg>' +
        '<div class="im-c"><span class="im-sub">متبقٍ</span><h2 class="im-time num" id="im-h" tabindex="-1" data-tick="left">' + mmss(Y.sessLeft()) + '</h2><span class="im-sub">تنتهي عند <span class="num" data-tick="end">' + endAt() + '</span></span></div></div>' +
        '<p class="im-task">' + n(task ? task.title : 'تركيز بلا مهمة') + '</p><p class="im-meta"><span>' + n(Math.round(s.total / 60) + ' د') + ' · ' + (D.focus.sessions.length ? 'الجلسة ' + (D.focus.sessions.length === 1 ? 'الثانية' : n(D.focus.sessions.length + 1)) + ' اليوم' : 'أول جلسة اليوم') + '</span><span>التالي: ' + n(nx.x + ' ' + nx.t) + '</span></p>' + paused + '</div>' +
        '<div class="im-actions"><button class="btn im-ghost" type="button" data-act="sess-end">إنهاء وحفظ</button><button class="btn im-ghost" type="button" data-act="sess-extend"><span class="num ltr">+5</span> تمديد</button>' + pause + '</div>';
    }
    return h + '</div>';
  };

  /* ---------------- رسالتي ورؤيتي ---------------- */
  Y.screens.mission = { render: function () {
    var G = function (id) { var g = D.goal(id); return [g.title, g.p, 'goals&goal=' + id]; }, H = function (id) { var h = D.habit(id); return [h.title, h.strength, 'habit&habit=' + id]; };
    var t5 = D.findTask('t5');
    var areas = [['brief', 'العمل والتطور المهني', [G('g1'), G('g3')]], ['feet', 'الصحة', [G('g5'), H('h9')]],
      ['users', 'الأهل والأصدقاء', [G('g6')].concat(t5 ? [[t5.title, t5.done ? 100 : 0, 'tasks&task=t5']] : [])], ['book', 'التعلّم', [G('g4'), H('h4')]], ['archive', 'المال', [G('g2')]]];
    return '<section class="screen" aria-labelledby="ph">' + ui.msw('progress') +
      ui.head({ eyebrow: 'الخطة حتى ' + n('31 ديسمبر 2031'), title: 'رسالتي ورؤيتي', sub: 'آخر تعديل ' + n('2 نوفمبر 2026') }) +
      '<section class="card mission-card section">' +
        '<div class="mission-sec"><div class="mission-label">' + ic('quote', 'ic-sm') + 'الرسالة</div><p class="mission-text">' + D.mission + '</p></div><hr class="mission-hr">' +
        '<div class="mission-sec"><div class="mission-label">' + ic('compass', 'ic-sm') + 'الرؤية ' + n(2031) + '</div><p class="vision-text">' + n(D.vision) + '</p></div><hr class="mission-hr">' +
        '<div class="mission-sec"><div class="mission-label">' + ic('heart', 'ic-sm') + 'السبب العميق</div>' +
          '<p class="note-line" style="font-size:var(--fs-sm);color:var(--ink-2)">لم يُكتب بعد. يُكتب بكلمات صاحب الحساب وحده، ولا يقترحه المساعد ولا يكتبه، ويظهر هنا فقط.</p></div>' +
      '</section>' +
      '<section class="section" aria-labelledby="ar-h"><div class="section-label" style="margin:20px 0 10px"><h2 class="card-title" id="ar-h">ما يخدم الرؤية</h2><span class="muted">الأهداف والعادات حسب المجال</span></div><div class="areas">' +
        areas.map(function (a) {
          return '<div class="area"><h3>' + ic(a[0], 'ic-sm') + a[1] + '</h3>' + a[2].map(function (x) { return '<a href="?screen=' + x[2].split('&')[0] + '" data-go="' + x[2] + '"><span style="flex:1;min-width:0">' + n(x[0]) + '</span><span class="bar"><i style="--p:' + x[1] + '%"></i></span><span class="num muted" style="font-size:var(--fs-cap);min-width:32px;text-align:end">' + x[1] + '%</span></a>'; }).join('') + '</div>';
        }).join('') + '</div></section></section>';
  } };

  /* ---------------- المراجعة ---------------- */
  var ENTRIES = [['الاثنين 14 ديسمبر', 'المساء', 'face4', 'يوم طويل لكنه منظم. أُنجز تحديث خطة العرض، وبقي إرسال العرض للفريق إلى الغد. المشي بعد العصر كان أفضل جزء في اليوم.'],
    ['الاثنين 14 ديسمبر', 'الصباح', 'face3', 'الأولويات: خطة العرض، والبريد، والاتصال بالمرشد. الحماس متوسط بعد نوم متأخر.'],
    ['الأحد 13 ديسمبر', 'المساء', 'face5', 'أفضل يوم هذا الأسبوع. ساعتان من التركيز صباحاً، وزيارة قصيرة للأهل.'],
    ['السبت 12 ديسمبر', 'المساء', 'face4', 'مراجعة الأسبوع: العادات المسائية تحتاج وقتاً أبكر للتذكير.']];
  Y.journal = { q: '', part: '' };
  function journalList() {
    var q = Y.journal.q.trim(), part = Y.journal.part;
    var list = ENTRIES.filter(function (e) { return (!part || e[1] === part) && (!q || (e[0] + ' ' + e[3]).indexOf(q) > -1); });
    if (!list.length) return '<div class="empty sm" role="status"><p>لا يوميات تطابق' + (q ? ' «' + Y.esc(q) + '»' : ' هذا الاختيار') + '.</p></div>';
    return list.map(function (e) {
      var body = q ? Y.esc(e[3]).split(Y.esc(q)).join('<mark>' + Y.esc(q) + '</mark>') : e[3];
      return '<article class="entry"><div class="e-h">' + ic(e[2], 'ic-sm') + '<b style="color:var(--ink);font-weight:600">' + n(e[0]) + '</b><span>·</span><span>' + e[1] + '</span></div><p>' + body + '</p></article>';
    }).join('');
  }
  document.addEventListener('input', function (e) {
    if (!e.target.matches('[data-journal-q]')) return;
    Y.journal.q = e.target.value;
    var box = document.querySelector('[data-journal-list]'); if (box) { box.innerHTML = journalList(); Y.runs(box); }
  });
  Y.acts.jpart = function (t) { Y.journal.part = t.getAttribute('data-v'); Y.render({ keepScroll: true }); };
  Y.regen = false;
  Y.acts.regen = function () {
    Y.regen = true; Y.render({ keepScroll: true });
    setTimeout(function () { Y.regen = false; Y.render({ keepScroll: true }); Y.toast('حُدّث الملخص من بيانات اليوم'); }, 700);
  };
  function weekSummary() {
    var ts = D.taskStats(), g4 = D.goal('g4');
    if (Y.regen) return '<div aria-busy="true"><span class="sr">جارٍ تحديث الملخص</span><div class="skel skel-line" style="width:92%"></div><div class="skel skel-line" style="width:78%"></div><div class="skel skel-line" style="width:60%"></div></div>';
    return '<p>أسبوع ثابت في الصباح وأضعف في المساء: «بلا شاشات بعد 10» فاتت يومين متتاليين. التركيز ' + n(D.dur(225 + D.focus.today - 50)) + ' حتى الآن، وأعلاه الاثنين. والمهام ' + n(ts.weekDone + ' من ' + ts.weekTotal) + '. ' +
      'وهدف القراءة متأخر بأربعة كتب عن الوتيرة (' + n(g4.note) + ')، وبقي ' + n(5) + ' كتب في ' + n(16) + ' يوماً.</p>';
  }
  Y.screens.review = { render: function (s) {
    var tab = s.tab === 'journal' ? 'journal' : s.tab === 'mood' ? 'mood' : 'week';
    var tabs = '<div class="seg seg-lg" role="tablist" aria-label="المراجعة">' + [['week', 'الأسبوع'], ['journal', 'اليوميات'], ['mood', 'المزاج']].map(function (x) { return '<button type="button" role="tab" data-set="tab=' + (x[0] === 'week' ? '' : x[0]) + '" aria-selected="' + (tab === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div>';
    var body;
    if (tab === 'journal') {
      body = '<div class="grid-2 aside"><section class="card" aria-label="اليوميات" data-journal-list>' + journalList() + '</section><div class="stack"><section class="card"><div class="card-head"><h2 class="card-title sm">بحث في اليوميات</h2></div><label class="search-field">' + ic('search', 'ic-sm') + '<span class="sr">بحث في اليوميات</span><input type="search" data-journal-q value="' + Y.esc(Y.journal.q) + '" placeholder="كلمة، مثل: المشي"></label>' +
        '<div class="opts" role="radiogroup" aria-label="الجزء" style="margin-top:12px">' + [['', 'الكل'], ['الصباح', 'الصباح'], ['المساء', 'المساء']].map(function (p) { return '<button class="opt" type="button" role="radio" data-act="jpart" data-v="' + p[0] + '" aria-checked="' + (Y.journal.part === p[0]) + '">' + p[1] + '</button>'; }).join('') + '</div></section>' +
        '<section class="card tint"><p class="note-line" style="color:var(--ink-2);font-size:var(--fs-sm)">' + ic('lock', 'ic-xs') + 'اليوميات خاصة. لا تصل إلى المساعد إلا إذا فُعّل ذلك في الإعدادات.</p></section></div></div>';
    } else if (tab === 'mood') {
      var lv = [3, 4, 4, 0, 3, 2, 4, 4, 5, 3, 0, 4, 4, 3, 3, 4, 5, 4, 0, 3, 3, 4, 4, 5, 4, 0, 4, 3];
      var names = ['أربعاء', 'خميس', 'جمعة', 'سبت', 'أحد', 'اثنين', 'ثلاثاء'];
      body = '<div class="grid-2"><section class="card" aria-labelledby="mg-h"><div class="card-head"><h2 class="card-title" id="mg-h">آخر ' + n(4) + ' أسابيع</h2><span class="count">' + n('18 نوفمبر – 15 ديسمبر') + '</span></div>' +
        '<div class="mood-grid" style="margin-bottom:6px">' + names.map(function (d) { return '<span class="muted" style="font-size:11px;text-align:center">' + d + '</span>'; }).join('') + '</div>' +
        '<div class="mood-grid" role="img" aria-label="المزاج اليومي في آخر 28 يوماً، المتوسط 3.9">' + lv.map(function (v) { return '<span class="md l' + v + '">' + (v ? v : '—') + '</span>'; }).join('') + '</div>' +
        '<div class="yr-legend" style="margin-top:12px"><span>صعب</span><i style="background:var(--s1)"></i><i style="background:var(--s2)"></i><i style="background:var(--s3)"></i><i style="background:var(--s4)"></i><i style="background:var(--s5)"></i><span>رائع</span><span style="margin-inline-start:12px">— لم يُسجَّل</span></div></section>' +
        '<div class="stack"><section class="card" aria-labelledby="mc-h"><div class="card-head"><h2 class="card-title sm" id="mc-h">ما يرافق الأيام الأفضل</h2></div><div class="corr">' +
        [['النوم قبل 11', 78], ['تركيز 90 د فأكثر', 64], ['المشي 6,000 خطوة', 58], ['يوم بلا اجتماعات', 41]].map(function (c) { return '<div class="corr-row"><span>' + n(c[0]) + '</span><span class="bar"><i style="--p:' + c[1] + '%"></i></span><span class="num muted">' + c[1] + '%</span></div>'; }).join('') + '</div>' +
        '<p class="note-line" style="margin-top:12px">' + ic('info', 'ic-xs') + 'نسبة الأيام الجيدة أو الرائعة حين يتحقق الشرط. ترافُق لا سبب، ومن ' + n(24) + ' يوماً مسجّلاً.</p></section>' +
        '<section class="card"><div class="kv" style="--n:3"><div><b class="num">3.9</b><span>المتوسط</span></div><div><b class="num">24</b><span>يوماً مسجّلاً</span></div><div><b>جيد</b><span>الأكثر تكراراً</span></div></div></section></div></div>';
    } else {
      var ts = D.taskStats();
      var done = D.doneYesterday.map(function (t) { return t.title; }).concat(D.doneToday().map(function (t) { return t.title; })).slice(0, 4);
      var open = D.late().concat(D.dueToday()).slice(0, 3);
      var next = D.upcoming().slice(0, 3);
      var q = function (id, label, def, ph) { return '<div class="field"><label class="field-label" for="' + id + '">' + label + '</label><textarea class="textarea" id="' + id + '" rows="2" data-draft="review.' + id + '"' + (ph ? ' placeholder="' + ph + '"' : '') + '>' + Y.esc(Y.draft('review', id, def)) + '</textarea></div>'; };
      body = '<div class="grid-2"><div class="stack"><section class="card" aria-labelledby="rq-h"><div class="card-head"><h2 class="card-title" id="rq-h">أسئلة الأسبوع</h2><span class="saved">' + ic('check', 'ic-xs') + 'تُحفظ تلقائياً</span></div><div class="review-q">' +
          q('q1', 'ما الذي سار جيداً؟', 'ساعات التركيز الصباحية ثابتة، وتحديث خطة العرض انتهى قبل موعده.') + q('q2', 'ما الذي يحتاج تحسيناً؟', 'العادات المسائية، خصوصاً الشاشات بعد العاشرة.') + q('q3', 'تركيز الأسبوع القادم', '', 'جملة واحدة') + '</div></section>' +
        '<section class="card" aria-labelledby="rl-h"><div class="card-head"><h2 class="card-title" id="rl-h">المهام</h2><span class="count">' + n(ts.weekDone + ' من ' + ts.weekTotal) + '</span></div><div class="lists3">' +
          '<div><h3>' + ic('check', 'ic-sm') + 'أُنجز</h3><ul>' + done.map(function (t) { return '<li>' + n(t) + '</li>'; }).join('') + '</ul></div>' +
          '<div><h3>' + ic('clock', 'ic-sm') + 'لم يكتمل</h3><ul>' + (open.length ? open.map(function (t) { return '<li><button class="link-inline" type="button" data-open="task=' + t.id + '">' + n(t.title) + '</button></li>'; }).join('') : '<li>لا شيء</li>') + '</ul></div>' +
          '<div><h3>' + ic('fwd', 'ic-sm') + 'ينتقل للقادم</h3><ul>' + next.map(function (t) { return '<li><button class="link-inline" type="button" data-open="task=' + t.id + '">' + n(t.title) + '</button></li>'; }).join('') + '</ul></div></div></section></div>' +
        '<div class="stack"><section class="card" aria-labelledby="rn-h"><div class="card-head"><h2 class="card-title sm" id="rn-h">أرقام الأسبوع</h2><span class="count">' + n('13 – 19 ديسمبر') + '</span></div>' +
          '<div class="kv" style="--n:2"><div><b class="num ltr">74%</b><span>العادات</span></div><div><b>' + n(D.dur(225 + D.focus.today - 50)) + '</b><span>التركيز</span></div><div><b class="num">' + ts.weekDone + ' <small>من ' + ts.weekTotal + '</small></b><span>المهام</span></div><div><b class="num">3.9</b><span>متوسط المزاج</span></div></div></section>' +
        '<section class="ai-note" aria-labelledby="ra-h"><div class="ai-h" id="ra-h">' + ic('spark', 'ic-sm') + 'ملخص من مساعد يومي</div>' + weekSummary() +
          '<div class="ai-src"><span>المصادر: العادات، وجلسات التركيز، والمهام، وهدف القراءة</span><span>· يُراجَع قبل الاعتماد</span></div>' +
          '<div class="row" style="margin-top:10px"><button class="btn btn-ghost btn-sm" type="button" data-act="regen"' + (Y.regen ? ' disabled' : '') + '>' + ic('refresh', 'ic-sm') + (Y.regen ? 'جارٍ التحديث…' : 'إعادة التوليد') + '</button><button class="btn btn-quiet btn-sm" type="button" data-act="ask-q" data-id="week">سؤال عن الأسبوع</button></div></section></div></div>';
    }
    return '<section class="screen" aria-labelledby="ph">' + ui.msw('progress') +
      ui.head({ title: 'المراجعة', sub: 'مراجعة الأسبوع يوم السبت<span class="sep">|</span>آخرها ' + n('12 ديسمبر'), actions: tabs }) + '<div class="section">' + body + '</div></section>';
  } };

  /* ---------------- الإعدادات ---------------- */
  Y.acts['set-sec'] = function (t) { var k = t.getAttribute('data-id'); if (k === 'me') delete S.section; else S.section = k; Y.render({ keepScroll: true, jump: k }); };
  Y.acts['theme-set'] = function (t) { Y.prefs.autoTheme = false; S.theme = t.getAttribute('data-v'); Y.render({ keepScroll: true }); };
  Y.acts['theme-auto'] = function () { Y.prefs.autoTheme = true; S.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; Y.render({ keepScroll: true }); Y.toast('السمة تتبع الجهاز: ' + (S.theme === 'dark' ? 'داكنة الآن' : 'فاتحة الآن')); };
  Y.acts.grace = function (t) { var v = +t.getAttribute('data-v'); Y.prefs.grace = v; Y.render({ keepScroll: true }); };
  Y.acts['export'] = function () {
    var blob = new Blob([JSON.stringify({ tasks: D.tasks, events: D.events, habits: D.habitGroups, goals: D.goals, focus: D.focus, mind: D.mind }, null, 2)], { type: 'application/json' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'yawmi-sample-export.json'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    Y.toast('نُزّل ملف التصدير: بيانات هذه العينة بصيغة JSON');
  };
  Y.prefs.grace = 2;
  Y.screens.settings = { render: function (s) {
    var cur = s.section || 'me', g = Y.prefs.grace, del = Y.extra.deleteAt;
    var nav = [['me', 'أنا', 'user', 'الملف والدورة'], ['remind', 'التذكيرات والراحة', 'bell', 'الأيام والتنبيهات'], ['ai', 'الذكاء', 'spark', 'مساعد يومي'], ['device', 'الجهاز والعرض والخصوصية', 'monitor', 'المظهر والبيانات']];
    var sw = function (title, sub, on, o) { o = o || {}; return '<div class="set-row"><div class="sr-t"><b>' + title + '</b>' + (sub ? '<span>' + n(sub) + '</span>' : '') + '</div><button class="switch" type="button" role="switch" aria-checked="' + !!on + '" aria-label="' + title + '"' + (o.lock ? ' disabled' : '') + (o.pref ? ' data-pref="' + o.pref + '"' : '') + '></button></div>'; };
    var days = function (on, label, single) { return '<div class="day7" role="group" aria-label="' + label + '"' + (single ? '' : ' data-multi') + '>' + D.WDS.map(function (d, i) { return '<button type="button" role="' + (single ? 'radio' : 'checkbox') + '" aria-checked="' + (on.indexOf(i) > -1) + '" aria-label="' + D.WD[i] + '">' + d + '</button>'; }).join('') + '</div>'; };
    var html = '<section class="screen" aria-labelledby="ph">' + ui.head({ title: 'الإعدادات', sub: '<span class="saved">' + ic('check', 'ic-xs') + 'كل تغيير يُحفظ فوراً</span>' }) +
      (del ? '<div class="banner" role="status">' + ic('info') + '<span class="b-t"><b>الحساب مجدول للحذف في ' + n(del) + '.</b> يمكن إلغاء ذلك حتى ذلك اليوم.</span><button class="btn btn-ghost btn-sm" type="button" data-act="undelete">إلغاء الحذف</button></div>' : '') +
      '<div class="settings"><nav class="set-nav" aria-label="أقسام الإعدادات">' + nav.map(function (x) {
        return '<a href="#set-' + x[0] + '" data-act="set-sec" data-id="' + x[0] + '"' + (cur === x[0] ? ' aria-current="true"' : '') + '>' + ic(x[2], 'ic-sm') + '<span class="sn-t">' + x[1] + (cur === x[0] ? '<span class="sn-sub">' + x[3] + '</span>' : '') + '</span></a>';
      }).join('') + '</nav><div>' +
      '<section class="set-sec" id="set-me" aria-labelledby="sm-h"><h2 class="set-sec-h" id="sm-h" tabindex="-1">' + ic('user') + 'أنا</h2><div class="set-cards">' +
        '<section class="card"><div class="card-head"><h3 class="card-title sm">الملف</h3></div><div class="stack" style="gap:12px"><div class="field"><label class="field-label" for="pn">الاسم المعروض</label><input class="input" id="pn" data-draft="set.name" value="' + Y.esc(Y.draft('set', 'name', 'عبدالله')) + '"></div>' +
          '<div class="set-row"><div class="sr-t"><b>الدخول</b><span>حساب Google مرتبط</span></div></div></div></section>' +
        '<section class="card"><div class="card-head"><h3 class="card-title sm">الوقت والتقويم</h3></div><div class="set-row"><div class="sr-t"><b>المنطقة الزمنية</b><span>مكة المكرمة (UTC+3)</span></div></div>' +
          '<div class="set-row"><div class="sr-t"><b>بداية الأسبوع</b><span>الأحد</span></div></div><div class="set-row"><div class="sr-t"><b>التقويم</b><span>ميلادي</span></div></div></section>' +
        '<section class="card span2"><div class="card-head"><h3 class="card-title sm">الدورة الحالية</h3><span class="pill open">' + D.now.cycle + '</span></div><div class="kv" style="--n:3"><div><b>' + n('30 نوفمبر') + '</b><span>البداية</span></div><div><b class="num">' + D.now.cycleLen + '</b><span>يوماً</span></div><div><b class="num">' + D.now.cycleDay + '</b><span>اليوم الحالي</span></div></div></section>' +
      '</div></section>' +
      '<section class="set-sec" id="set-remind" aria-labelledby="sr-h"><h2 class="set-sec-h" id="sr-h" tabindex="-1">' + ic('bell') + 'التذكيرات والراحة</h2><div class="set-cards">' +
        '<section class="card"><div class="card-head"><h3 class="card-title sm">التذكيرات</h3></div>' + sw('يومية الصباح', 'كل يوم 07:30', true) + sw('يومية المساء', 'كل يوم 21:30', true) + sw('مراجعة الأسبوع', 'السبت 10:00', true) + sw('تذكيرات العادات', 'حسب وقت كل عادة', true) + sw('ساعات الهدوء', 'من 22:00 إلى 07:00، بلا تنبيهات', true) + '</section>' +
        '<section class="card"><div class="card-head"><h3 class="card-title sm">أيام الراحة</h3></div>' + days([5], 'أيام الراحة') +
          '<p class="field-hint" style="margin-top:8px">لا تُحسب العادات فيها، ولا تنقطع السلاسل.</p>' +
          '<div class="field" style="margin-top:14px"><span class="field-label" id="gr-l">أيام السماح في الشهر</span><div class="seg" role="radiogroup" aria-labelledby="gr-l">' + [[0, 'بلا'], [1, 'يوم'], [2, 'يومان']].map(function (x) { return '<button type="button" role="radio" data-act="grace" data-v="' + x[0] + '" aria-checked="' + (g === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div>' +
          '<span class="field-hint">' + (g ? (g === 2 ? 'يومان' : 'يوم واحد') + ' كل شهر، تحفظ السلسلة إن فات يوم، وتتجدد أول كل شهر.' : 'بلا سماح: يقطع اليوم الفائت السلسلة.') + '</span></div>' +
          '<div class="field" style="margin-top:14px"><span class="field-label">يوم المراجعة</span>' + days([6], 'يوم المراجعة', true) + '</div></section>' +
        '<section class="card span2"><div class="card-head"><h3 class="card-title sm">أمثلة التنبيهات</h3><span class="count">بصياغة هادئة بلا ضغط</span></div>' +
          '<div class="nudge-ex">' + ic('bell', 'ic-sm') + '<div><b>عادة · ' + n('10:00') + '</b>وقت القراءة. ' + n(D.habit('h4').v) + ' صفحة مضت من ' + n(D.habit('h4').of) + '.</div></div>' +
          '<div class="nudge-ex">' + ic('cal', 'ic-sm') + '<div><b>موعد · تنبيه مخصص</b>اجتماع مراجعة الربع الرابع بعد ' + n(30) + ' دقيقة.</div></div></section>' +
      '</div></section>' +
      '<section class="set-sec" id="set-ai" aria-labelledby="sa-h"><h2 class="set-sec-h" id="sa-h" tabindex="-1">' + ic('spark') + 'الذكاء</h2><div class="set-cards">' +
        '<section class="card"><div class="card-head"><h3 class="card-title sm">مساعد يومي</h3><span class="pill open">المرحلة أ · قراءة فقط</span></div>' +
          sw('استعمال اليوميات في الإجابات', 'معطّل افتراضياً', false) + sw('ذكر المصادر في كل إجابة', 'دائماً', true, { lock: true }) +
          '<p class="note-line" style="margin-top:12px">' + ic('info', 'ic-xs') + 'النطاق يُختار عند كل سؤال: آخر ' + n(7) + ' أيام، أو ' + n(30) + ' يوماً، أو الدورة. والأفعال مثل إضافة مهمة تأتي في مرحلة لاحقة.</p></section>' +
        '<section class="card"><div class="card-head"><h3 class="card-title sm">الخصوصية في الذكاء</h3></div><p class="note-line" style="font-size:var(--fs-sm);color:var(--ink-2)">' + ic('lock', 'ic-xs') + 'تُرسل بيانات النطاق المختار فقط عند كل سؤال، ولا تُستعمل لتدريب النماذج. السبب العميق لا يُرسل أبداً.</p>' +
          '<div class="row" style="margin-top:12px"><button class="btn btn-ghost btn-sm" type="button" data-go="ask">' + ic('history', 'ic-sm') + 'سجل المحادثات (' + n(Y.askHist().length) + ')</button><button class="btn btn-danger btn-sm" type="button" data-open="confirm=history"' + (Y.askHist().length ? '' : ' disabled') + '>حذف السجل</button></div></section>' +
      '</div></section>' +
      '<section class="set-sec" id="set-device" aria-labelledby="sd-h"><h2 class="set-sec-h" id="sd-h" tabindex="-1">' + ic('monitor') + 'الجهاز والعرض والخصوصية</h2><div class="set-cards">' +
        '<section class="card"><div class="card-head"><h3 class="card-title sm">المظهر</h3></div><div class="themes" role="radiogroup" aria-label="السمة">' +
          [['l', 'فاتح', 'light'], ['d', 'داكن', 'dark'], ['a', 'تلقائي', '']].map(function (t) {
            var on = t[2] ? !Y.prefs.autoTheme && (S.theme === 'dark' ? 'dark' : 'light') === t[2] : !!Y.prefs.autoTheme;
            return '<button class="theme-opt" type="button" role="radio" aria-checked="' + on + '" ' + (t[2] ? 'data-act="theme-set" data-v="' + t[2] + '"' : 'data-act="theme-auto"') + '><span class="tp ' + t[0] + '"><i></i><i></i></span><span>' + t[1] + (on ? ic('check', 'ic-sm') : '') + '</span></button>';
          }).join('') + '</div>' +
          '<div class="field" style="margin-top:14px"><span class="field-label" id="tx-l">حجم النص</span><div class="seg" role="radiogroup" aria-labelledby="tx-l" data-pref="text">' + [['sm', 'أصغر'], ['md', 'عادي'], ['lg', 'أكبر']].map(function (x) { return '<button type="button" role="radio" data-v="' + x[0] + '" aria-checked="' + (Y.prefs.text === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div></div>' +
          sw('تقليل الحركة', 'يتبع إعداد الجهاز، ويمكن فرضه هنا', Y.prefs.motion, { pref: 'motion' }) + sw('تقليل الشفافية', 'خلفيات مصمتة للعناصر العائمة', Y.prefs.solid, { pref: 'solid' }) + '</section>' +
        '<section class="card"><div class="card-head"><h3 class="card-title sm">الربط</h3></div><div class="set-row"><div class="sr-t"><b>Apple Health</b><span>غير متصل. يُربط من تطبيق «يومي» على الجوال، للخطوات والنوم.</span></div></div>' +
          '<div class="set-row"><div class="sr-t"><b>استيراد من Notion</b><span>مرة واحدة · تم في ' + n('20 نوفمبر') + '</span></div></div></section>' +
        '<section class="card span2"><div class="card-head"><h3 class="card-title sm">البيانات</h3></div><div class="row"><button class="btn btn-ghost" type="button" data-act="export">' + ic('download') + 'تصدير كل البيانات</button><span class="grow" style="flex:1"></span>' +
          (del ? '' : '<button class="btn btn-danger" type="button" data-open="confirm=account">حذف الحساب</button>') + '</div>' +
          '<p class="field-hint" style="margin-top:8px">الحذف نهائي بعد ' + n(30) + ' يوماً، ويمكن التراجع عنه قبلها.</p></section>' +
      '</div></section></div></div></section>';
    return html;
  },
    post: function (root, s, o) {
      var k = o.jump || ((o.nav || o.init) && s.section);
      if (!k) return;
      var h = root.querySelector('#set-' + k + ' .set-sec-h');
      if (h) {
        Y.scrollToEl(h);
        /* on the phone the section chips stick under the header too */
        var nav = root.querySelector('.set-nav');
        if (nav && Y.phone()) window.scrollBy(0, -(nav.offsetHeight + 8));
        h.focus({ preventScroll: true });
      }
    }
  };
  Y.acts.undelete = function () { Y.mutate('أُلغي حذف الحساب', function () { delete Y.extra.deleteAt; }, { noUndo: true }); };

  /* ---------------- Confirm dialog (account deletion asks for the word «حذف») ---------------- */
  Y.overlays.confirm = function (kind) {
    kind = kind === 'account' ? 'account' : 'history'; /* the value comes from the URL: only these two */
    var acc = kind === 'account';
    var typed = Y.draft('confirm', 'word', '');
    return '<div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="cf-h" aria-describedby="cf-d" data-overlay="confirm"><h2 id="cf-h" tabindex="-1">' + (acc ? 'حذف الحساب؟' : 'حذف سجل المحادثات؟') + '</h2>' +
      '<p id="cf-d">' + (acc ? 'يُجدول الحساب وكل بياناته للحذف بعد ' + n(30) + ' يوماً، ويمكن إلغاء ذلك قبلها. للتأكيد تُكتب كلمة «حذف».' : 'تُحذف ' + n(Y.askHist().length) + ' محادثات من هذا الحساب. ويمكن التراجع مباشرة بعد الحذف.') + '</p>' +
      (acc ? '<div class="field"><label class="field-label" for="cf-w">اكتب «حذف»</label><input class="input" id="cf-w" data-draft="confirm.word" data-confirm-word value="' + Y.esc(typed) + '" autocomplete="off" autofocus></div>' : '') +
      '<div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn btn-quiet" type="button" data-close="confirm">إلغاء</button><button class="btn btn-danger" type="button" data-act="confirm-yes" data-id="' + Y.esc(kind) + '"' + (acc && typed.trim() !== 'حذف' ? ' aria-disabled="true"' : '') + '>' + (acc ? 'جدولة الحذف' : 'حذف السجل') + '</button></div></div>';
  };
  document.addEventListener('input', function (e) {
    if (!e.target.matches('[data-confirm-word]')) return;
    var b = document.querySelector('[data-act="confirm-yes"]'); if (!b) return;
    if (e.target.value.trim() === 'حذف') b.removeAttribute('aria-disabled'); else b.setAttribute('aria-disabled', 'true');
  });
  Y.acts['confirm-yes'] = function (t) {
    var k = t.getAttribute('data-id');
    delete Y.drafts.confirm;
    Y.close('confirm');
    if (k === 'account') Y.mutate('جُدول حذف الحساب في 14 يناير 2027', function () { Y.extra.deleteAt = '14 يناير 2027'; });
    else Y.mutate('حُذف سجل المحادثات', function () { Y.extra.askHistCleared = true; });
  };

  /* ---------------- مساعد يومي (المرحلة أ: قراءة وإجابة فقط) ---------------- */
  var QS = {
    plan: ['sun', 'تخطيط اليوم'], late: ['clock', 'ما المتأخر الآن؟'], week: ['chart', 'مراجعة هذا الأسبوع'], goal: ['target', 'أي هدف يحتاج انتباهاً؟']
  };
  var HIST = [['plan', '10:41'], ['late', '07:44'], ['week', 'الاثنين'], ['goal', 'الأحد']];
  Y.askHist = function () { return Y.extra.askHistCleared ? [] : HIST; };
  Y.askScope = '7';
  function free() { var p = ui.planToday().main; return D.toMin(p.t) - D.now.min; }
  function desc(k) {
    var ts = D.taskStats(), late = D.late();
    if (k === 'plan') return n(ts.open + ' مهام مفتوحة، و' + ui.inMins(free()).replace('بعد ', '') + ' قبل ' + (ui.planToday().main.ev ? 'الاجتماع' : 'الموعد التالي'));
    if (k === 'late') return late.length ? (late.length === 1 ? 'مهمة واحدة متأخرة: ' + late[0].title : n(late.length + ' مهام متأخرة')) : 'لا مهام متأخرة الآن';
    if (k === 'week') return 'العادات <span class="num ltr">74%</span> في آخر ' + n(7) + ' أيام، والتركيز ' + n(D.dur(225 + D.focus.today - 50));
    return 'هدف القراءة متأخر بأربعة كتب عن الوتيرة';
  }
  /* each answer is computed from the local records at render time, with its sources */
  function answer(k) {
    var ts = D.taskStats(), late = D.late(), due = D.dueToday(), p = ui.planToday(), g4 = D.goal('g4');
    var li = function (a) { return '<ul>' + a.map(function (x, i) { return '<li><span class="num">' + (i + 1) + '.</span><span>' + x + '</span></li>'; }).join('') + '</ul>'; };
    var tl = function (t) { return '<button class="link-inline" type="button" data-open="task=' + t.id + '">' + n(t.title) + '</button>'; };
    if (k === 'plan') {
      var order = late.concat(due.filter(function (t) { return t.prio === 'high'; }), due.filter(function (t) { return t.prio !== 'high' && !t.at; }));
      return { body: '<p>المفتوح اليوم ' + n(ts.open + ' مهام') + ' بمجموع ' + n(D.dur(ts.mins)) + '، والمتاح قبل «' + n(p.main.x) + '» ' + n(ui.inMins(free()).replace('بعد ', '')) + '. ترتيب مقترح لما قبله:</p>' +
          li(order.slice(0, 3).map(function (t) { return tl(t) + ' · ' + n((t.dur || 15) + ' د') + (t.day < D.TODAY ? '، متأخرة ' + ui.lateLabel(t) : t.prio === 'high' ? '، أولوية عالية' : ''); })) +
          (due.filter(function (t) { return t.at; }).length ? '<p>والمجدولة بوقت تبقى في وقتها: ' + due.filter(function (t) { return t.at; }).map(function (t) { return n(t.title + ' ' + t.at); }).join('، ') + '.</p>' : ''),
        src: ['مهام اليوم (' + ts.total + ')', 'تقويم الثلاثاء 15', 'المدد المقدّرة للمهام'], next: ['late', 'week'] };
    }
    if (k === 'late') {
      var e11 = D.eventsOn(D.TODAY + 1).filter(function (e) { return e.k === 'ev'; })[0];
      return { body: late.length ? '<p>' + (late.length === 1 ? 'مهمة واحدة متأخرة:' : n(late.length + ' مهام متأخرة:')) + '</p>' + li(late.map(function (t) { var g = t.goal && D.goal(t.goal); return tl(t) + ' · ' + ui.lateLabel(t) + (g ? '، مرتبطة بهدف «' + n(g.short) + '»' : ''); })) +
          (e11 ? '<p>وغداً ' + n(e11.t) + ' «' + n(e11.x) + '»، فإنهاء المرتبط به اليوم يخفّف الغد.</p>' : '') : '<p>لا مهام متأخرة الآن. كل ما في القائمة مستحق اليوم أو لاحقاً.</p>',
        src: ['المهام المفتوحة قبل اليوم', 'تقويم الغد', 'الأهداف'], next: ['plan', 'goal'] };
    }
    if (k === 'week') {
      return { body: '<p>' + (Y.askScope === '7' ? 'في آخر ' + n(7) + ' أيام' : Y.askScope === '30' ? 'في آخر ' + n(30) + ' يوماً (المتاح منها في هذه العينة أسبوع واحد)' : 'في الدورة حتى الآن (المتاح منها في هذه العينة أسبوع واحد)') + ':</p>' +
          li(['العادات <span class="num ltr">74%</span>، والأضعف «بلا شاشات بعد 10»: فاتت يومين متتاليين.', 'التركيز ' + n(D.dur(225 + D.focus.today - 50)) + '، وأعلاه الاثنين ' + n('120 د') + '.', 'المهام ' + n(ts.weekDone + ' من ' + ts.weekTotal) + '، و' + n(late.length) + ' متأخرة.']) +
          '<p>الصباح ثابت، والمساء يحتاج انتباهاً.</p>', src: ['العادات (' + D.allHabits().length + ')', 'جلسات التركيز', 'المهام هذا الأسبوع'], next: ['goal', 'plan'] };
    }
    return { body: '<p>هدف واحد متأخر عن الوتيرة: «' + n(g4.title) + '». المنجز ' + n('19 من 24') + '، والمتوقع في هذا اليوم ' + n(23) + '، أي متأخر بأربعة كتب. وبقي ' + n(5) + ' كتب في ' + n(16) + ' يوماً، والمحطة القادمة «' + n(g4.ms[0].t) + '» في ' + n(g4.ms[0].due) + '.</p>' +
        '<p>والبقية على الوتيرة، وأقربها استحقاقاً «عرض أمام الإدارة» غداً.</p>', src: ['الأهداف (' + D.goals.length + ')', 'محطات الدورة', 'عادة «قراءة 20 صفحة»'], next: ['late', 'week'] };
  }
  function routeFree(q) {
    if (/متأخر|تأخر/.test(q)) return 'late';
    if (/أسبوع|الأسبوع|عادات|عادة/.test(q)) return 'week';
    if (/هدف|أهداف|وتيرة/.test(q)) return 'goal';
    if (/اليوم|خطة|مهام|مهمة|أبدأ|ترتيب/.test(q)) return 'plan';
    return null;
  }
  Y.askPending = false;
  function runAsk() {
    Y.askPending = true; Y.render({ keepScroll: true });
    setTimeout(function () { Y.askPending = false; Y.render({ keepScroll: true }); var r = document.querySelector('.reply-body'); if (r) { r.setAttribute('tabindex', '-1'); } }, 700);
  }
  Y.acts['ask-q'] = function (t) {
    S.askq = t.getAttribute('data-id'); Y.askFree = null; delete S.askstate;
    if (S.ask !== '1' && S.screen !== 'ask') { Y.askPending = true; Y.open('ask', t); }
    runAsk();
  };
  Y.acts['ask-send'] = function (f) {
    var ta = f.querySelector('textarea'), q = ta.value.trim();
    if (!q) { Y.fieldErr(ta, 'اكتب السؤال أولاً'); return; }
    delete Y.drafts.ask; Y.askFree = q; S.askq = routeFree(q) || 'none'; delete S.askstate;
    runAsk();
  };
  Y.acts['ask-retry'] = function () { delete S.askstate; if (!S.askq) S.askq = 'plan'; runAsk(); };
  Y.acts['ask-new'] = function () { delete S.askq; Y.askFree = null; delete S.askstate; Y.render({ keepScroll: true }); Y.focusIn('ask'); };
  Y.acts['ask-scope'] = function (t) { Y.askScope = t.getAttribute('data-v'); Y.render({ keepScroll: true }); };
  Y.acts['expand-ask'] = function () { Y.go('ask' + (S.askq ? '&askq=' + S.askq : '')); };
  Y.acts['collapse-ask'] = function () {
    var q = S.askq; Y.go(Y.lastScreen && Y.lastScreen !== 'ask' ? Y.lastScreen : 'home');
    S.ask = '1'; if (q) S.askq = q; if (Y.stack.indexOf('ask') < 0) Y.stack.push('ask'); Y.render({ keepScroll: true }); Y.focusIn('ask');
  };
  function suggestions(four) {
    return '<p class="as-kicker">مقترحات من بيانات اليوم</p><ul class="suggest">' + Object.keys(QS).slice(0, four ? 4 : 3).map(function (k) {
      return '<li><button class="sg" type="button" data-act="ask-q" data-id="' + k + '"><span class="sg-ico">' + ic(QS[k][0], 'ic-sm') + '</span><span class="sg-text"><b>' + QS[k][1] + '</b><span class="sg-desc">' + desc(k) + '</span></span>' + ic('fwd', 'ic-sm chev') + '</button></li>';
    }).join('') + '</ul>';
  }
  function askEmpty(four) {
    return '<div class="as-empty"><div class="as-hero">' + ic('spark', 'ic-xl') + '</div><h3>صباح الخير</h3><p>سؤال عن الأيام المسجّلة والمهام والأهداف، بإجابات تذكر مصادرها.</p></div>' +
      '<p class="phase-note">' + ic('info', 'ic-sm') + '<span>المرحلة الأولى: قراءة وإجابة فقط، لحساب المالك. والأفعال مثل إضافة مهمة أو نقلها تأتي لاحقاً، بتأكيد قبل كل فعل.</span></p>' + suggestions(four);
  }
  function askUnavailable() {
    return '<div class="as-empty" role="status"><div class="as-hero">' + ic('lock', 'ic-xl') + '</div><h3>المساعد غير متاح</h3><p>يعمل في هذه المرحلة لحساب المالك وحده، وبعد تهيئة الذكاء على الخادم. وباقي «يومي» يعمل كالمعتاد.</p>' +
      '<div class="row" style="justify-content:center"><button class="btn btn-ghost btn-sm" type="button" data-go="settings&section=ai">إعدادات الذكاء</button></div></div>';
  }
  function askThread() {
    var k = S.askq, st = S.askstate;
    var q = Y.askFree || (QS[k] ? QS[k][1] : '');
    var h = '<div class="thread"><div class="bubble">' + Y.esc(q) + '</div><div class="reply"><span class="av">' + ic('spark', 'ic-sm') + '</span><div class="reply-body" aria-live="polite">';
    if (Y.askPending || st === 'loading') {
      h += '<div aria-busy="true"><p class="muted" style="font-size:var(--fs-sm)">جارٍ القراءة من المهام والعادات والأهداف…</p><div class="skel skel-line" style="width:90%"></div><div class="skel skel-line" style="width:72%"></div><div class="skel skel-line" style="width:55%"></div></div>';
    } else if (st === 'error') {
      h += '<div class="ask-err" role="alert"><p><b>تعذّر الحصول على إجابة.</b> لم يصل الطلب إلى الذكاء، ولم يتغير شيء في البيانات.</p><div class="row"><button class="btn btn-ghost btn-sm" type="button" data-act="ask-retry">' + ic('refresh', 'ic-sm') + 'إعادة المحاولة</button></div></div>';
    } else if (k === 'none') {
      h += '<p>لا تجيب البيانات المسجّلة عن هذا السؤال. في هذه المرحلة يقرأ المساعد المهام والعادات والأهداف والتقويم والجلسات فقط، ولا يخمّن ما ليس فيها.</p><div class="chips">' +
        Object.keys(QS).slice(0, 3).map(function (x) { return '<button class="chip" type="button" data-act="ask-q" data-id="' + x + '">' + QS[x][1] + '</button>'; }).join('') + '</div>';
    } else {
      var a = answer(k);
      h += a.body + '<details class="sources"><summary>' + ic('down', 'ic-xs') + 'المصادر (' + n(a.src.length) + ')</summary><ul>' + a.src.map(function (x) { return '<li>' + n(x) + '</li>'; }).join('') + '</ul></details>' +
        '<div class="row" style="justify-content:space-between"><div class="chips">' + a.next.map(function (x) { return '<button class="chip" type="button" data-act="ask-q" data-id="' + x + '">' + QS[x][1] + '</button>'; }).join('') + '</div>' +
        '<div class="reply-tools"><button class="icon-btn" type="button" data-act="ask-retry" aria-label="إعادة التوليد">' + ic('refresh', 'ic-sm') + '</button></div></div>';
    }
    return h + '</div></div></div>';
  }
  function askBody(four) {
    if (S.askstate === 'unavailable') return askUnavailable();
    if (S.askq || S.askstate === 'loading' || S.askstate === 'error') { if (!S.askq) S.askq = 'plan'; return askThread(); }
    return askEmpty(four);
  }
  function askFoot() {
    var off = S.askstate === 'unavailable';
    return '<div class="as-foot"><div class="scope-wrap"><div class="scope" role="radiogroup" aria-label="نطاق البيانات">' + [['7', 'آخر 7 أيام'], ['30', 'آخر 30 يوماً'], ['cycle', 'الدورة كلها']].map(function (x) { return '<button type="button" role="radio" data-act="ask-scope" data-v="' + x[0] + '" aria-checked="' + (Y.askScope === x[0]) + '"' + (off ? ' disabled' : '') + '>' + n(x[1]) + '</button>'; }).join('') + '</div></div>' +
      '<form class="composer" data-form="ask-send" novalidate><label class="sr" for="ask-in">سؤال لمساعد يومي</label>' +
      '<textarea id="ask-in" rows="1" data-draft="ask.text" placeholder="' + (off ? 'المساعد غير متاح الآن' : 'سؤال عن اليوم أو الأسبوع أو الأهداف…') + '"' + (off ? ' disabled' : '') + '>' + Y.esc(Y.draft('ask', 'text', '')) + '</textarea><button class="icon-btn send" type="submit" aria-label="إرسال"' + (off || Y.askPending ? ' disabled' : '') + '>' + ic('up', 'ic-sm') + '</button></form>' +
      '<p class="privacy">' + ic('lock', 'ic-xs') + '<span>قد يخطئ المساعد؛ تُراجَع التفاصيل قبل الاعتماد. تُرسل بيانات النطاق المختار فقط، ولا تُستعمل للتدريب.</span></p></div>';
  }
  Y.overlays.ask = function () {
    var modal = Y.phone();
    return '<aside class="assistant" id="assistant" role="dialog" aria-modal="' + modal + '" aria-labelledby="as-h" data-overlay="ask"><header class="as-head"><div class="as-title"><span class="as-badge">' + ic('spark', 'ic-sm') + '</span><h2 id="as-h" tabindex="-1">مساعد يومي</h2></div>' +
      '<div class="as-tools"><button class="icon-btn" type="button" aria-label="محادثة جديدة" title="محادثة جديدة" data-act="ask-new">' + ic('pen', 'ic-sm') + '</button>' +
      '<button class="icon-btn" type="button" aria-label="السجل في الصفحة الكاملة" title="السجل في الصفحة الكاملة" data-act="expand-ask">' + ic('history', 'ic-sm') + '</button>' +
      '<button class="icon-btn hide-m" type="button" aria-label="توسيع إلى صفحة كاملة" title="توسيع إلى صفحة كاملة" data-act="expand-ask">' + ic('max', 'ic-sm') + '</button>' +
      '<button class="icon-btn" type="button" aria-label="إغلاق" title="إغلاق" data-close="ask">' + ic('x', 'ic-sm') + '</button></div></header>' +
      '<div class="as-body">' + askBody(false) + '</div>' + askFoot() + '</aside>';
  };
  Y.screens.ask = { render: function () {
    var title = S.askstate === 'unavailable' ? 'مساعد يومي' : Y.askFree ? Y.askFree : S.askq && QS[S.askq] ? QS[S.askq][1] : 'محادثة جديدة';
    var hist = Y.askHist();
    return '<section class="screen" aria-labelledby="ph"><h1 class="sr" id="ph">مساعد يومي</h1><div class="ask-view">' +
      '<section class="card ask-main"><header class="as-head"><div class="as-title"><span class="as-badge">' + ic('spark', 'ic-sm') + '</span><h2>' + Y.esc(title) + '</h2></div>' +
        '<div class="as-tools"><button class="icon-btn" type="button" aria-label="محادثة جديدة" data-act="ask-new">' + ic('pen', 'ic-sm') + '</button><button class="icon-btn" type="button" aria-label="تصغير إلى لوحة جانبية" title="تصغير إلى لوحة" data-act="collapse-ask">' + ic('min', 'ic-sm') + '</button></div></header>' +
        '<div class="as-body">' + askBody(true) + '</div>' + askFoot() + '</section>' +
      '<aside class="card ask-hist" aria-label="سجل المحادثات"><button class="btn btn-ghost btn-block" type="button" data-act="ask-new">' + ic('pen', 'ic-sm') + 'محادثة جديدة</button>' +
        (hist.length ? '<div class="hh">آخر المحادثات</div>' + hist.map(function (x) { return '<button class="hist-item" type="button" data-act="ask-q" data-id="' + x[0] + '"' + (S.askq === x[0] ? ' aria-current="true"' : '') + '>' + QS[x[0]][1] + '<span>' + n(x[1]) + '</span></button>'; }).join('') : '<p class="note-line" style="margin-top:12px">لا محادثات محفوظة.</p>') +
      '</aside></div></section>';
  } };
})();
