/* «يومي» V3-00 — screens: الجلسات (تركيز / تنفّس / تأمل)، رسالتي ورؤيتي، المراجعة، الإعدادات، مساعد يومي الموسّع.
   Overlays: شاشة الجلسة الغامرة، لوحة المساعد. */
(function () {
  'use strict';
  var ic = Y.ic, n = Y.n, ui = Y.ui;

  /* ---------------- الجلسات ---------------- */
  function modeSwitch(m) {
    return '<div class="seg seg-lg" role="tablist" aria-label="نوع الجلسة">' + [['focus', 'تركيز', 'timer'], ['breath', 'تنفّس', 'wind'], ['meditate', 'تأمل', 'leaf']].map(function (x) {
      return '<button type="button" role="tab" data-set="mode=' + (x[0] === 'focus' ? '' : x[0]) + '&method=" aria-selected="' + (m === x[0]) + '">' + ic(x[2], 'ic-sm') + x[1] + '</button>';
    }).join('') + '</div>';
  }
  function focusMode() {
    var hrs = [0, 10, 35, 80, 100, 72, 30, 15, 40, 55, 25, 10, 0, 5, 0];
    return '<div class="grid-2" style="grid-template-columns:minmax(0,1.2fr) minmax(0,1fr)"><div class="stack">' +
      '<section class="card" aria-labelledby="fs-h"><div class="card-head"><h2 class="card-title" id="fs-h">جلسة جديدة</h2><span class="count">' + n('50 من 120 د اليوم') + '</span></div>' +
        '<div class="focus-start"><div class="ring-wrap big"><svg class="ring" viewBox="0 0 52 52" aria-hidden="true"><circle class="trk" cx="26" cy="26" r="22"/><circle class="val acc" cx="26" cy="26" r="22" pathLength="100" stroke-dasharray="100 100"/></svg><div class="ring-c"><b class="num">50</b><span>دقيقة</span></div></div>' +
        '<div class="fs-r"><div class="opts" role="radiogroup" aria-label="المدة">' + ['25', '50', '90', 'مخصص'].map(function (m) { return '<button class="opt" type="button" role="radio" aria-checked="' + (m === '50') + '">' + (m === 'مخصص' ? m : n(m + ' د')) + '</button>'; }).join('') + '</div>' +
        '<div class="stepper" role="group" aria-label="تعديل المدة"><button class="btn btn-ghost btn-sm" type="button" aria-label="إنقاص 5 دقائق"><span class="num ltr">−5</span></button><label class="sr" for="fm">الدقائق</label><input class="input num" id="fm" value="50"><button class="btn btn-ghost btn-sm" type="button" aria-label="زيادة 5 دقائق"><span class="num ltr">+5</span></button></div>' +
        '<div class="select-wrap"><label class="sr" for="ft">المهمة</label><select class="select" id="ft"><option>مراجعة ميزانية ديسمبر</option><option>تحضير عرض اجتماع الأربعاء</option><option>بلا مهمة</option></select>' + ic('down', 'ic-sm') + '</div>' +
        '<div class="set-row" style="min-height:44px;padding:0;border:0"><div class="sr-t"><b>جلسة تنفّس أولاً</b><span>دقيقة واحدة بأسلوب «تركيز»</span></div><button class="switch" type="button" role="switch" aria-checked="true" aria-label="جلسة تنفّس أولاً"></button></div>' +
        '<div class="row"><button class="btn btn-primary btn-lg" type="button" data-open="run=focus">' + ic('play') + 'بدء</button><span class="muted" style="font-size:var(--fs-sm)">تنتهي عند ' + n('11:31') + '</span></div></div></div></section>' +
      '<section class="card" aria-labelledby="fp-h"><div class="card-head"><h2 class="card-title" id="fp-h">الخطط</h2><button class="btn btn-quiet btn-sm" type="button" data-toast="محرر الخطط خارج هذه العينة">' + ic('plus', 'ic-sm') + 'خطة</button></div>' +
        [['صباح عميق', '90 د تركيز · 15 د راحة', '1:45'], ['دفعات قصيرة', '4 × 25 د · 5 د راحة بينها', '2:00'], ['قبل الاجتماع', 'تنفّس 2 د · تركيز 45 د', '0:47']].map(function (p) {
          return '<div class="plan-row"><span class="h-ico">' + ic('timer') + '</span><div class="pr-t"><b>' + p[0] + '</b><span>' + n(p[1]) + '</span></div><span class="num muted">' + p[2] + '</span><button class="btn btn-ghost btn-sm" type="button" data-open="run=focus">' + ic('play', 'ic-sm') + 'بدء</button></div>';
        }).join('') + '</section>' +
    '</div><div class="stack">' +
      '<section class="card" aria-labelledby="fsc-h"><div class="card-head"><h2 class="card-title sm" id="fsc-h">درجة التركيز</h2><span class="count">أمس</span></div>' +
        '<div class="gauge" role="img" aria-label="درجة أمس 72 من 100"><svg viewBox="0 0 180 104" aria-hidden="true"><path class="trk" d="M14 94a76 76 0 0 1 152 0"/><path class="val" d="M14 94a76 76 0 0 1 152 0" pathLength="100" stroke-dasharray="72 100"/></svg><div class="g-c"><b class="num">72</b><span>من ' + n(100) + '</span></div></div>' +
        '<p class="note-line" style="margin-top:8px;justify-content:center">' + ic('info', 'ic-xs') + 'من المدة المخططة، والانقطاعات، وإكمال المهمة.</p></section>' +
      '<section class="card" aria-labelledby="fh-h"><div class="card-head"><h2 class="card-title sm" id="fh-h">توزيع الساعات</h2><span class="count">آخر ' + n(14) + ' يوماً</span></div>' +
        '<div class="hours24" role="img" aria-label="أعلى تركيز بين 9 و11 صباحاً">' + hrs.map(function (v) { return '<i' + (v ? '' : ' class="z"') + ' style="--p:' + Math.max(v, 3) + '%"></i>'; }).join('') + '</div>' +
        '<div class="hours24-l">' + hrs.map(function (v, i) { return '<span class="num">' + (i % 2 ? '' : 6 + i) + '</span>'; }).join('') + '</div></section>' +
      '<section class="card sess-list" aria-labelledby="fl-h"><div class="card-head"><h2 class="card-title sm" id="fl-h">جلسات اليوم</h2></div>' +
        '<div class="log-row"><span class="lr-d num">09:00 – 09:50</span><span class="lr-v">عرض الأربعاء</span><span class="pill ok">' + n('50 د') + '</span></div>' +
        '<div class="log-row"><span class="lr-d num">10:30 –</span><span class="lr-v">مراجعة ميزانية ديسمبر</span><span class="pill warm">جارية</span></div></section>' +
    '</div></div>';
  }
  function breathMode(sel) {
    var cur = D.breath.filter(function (b) { return b.id === sel; })[0] || D.breath[0];
    var mins = [5, 3, 0, 6, 4, 'r', 5];
    var days = ['أربعاء', 'خميس', 'جمعة', 'سبت', 'أحد', 'إثنين', 'ثلاثاء'];
    return '<div class="grid-2" style="grid-template-columns:minmax(0,1fr) minmax(0,1.5fr)"><div class="stack">' +
      '<section class="card" aria-labelledby="bs-h"><div class="card-head"><h2 class="card-title" id="bs-h">' + cur.name + '</h2><span class="count">' + n(cur.ratio) + (cur.phases ? ' ث' : '') + ' · ' + n(cur.rate) + ' أنفاس/د</span></div>' +
        '<div class="orb-wrap" aria-hidden="true"><div class="orb"></div></div>' +
        '<div class="opts" role="radiogroup" aria-label="المدة" style="justify-content:center">' + [1, 3, 5, 10].map(function (m) { return '<button class="opt" type="button" role="radio" aria-checked="' + (m === 5) + '">' + n(m + ' د') + '</button>'; }).join('') + '</div>' +
        '<div class="row" style="justify-content:center;margin-top:14px"><button class="btn btn-primary btn-lg" type="button" data-open="run=breath">' + ic('play') + 'بدء ' + n(5) + ' دقائق</button></div>' +
        '<p class="note-line" style="margin-top:14px">' + ic('info', 'ic-xs') + n(D.breathSafety) + '</p></section>' +
      '<section class="card" aria-labelledby="b7-h"><div class="card-head"><h2 class="card-title sm" id="b7-h">آخر ' + n(7) + ' أيام</h2><span class="count">' + n('23 دقيقة') + '</span></div>' +
        '<div class="bars7" role="img" aria-label="دقائق التنفّس في آخر سبعة أيام">' + mins.map(function (m, i) { return '<div class="b' + (i === 6 ? ' today' : '') + (m === 0 || m === 'r' ? ' zero' : '') + '"><em class="num">' + (m === 'r' ? '—' : m) + '</em><i style="--p:' + (m === 'r' ? 3 : Math.max(m / 6 * 100, 3)) + '%"></i><span>' + days[i] + '</span></div>'; }).join('') + '</div></section>' +
    '</div><section class="card" aria-labelledby="bm-h"><div class="card-head"><h2 class="card-title" id="bm-h">الأساليب <span class="count">' + n(7) + '</span></h2></div>' +
      '<div class="method-grid" role="radiogroup" aria-label="أسلوب التنفّس">' + D.breath.map(function (b) {
        return '<button class="method" type="button" role="radio" data-set="method=' + b.id + '" aria-checked="' + (b.id === cur.id) + '"><span class="m-h"><b>' + b.name + '</b><span class="m-r num">' + b.ratio + (b.phases ? ' ث' : '') + ' · ' + b.rate + '/د</span></span>' +
          '<p><strong>متى:</strong> ' + b.when + '</p><p><strong>قد يساعد على:</strong> ' + b.may + '</p></button>';
      }).join('') + '</div></section></div>';
  }
  function meditateMode() {
    return '<div class="grid-2" style="grid-template-columns:minmax(0,1.2fr) minmax(0,1fr)"><section class="card" aria-labelledby="md-h"><div class="card-head"><h2 class="card-title" id="md-h">تأمل صامت</h2><span class="count">' + n('3 د اليوم') + '</span></div>' +
        '<div class="still" aria-hidden="true"><i></i></div>' +
        '<div class="field"><span class="field-label">المدة</span><div class="opts" role="radiogroup" aria-label="المدة">' + [5, 10, 15, 20].map(function (m) { return '<button class="opt" type="button" role="radio" aria-checked="' + (m === 10) + '">' + n(m + ' د') + '</button>'; }).join('') + '</div></div>' +
        '<div class="field" style="margin-top:14px"><span class="field-label">الجرس</span><div class="seg" role="radiogroup" aria-label="الجرس"><button type="button" role="radio" aria-pressed="false">بلا</button><button type="button" role="radio" aria-pressed="true">في المنتصف</button><button type="button" role="radio" aria-pressed="false">كل ' + n(5) + ' د</button></div></div>' +
        '<div class="row" style="margin-top:18px"><button class="btn btn-primary btn-lg" type="button" data-open="run=meditate">' + ic('play') + 'بدء ' + n(10) + ' دقائق</button></div>' +
        '<p class="note-line" style="margin-top:14px">' + ic('info', 'ic-xs') + 'التأمل تمرين انتباه وليس علاجاً.</p></section>' +
      '<div class="stack"><details class="disclosure card flat" style="padding:0" open><summary>' + ic('book', 'ic-sm') + 'كيف أتأمل؟' + ic('down', 'ic-sm') + '</summary><div class="d-body"><ol style="list-style:decimal;padding-inline-start:20px;display:flex;flex-direction:column;gap:6px;font-size:var(--fs-sm);color:var(--ink-2)">' +
        '<li>جلسة مريحة، والظهر معتدل، والعينان مغمضتان أو تنظران إلى الأسفل.</li><li>ملاحظة النفَس عند الأنف أو البطن، دون تغييره.</li><li>إذا شرد الانتباه، يُلاحَظ ذلك بلطف ويعود إلى النفَس.</li><li>عند الجرس الأخير، لحظة هدوء قبل النهوض.</li></ol></div></details>' +
        '<section class="card sess-list" aria-labelledby="ml-h"><div class="card-head"><h2 class="card-title sm" id="ml-h">آخر الجلسات</h2></div>' +
          [['اليوم 07:35', '3 د · بلا جرس'], ['الإثنين 14', '10 د · في المنتصف'], ['الأحد 13', '10 د · في المنتصف'], ['السبت 12', '15 د · كل 5 د']].map(function (l) { return '<div class="log-row"><span class="lr-d">' + n(l[0]) + '</span><span class="lr-v">' + n(l[1]) + '</span></div>'; }).join('') + '</section></div></div>';
  }
  Y.screens.sessions = { render: function (s) {
    var m = s.mode === 'breath' ? 'breath' : s.mode === 'meditate' ? 'meditate' : 'focus';
    var sub = { focus: n('50 من 120 دقيقة اليوم') + '<span class="sep">|</span>درجة أمس ' + n(72), breath: n('5 دقائق اليوم') + '<span class="sep">|</span>' + n('7 أساليب'), meditate: n('3 دقائق اليوم') + '<span class="sep">|</span>' + n('4 جلسات هذا الأسبوع') }[m];
    return '<section class="screen" aria-labelledby="ph">' + ui.head({ title: 'الجلسات', sub: sub, actions: modeSwitch(m) }) +
      '<div class="section">' + (m === 'breath' ? breathMode(s.method || 'calm') : m === 'meditate' ? meditateMode() : focusMode()) + '</div></section>';
  } };

  /* Immersive session view */
  Y.overlays.run = function (kind) {
    var top = function (label, icon) {
      return '<div class="im-top"><span class="im-k">' + ic(icon, 'ic-sm') + label + '</span><div class="row" style="gap:8px;flex-wrap:nowrap">' +
        '<button class="im-btn" type="button" aria-label="الصوت" data-toast="الصوت مكتوم">' + ic('volume', 'ic-sm') + '</button>' +
        '<button class="im-btn" type="button" data-close="run" aria-label="تصغير والعودة">' + ic('min', 'ic-sm') + '</button></div></div>';
    };
    var h = '<div class="immersive" role="dialog" aria-modal="true" aria-labelledby="im-h" data-overlay="run">';
    if (Y.s.step === 'after') {
      h += top('بعد الجلسة', 'wind') + '<div class="im-mid"><h2 class="im-task" id="im-h" tabindex="-1">كيف الشعور الآن؟</h2><p class="im-sub">' + n('5 دقائق') + ' بأسلوب «' + ((D.breath.filter(function (b) { return b.id === Y.s.method; })[0] || D.breath[0]).name) + '» · ' + n('30 دورة') + '</p>' +
        '<div class="faces" role="radiogroup" aria-label="الشعور بعد الجلسة" style="width:min(520px,92vw)">' + [['face1', 'أسوأ'], ['face3', 'كما هو'], ['face4', 'أفضل قليلاً'], ['face5', 'أفضل بكثير']].map(function (f, i) {
          return '<button type="button" role="radio" aria-checked="' + (i === 2) + '" style="background:rgb(255 255 255 / .06);border-color:rgb(255 255 255 / .16);color:var(--on-immersive)">' + ic(f[0]) + f[1] + '</button>';
        }).join('') + '</div></div><div class="im-actions"><button class="btn im-solid" type="button" data-close="run" data-toast="حُفظت الجلسة">' + ic('check') + 'حفظ</button><button class="btn im-ghost" type="button" data-close="run">تخطٍّ</button></div>';
    } else if (kind === 'breath') {
      /* the run follows the chosen method: phase lengths in seconds from its ratio and rate */
      var bm = D.breath.filter(function (b) { return b.id === Y.s.method; })[0] || D.breath[0];
      var ph;
      if (bm.phases) ph = [['شهيق', 4], ['ثانٍ', 1], ['زفير طويل', 8]];
      else {
        var rr = bm.ratio.split(':').map(Number), cyc = 60 / bm.rate, unit = cyc / (rr[0] + rr[1]);
        ph = [['شهيق', Math.round(rr[0] * unit * 10) / 10], ['زفير', Math.round(rr[1] * unit * 10) / 10]];
      }
      var cyc2 = ph.reduce(function (a, p) { return a + p[1]; }, 0), total = Math.round(300 / cyc2);
      h += top('تنفّس · ' + bm.name, 'wind') + '<div class="im-mid"><div class="im-orb"><div class="im-c"><h2 class="im-phase" id="im-h" tabindex="-1">شهيق</h2><span class="im-count num">' + Math.min(3, Math.ceil(ph[0][1])) + '</span></div></div>' +
        '<div class="phases" aria-label="مراحل النفَس">' + ph.map(function (p, i) { return '<span' + (i === 0 ? ' class="on"' : '') + ' style="--f:' + p[1] + '"><i></i><b>' + p[0] + ' ' + n(String(p[1])) + ' ث</b></span>'; }).join('') + '</div>' +
        '<p class="im-meta"><span>الدورة ' + n('7 من ' + total) + '</span><span>متبقٍ ' + n('3:50') + '</span></p></div>' +
        '<div class="im-actions"><button class="btn im-ghost" type="button" data-set="step=after">إنهاء</button><button class="btn im-solid" type="button" data-toast="أُوقفت مؤقتاً">' + ic('pause') + 'إيقاف مؤقت</button></div>';
    } else if (kind === 'meditate') {
      h += top('تأمل صامت', 'leaf') + '<div class="im-mid"><span class="im-sub">متبقٍ</span><h2 class="im-time" id="im-h" tabindex="-1">06:40</h2><p class="im-sub">من ' + n('10:00') + ' · الجرس في المنتصف</p>' +
        '<div style="margin-top:28px"><div class="medline" role="img" aria-label="مضى ثلث الجلسة"><i style="--p:33%"></i><b style="--x:50%"></b></div><div class="medline-l"><span class="num">0:00</span><span>الجرس</span><span class="num">10:00</span></div></div>' +
        '<p class="im-sub" style="margin-top:24px;max-width:42ch">ملاحظة النفَس، والعودة إليه بلطف كلما شرد الانتباه.</p></div>' +
        '<div class="im-actions"><button class="btn im-ghost" type="button" data-close="run">إنهاء</button><button class="btn im-solid" type="button" data-toast="أُوقفت مؤقتاً">' + ic('pause') + 'إيقاف مؤقت</button></div>';
    } else {
      h += top('تركيز', 'timer') + '<div class="im-mid"><div class="im-ring"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="trk" cx="50" cy="50" r="46"/><circle class="val" cx="50" cy="50" r="46" pathLength="100" stroke-dasharray="22 100"/></svg>' +
        '<div class="im-c"><span class="im-sub">متبقٍ</span><h2 class="im-time" id="im-h" tabindex="-1">39:12</h2><span class="im-sub">تنتهي عند ' + n('11:20') + '</span></div></div>' +
        '<p class="im-task">مراجعة ميزانية ديسمبر</p><p class="im-meta"><span>' + n('50 د') + ' · الثانية اليوم</span><span>التالي: اجتماع ' + n('13:30') + '</span></p></div>' +
        '<div class="im-actions"><button class="btn im-ghost" type="button" data-close="run" data-toast="حُفظت الجلسة: 11 دقيقة">إنهاء</button><button class="btn im-ghost" type="button" data-toast="مُدّدت 5 دقائق"><span class="num ltr">+5</span> تمديد</button><button class="btn im-solid" type="button" data-toast="أُوقفت مؤقتاً">' + ic('pause') + 'إيقاف مؤقت</button></div>';
    }
    return h + '</div>';
  };

  /* ---------------- رسالتي ورؤيتي ---------------- */
  Y.screens.mission = { render: function () {
    var areas = [['brief', 'العمل والتطور المهني', [['إتقان العروض التقديمية', 60, 'goals'], ['شهادة التحول الرقمي', 40, 'goals']]],
      ['feet', 'الصحة', [['المشي 6,000 خطوة يومياً', 70, 'goals'], ['النوم قبل 11 مساءً', 74, 'habit']]],
      ['users', 'الأهل والأصدقاء', [['لقاء عائلي أسبوعي', 85, 'goals'], ['الاتصال بالأهل', 60, 'tasks']]],
      ['book', 'التعلّم', [['قراءة 24 كتاباً في 2026', 79, 'goals'], ['قراءة 20 صفحة', 78, 'habit']]],
      ['archive', 'المال', [['ادخار 2027', 35, 'goals']]]];
    return '<section class="screen" aria-labelledby="ph">' + ui.msw('progress') +
      ui.head({ eyebrow: 'الخطة حتى ' + n('31 ديسمبر 2031'), title: 'رسالتي ورؤيتي', sub: 'آخر تعديل ' + n('2 نوفمبر 2026'),
        actions: '<button class="btn btn-ghost" type="button" data-toast="المحرر خارج هذه العينة">' + ic('edit') + 'تعديل</button>' }) +
      '<section class="card mission-card section">' +
        '<div class="mission-sec"><div class="mission-label">' + ic('quote', 'ic-sm') + 'الرسالة</div><p class="mission-text">' + D.mission + '</p></div><hr class="mission-hr">' +
        '<div class="mission-sec"><div class="mission-label">' + ic('compass', 'ic-sm') + 'الرؤية ' + n(2031) + '</div><p class="vision-text">' + n(D.vision) + '</p></div><hr class="mission-hr">' +
        '<div class="mission-sec"><div class="mission-label">' + ic('heart', 'ic-sm') + 'السبب العميق</div>' +
          '<div class="empty" style="align-items:flex-start;text-align:start;padding:8px 0"><p>يُكتب بكلمات صاحب الحساب وحده، ولا يقترحه المساعد ولا يكتبه. ويظهر هنا فقط، لا في شاشة اليوم.</p>' +
          '<div class="row" style="justify-content:flex-start"><button class="btn btn-ghost" type="button" data-toast="المحرر خارج هذه العينة">' + ic('pen') + 'كتابة السبب العميق</button></div></div></div>' +
      '</section>' +
      '<section class="section" aria-labelledby="ar-h"><div class="section-label" style="margin:20px 0 10px"><h2 class="card-title" id="ar-h">ما يخدم الرؤية</h2><span class="muted">الأهداف والعادات حسب المجال</span></div><div class="areas">' +
        areas.map(function (a) {
          return '<div class="area"><h3>' + ic(a[0], 'ic-sm') + a[1] + '</h3>' + a[2].map(function (x) { return '<a href="?screen=' + x[2] + '" data-go="' + x[2] + '"><span style="flex:1;min-width:0">' + n(x[0]) + '</span><span class="bar"><i style="--p:' + x[1] + '%"></i></span><span class="num muted" style="font-size:var(--fs-cap);min-width:32px;text-align:end">' + x[1] + '%</span></a>'; }).join('') + '</div>';
        }).join('') + '</div></section></section>';
  } };

  /* ---------------- المراجعة ---------------- */
  Y.screens.review = { render: function (s) {
    var tab = s.tab === 'journal' ? 'journal' : s.tab === 'mood' ? 'mood' : 'week';
    var tabs = '<div class="seg seg-lg" role="tablist" aria-label="المراجعة">' + [['week', 'الأسبوع'], ['journal', 'اليوميات'], ['mood', 'المزاج']].map(function (x) { return '<button type="button" role="tab" data-set="tab=' + (x[0] === 'week' ? '' : x[0]) + '" aria-selected="' + (tab === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div>';
    var body;
    if (tab === 'journal') {
      var ent = [['الإثنين 14 ديسمبر', 'المساء', 'face4', 'يوم طويل لكنه منظم. أُنجز تحديث خطة العرض، وبقي إرسال العرض للفريق إلى الغد. المشي بعد العصر كان أفضل جزء في اليوم.'],
        ['الإثنين 14 ديسمبر', 'الصباح', 'face3', 'الأولويات: خطة العرض، والبريد، والاتصال بالمرشد. الحماس متوسط بعد نوم متأخر.'],
        ['الأحد 13 ديسمبر', 'المساء', 'face5', 'أفضل يوم هذا الأسبوع. ساعتان من التركيز صباحاً، وزيارة قصيرة للأهل.'],
        ['السبت 12 ديسمبر', 'المساء', 'face4', 'مراجعة الأسبوع: العادات المسائية تحتاج وقتاً أبكر للتذكير.']];
      body = '<div class="grid-2 aside"><section class="card">' + ent.map(function (e) {
        return '<article class="entry"><div class="e-h">' + ic(e[2], 'ic-sm') + '<b style="color:var(--ink);font-weight:600">' + n(e[0]) + '</b><span>·</span><span>' + e[1] + '</span></div><p>' + e[3] + '</p></article>';
      }).join('') + '</section><div class="stack"><section class="card"><div class="card-head"><h2 class="card-title sm">بحث في اليوميات</h2></div><label class="search-field">' + ic('search', 'ic-sm') + '<span class="sr">بحث</span><input type="search" placeholder="كلمة أو تاريخ…"></label>' +
        '<div class="opts" style="margin-top:12px"><button class="opt" type="button" aria-pressed="true">الكل</button><button class="opt" type="button" aria-pressed="false">الصباح</button><button class="opt" type="button" aria-pressed="false">المساء</button></div></section>' +
        '<section class="card tint"><p class="note-line" style="color:var(--ink-2);font-size:var(--fs-sm)">' + ic('lock', 'ic-xs') + 'اليوميات خاصة. لا تصل إلى المساعد إلا إذا فُعّل ذلك في الإعدادات.</p></section></div></div>';
    } else if (tab === 'mood') {
      var lv = [3, 4, 4, 0, 3, 2, 4, 4, 5, 3, 0, 4, 4, 3, 3, 4, 5, 4, 0, 3, 3, 4, 4, 5, 4, 0, 4, 3];
      var names = ['أربعاء', 'خميس', 'جمعة', 'سبت', 'أحد', 'إثنين', 'ثلاثاء'];
      body = '<div class="grid-2"><section class="card" aria-labelledby="mg-h"><div class="card-head"><h2 class="card-title" id="mg-h">آخر ' + n(4) + ' أسابيع</h2><span class="count">' + n('18 نوفمبر – 15 ديسمبر') + '</span></div>' +
        '<div class="mood-grid" style="margin-bottom:6px">' + names.map(function (d) { return '<span class="muted" style="font-size:11px;text-align:center">' + d + '</span>'; }).join('') + '</div>' +
        '<div class="mood-grid" role="img" aria-label="المزاج اليومي في آخر 28 يوماً، المتوسط 3.9">' + lv.map(function (v, i) { return '<span class="md l' + v + '">' + (v ? v : '—') + '</span>'; }).join('') + '</div>' +
        '<div class="yr-legend" style="margin-top:12px"><span>صعب</span><i style="background:var(--s1)"></i><i style="background:var(--s2)"></i><i style="background:var(--s3)"></i><i style="background:var(--s4)"></i><i style="background:var(--s5)"></i><span>رائع</span><span style="margin-inline-start:12px">— لم يُسجَّل</span></div></section>' +
        '<div class="stack"><section class="card" aria-labelledby="mc-h"><div class="card-head"><h2 class="card-title sm" id="mc-h">ما يرافق الأيام الأفضل</h2></div><div class="corr">' +
        [['النوم قبل 11', 78], ['تركيز 90 د فأكثر', 64], ['المشي 6,000 خطوة', 58], ['يوم بلا اجتماعات', 41]].map(function (c) { return '<div class="corr-row"><span>' + n(c[0]) + '</span><span class="bar"><i style="--p:' + c[1] + '%"></i></span><span class="num muted">' + c[1] + '%</span></div>'; }).join('') + '</div>' +
        '<p class="note-line" style="margin-top:12px">' + ic('info', 'ic-xs') + 'نسبة الأيام الجيدة أو الرائعة حين يتحقق الشرط. ترافُق لا سبب، ومن ' + n(24) + ' يوماً مسجّلاً.</p></section>' +
        '<section class="card"><div class="kv" style="--n:3"><div><b class="num">3.9</b><span>المتوسط</span></div><div><b class="num">24</b><span>يوماً مسجّلاً</span></div><div><b>جيد</b><span>الأكثر تكراراً</span></div></div></section></div></div>';
    } else {
      body = '<div class="grid-2"><div class="stack"><section class="card" aria-labelledby="rq-h"><div class="card-head"><h2 class="card-title" id="rq-h">أسئلة الأسبوع</h2><span class="saved">' + ic('check', 'ic-xs') + 'محفوظة</span></div><div class="review-q">' +
          '<div class="field"><label class="field-label" for="q1">ما الذي سار جيداً؟</label><textarea class="textarea" id="q1" rows="2">ساعات التركيز الصباحية ثابتة، وتحديث خطة العرض انتهى قبل موعده.</textarea></div>' +
          '<div class="field"><label class="field-label" for="q2">ما الذي يحتاج تحسيناً؟</label><textarea class="textarea" id="q2" rows="2">العادات المسائية، خصوصاً الشاشات بعد العاشرة.</textarea></div>' +
          '<div class="field"><label class="field-label" for="q3">تركيز الأسبوع القادم</label><textarea class="textarea" id="q3" rows="2" placeholder="جملة واحدة"></textarea></div></div></section>' +
        '<section class="card" aria-labelledby="rl-h"><div class="card-head"><h2 class="card-title" id="rl-h">المهام</h2><span class="count">' + n('11 من 19') + '</span></div><div class="lists3">' +
          '<div><h3>' + ic('check', 'ic-sm') + 'أُنجز</h3><ul><li>تحديث خطة العرض</li><li>إرسال تقرير نوفمبر</li><li>تجديد اشتراك النادي</li></ul></div>' +
          '<div><h3>' + ic('clock', 'ic-sm') + 'لم يكتمل</h3><ul><li>إرسال عرض المشروع للفريق</li><li>مراجعة ميزانية ديسمبر</li></ul></div>' +
          '<div><h3>' + ic('fwd', 'ic-sm') + 'ينتقل للقادم</h3><ul><li>تحديث السيرة الذاتية</li><li>التسجيل في الورشة</li></ul></div></div></section></div>' +
        '<div class="stack"><section class="card" aria-labelledby="rn-h"><div class="card-head"><h2 class="card-title sm" id="rn-h">أرقام الأسبوع</h2><span class="count">' + n('13 – 19 ديسمبر') + '</span></div>' +
          '<div class="kv" style="--n:2"><div><b class="num ltr">74%</b><span>العادات</span></div><div><b>' + n('4 س 25 د') + '</b><span>التركيز</span></div><div><b class="num">11 <small>من 19</small></b><span>المهام</span></div><div><b class="num">3.9</b><span>متوسط المزاج</span></div></div></section>' +
        '<section class="ai-note" aria-labelledby="ra-h"><div class="ai-h" id="ra-h">' + ic('spark', 'ic-sm') + 'ملخص من مساعد يومي</div>' +
          '<p>أسبوع ثابت في الصباح وأضعف في المساء. التركيز في المتوسط ' + n(88) + ' دقيقة يومياً، وأعلاه الإثنين. هدف القراءة متأخر بكتابين عن الوتيرة، ويكفي ' + n(25) + ' صفحة يومياً لاستدراكه قبل نهاية الشهر.</p>' +
          '<div class="ai-src"><span>المصادر: العادات، وجلسات التركيز، والأهداف</span><span>· يُراجَع قبل الاعتماد</span></div>' +
          '<div class="row" style="margin-top:10px"><button class="btn btn-ghost btn-sm" type="button" data-toast="أُعيد توليد الملخص">' + ic('refresh', 'ic-sm') + 'إعادة التوليد</button><button class="btn btn-quiet btn-sm" type="button" data-open="ask">سؤال عن الأسبوع</button></div></section></div></div>';
    }
    return '<section class="screen" aria-labelledby="ph">' + ui.msw('progress') +
      ui.head({ title: 'المراجعة', sub: 'مراجعة الأسبوع يوم السبت<span class="sep">|</span>آخرها ' + n('12 ديسمبر'), actions: tabs }) + '<div class="section">' + body + '</div></section>';
  } };

  /* ---------------- الإعدادات ---------------- */
  Y.screens.settings = { render: function (s) {
    var cur = s.section || 'me';
    var nav = [['me', 'أنا', 'user', 'الملف والدورة'], ['remind', 'التذكيرات والراحة', 'bell', 'الأيام والتنبيهات'], ['ai', 'الذكاء', 'spark', 'مساعد يومي'], ['device', 'الجهاز والعرض والخصوصية', 'monitor', 'المظهر والبيانات']];
    var sw = function (title, sub, on, lock) { return '<div class="set-row"><div class="sr-t"><b>' + title + '</b>' + (sub ? '<span>' + n(sub) + '</span>' : '') + '</div><button class="switch" type="button" role="switch" aria-checked="' + !!on + '" aria-label="' + title + '"' + (lock ? ' disabled' : '') + '></button></div>'; };
    var days = function (on, label) { return '<div class="day7" role="group" aria-label="' + label + '">' + ['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'].map(function (d) { return '<button type="button" role="checkbox" aria-checked="' + (on.indexOf(d) > -1) + '">' + d + '</button>'; }).join('') + '</div>'; };
    var field = function (id, label, val, hint) { return '<div class="field"><label class="field-label" for="' + id + '">' + label + '</label><input class="input" id="' + id + '" value="' + val + '">' + (hint ? '<span class="field-hint">' + hint + '</span>' : '') + '</div>'; };
    var html = '<section class="screen" aria-labelledby="ph">' + ui.head({ title: 'الإعدادات', sub: '<span class="saved">' + ic('check', 'ic-xs') + 'كل تغيير يُحفظ فوراً</span>' }) +
      '<div class="settings"><nav class="set-nav" aria-label="أقسام الإعدادات">' + nav.map(function (x) {
        return '<a href="#set-' + x[0] + '" data-set="section=' + (x[0] === 'me' ? '' : x[0]) + '"' + (cur === x[0] ? ' aria-current="true"' : '') + '>' + ic(x[2], 'ic-sm') + '<span class="sn-t">' + x[1] + (cur === x[0] ? '<span class="sn-sub">' + x[3] + '</span>' : '') + '</span></a>';
      }).join('') + '</nav><div>' +
      '<section class="set-sec" id="set-me" aria-labelledby="sm-h"><h2 class="set-sec-h" id="sm-h">' + ic('user') + 'أنا</h2><div class="set-cards">' +
        '<section class="card"><div class="card-head"><h3 class="card-title sm">الملف</h3></div><div class="stack" style="gap:12px">' + field('pn', 'الاسم المعروض', 'عبدالله') +
          '<div class="set-row"><div class="sr-t"><b>الدخول</b><span>حساب Google مرتبط</span></div><button class="btn btn-ghost btn-sm" type="button">إدارة</button></div></div></section>' +
        '<section class="card"><div class="card-head"><h3 class="card-title sm">الوقت والتقويم</h3></div><div class="set-row"><div class="sr-t"><b>المنطقة الزمنية</b><span>مكة المكرمة (UTC+3)</span></div></div>' +
          '<div class="set-row"><div class="sr-t"><b>بداية الأسبوع</b><span>الأحد</span></div></div><div class="set-row"><div class="sr-t"><b>التقويم</b><span>ميلادي</span></div></div></section>' +
        '<section class="card span2"><div class="card-head"><h3 class="card-title sm">الدورة الحالية</h3><span class="pill open">الدورة الثانية</span></div><div class="kv" style="--n:3"><div><b>' + n('30 نوفمبر') + '</b><span>البداية</span></div><div><b class="num">90</b><span>يوماً</span></div><div><b class="num">16</b><span>اليوم الحالي</span></div></div></section>' +
      '</div></section>' +
      '<section class="set-sec" id="set-remind" aria-labelledby="sr-h"><h2 class="set-sec-h" id="sr-h">' + ic('bell') + 'التذكيرات والراحة</h2><div class="set-cards">' +
        '<section class="card"><div class="card-head"><h3 class="card-title sm">التذكيرات</h3></div>' + sw('يومية الصباح', 'كل يوم 07:30', true) + sw('يومية المساء', 'كل يوم 21:30', true) + sw('مراجعة الأسبوع', 'السبت 10:00', true) + sw('تذكيرات العادات', 'حسب وقت كل عادة', true) + sw('ساعات الهدوء', 'من 22:00 إلى 07:00، بلا تنبيهات', true) + '</section>' +
        '<section class="card"><div class="card-head"><h3 class="card-title sm">أيام الراحة</h3></div>' + days(['جمعة'], 'أيام الراحة') +
          '<p class="field-hint" style="margin-top:8px">لا تُحسب العادات فيها، ولا تنقطع السلاسل.</p>' +
          '<div class="field" style="margin-top:14px"><span class="field-label">أيام السماح في الأسبوع</span><div class="seg" role="radiogroup" aria-label="أيام السماح"><button type="button" role="radio" aria-pressed="false">بلا</button><button type="button" role="radio" aria-pressed="false">يوم</button><button type="button" role="radio" aria-pressed="true">يومان</button></div></div>' +
          '<div class="field" style="margin-top:14px"><span class="field-label">يوم المراجعة</span>' + days(['سبت'], 'يوم المراجعة') + '</div></section>' +
        '<section class="card span2"><div class="card-head"><h3 class="card-title sm">أمثلة التنبيهات</h3><span class="count">بصياغة هادئة بلا ضغط</span></div>' +
          '<div class="nudge-ex">' + ic('bell', 'ic-sm') + '<div><b>عادة · ' + n('10:00') + '</b>وقت القراءة. ' + n(12) + ' صفحة مضت من ' + n(20) + '.</div></div>' +
          '<div class="nudge-ex">' + ic('cal', 'ic-sm') + '<div><b>موعد · تنبيه مخصص</b>اجتماع مراجعة الربع الرابع بعد ' + n(30) + ' دقيقة.</div></div></section>' +
      '</div></section>' +
      '<section class="set-sec" id="set-ai" aria-labelledby="sa-h"><h2 class="set-sec-h" id="sa-h">' + ic('spark') + 'الذكاء</h2><div class="set-cards">' +
        '<section class="card"><div class="card-head"><h3 class="card-title sm">مساعد يومي</h3><span class="pill open">المرحلة أ · قراءة فقط</span></div>' +
          sw('استعمال اليوميات في الإجابات', 'معطّل افتراضياً', false) + sw('ذكر المصادر في كل إجابة', 'دائماً', true, true) +
          '<div class="field" style="margin-top:12px"><span class="field-label">النطاق الافتراضي</span><div class="seg" role="radiogroup" aria-label="النطاق"><button type="button" role="radio" aria-pressed="true">' + n('7 أيام') + '</button><button type="button" role="radio" aria-pressed="false">' + n('30 يوماً') + '</button><button type="button" role="radio" aria-pressed="false">الدورة</button></div></div>' +
          '<p class="note-line" style="margin-top:12px">' + ic('info', 'ic-xs') + 'الأفعال، مثل إضافة مهمة أو نقلها، تأتي في مرحلة لاحقة، وبتأكيد قبل كل فعل وتراجع بعده.</p></section>' +
        '<section class="card"><div class="card-head"><h3 class="card-title sm">الخصوصية في الذكاء</h3></div><p class="note-line" style="font-size:var(--fs-sm);color:var(--ink-2)">' + ic('lock', 'ic-xs') + 'تُرسل بيانات النطاق المختار فقط عند كل سؤال، ولا تُستعمل لتدريب النماذج. السبب العميق لا يُرسل أبداً.</p>' +
          '<div class="row" style="margin-top:12px"><button class="btn btn-ghost btn-sm" type="button">' + ic('history', 'ic-sm') + 'سجل المحادثات</button><button class="btn btn-danger btn-sm" type="button" data-toast="يحتاج تأكيداً في التطبيق الفعلي">حذف السجل</button></div></section>' +
      '</div></section>' +
      '<section class="set-sec" id="set-device" aria-labelledby="sd-h"><h2 class="set-sec-h" id="sd-h">' + ic('monitor') + 'الجهاز والعرض والخصوصية</h2><div class="set-cards">' +
        '<section class="card"><div class="card-head"><h3 class="card-title sm">المظهر</h3></div><div class="themes" role="radiogroup" aria-label="السمة">' +
          [['l', 'فاتح', 'light'], ['d', 'داكن', 'dark'], ['a', 'تلقائي', '']].map(function (t) { var on = (Y.s.theme === 'dark' ? 'dark' : 'light') === t[2]; return '<button class="theme-opt" type="button" role="radio" aria-checked="' + on + '"' + (t[2] ? ' data-set="theme=' + t[2] + '"' : '') + '><span class="tp ' + t[0] + '"><i></i><i></i></span><span>' + t[1] + (on ? ic('check', 'ic-sm') : '') + '</span></button>'; }).join('') + '</div>' +
          '<div class="field" style="margin-top:14px"><span class="field-label">حجم النص</span><div class="seg" role="radiogroup" aria-label="حجم النص"><button type="button" role="radio" aria-pressed="false">أصغر</button><button type="button" role="radio" aria-pressed="true">عادي</button><button type="button" role="radio" aria-pressed="false">أكبر</button></div></div>' +
          sw('تقليل الحركة', 'يتبع إعداد الجهاز', false) + sw('تقليل الشفافية', 'خلفيات مصمتة للعناصر العائمة', false) + '</section>' +
        '<section class="card"><div class="card-head"><h3 class="card-title sm">الربط</h3></div><div class="set-row"><div class="sr-t"><b>Apple Health</b><span>غير متصل · الخطوات والنوم</span></div><button class="btn btn-ghost btn-sm" type="button" data-toast="الربط من تطبيق الجوال">ربط</button></div>' +
          '<div class="set-row"><div class="sr-t"><b>استيراد من Notion</b><span>مرة واحدة · تم في ' + n('20 نوفمبر') + '</span></div></div></section>' +
        '<section class="card span2"><div class="card-head"><h3 class="card-title sm">البيانات</h3></div><div class="row"><button class="btn btn-ghost" type="button" data-toast="جارٍ تجهيز ملف التصدير">' + ic('download') + 'تصدير كل البيانات</button><span class="grow" style="flex:1"></span><button class="btn btn-danger" type="button" data-toast="يحتاج تأكيداً في التطبيق الفعلي">حذف الحساب</button></div>' +
          '<p class="field-hint" style="margin-top:8px">الحذف نهائي بعد ' + n(30) + ' يوماً، ويمكن التراجع عنه قبلها.</p></section>' +
      '</div></section></div></div></section>';
    return html;
  },
    after: function (root, s) {
      if (s.section) { var el = root.querySelector('#set-' + s.section); if (el) el.scrollIntoView({ block: 'start' }); }
    }
  };

  /* ---------------- مساعد يومي: shared body ---------------- */
  function askEmpty(four) {
    var sg = [['sun', 'تخطيط اليوم', n('6 مهام مفتوحة، وساعتان و50 دقيقة قبل الاجتماع')], ['clock', 'ما المتأخر الآن؟', 'مهمة واحدة متأخرة منذ أمس: إرسال عرض المشروع للفريق'],
      ['chart', 'مراجعة هذا الأسبوع', 'العادات <span class="num ltr">74%</span> في آخر ' + n(7) + ' أيام، والتركيز ' + n('4 س 25 د')], ['target', 'أي هدف يحتاج انتباهاً؟', 'هدف القراءة متأخر عن الوتيرة بكتابين']];
    return '<div class="as-empty"><div class="as-hero">' + ic('spark', 'ic-xl') + '</div><h3>صباح الخير</h3><p>سؤال عن الأيام المسجّلة والمهام والأهداف، بإجابات تذكر مصادرها.</p></div>' +
      '<p class="phase-note">' + ic('info', 'ic-sm') + '<span>المرحلة الأولى: قراءة وإجابة فقط، لحساب المالك. والأفعال مثل إضافة مهمة أو نقلها تأتي لاحقاً، بتأكيد قبل كل فعل.</span></p>' +
      '<p class="as-kicker">مقترحات من بيانات اليوم</p><ul class="suggest">' + sg.slice(0, four ? 4 : 3).map(function (x) {
        return '<li><button class="sg" type="button" data-act="ask-action"><span class="sg-ico">' + ic(x[0], 'ic-sm') + '</span><span class="sg-text"><b>' + x[1] + '</b><span class="sg-desc">' + x[2] + '</span></span>' + ic('fwd', 'ic-sm chev') + '</button></li>';
      }).join('') + '</ul>';
  }
  function askThread() {
    var c = Y.s.card || 'preview';
    var head = { preview: ['listplus', 'معاينة: نقل مهمة إلى الغد', '<span class="pill amber">مثال من المرحلة التالية</span>'], done: ['ccheck', 'نُقلت المهمة إلى الغد', '<span class="pill ok">تمّ</span>'], undone: ['undo', 'تم التراجع، والمهمة باقية اليوم', '<span class="pill open">أُلغي النقل</span>'], cancel: ['x', 'أُلغيت المعاينة', '<span class="pill open">لم يتغير شيء</span>'] }[c];
    var actions = c === 'preview' ? '<button class="btn btn-primary" type="button" data-act="card-confirm">' + ic('check', 'ic-sm') + 'تأكيد</button><button class="btn btn-ghost" type="button">' + ic('edit', 'ic-sm') + 'تعديل</button><button class="btn btn-quiet" type="button" data-act="card-cancel">إلغاء</button>' :
      c === 'done' ? '<button class="btn btn-ghost" type="button" data-go="tasks&tab=upcoming">' + ic('ext', 'ic-sm') + 'فتح</button><button class="btn btn-ghost" type="button" data-act="card-undo">' + ic('undo', 'ic-sm') + 'تراجع</button>' : '';
    return '<div class="thread"><div class="bubble">ما المهام التي يمكن تأجيلها اليوم لأتفرغ للاجتماع؟</div>' +
      '<div class="reply"><span class="av">' + ic('spark', 'ic-sm') + '</span><div class="reply-body">' +
        '<p>قبل الاجتماع ساعتان و' + n(50) + ' دقيقة، ومهام اليوم المفتوحة تحتاج نحو ' + n('2 س 20 د') + '. الأقل ارتباطاً بموعد:</p>' +
        '<ul><li><span class="num">1.</span><span>شراء مستلزمات المنزل · ' + n('20 د') + '، بلا موعد ولا هدف.</span></li><li><span class="num">2.</span><span>حجز موعد صيانة السيارة · ' + n('10 د') + '، مجدولة ' + n('15:00') + ' ويمكن بقاؤها.</span></li></ul>' +
        '<p>المهمة المتأخرة «إرسال عرض المشروع للفريق» مرتبطة بعرض الغد، فالأفضل إنهاؤها قبل الاجتماع.</p>' +
        '<div class="action-card' + (c === 'done' ? ' is-done' : c === 'undone' || c === 'cancel' ? ' is-undone' : '') + '"><div class="ac-head">' + ic(head[0], 'ic-sm') + '<span>' + head[1] + '</span>' + head[2] + '</div>' +
          '<dl class="ac-rows"><div class="ac-row"><dt>المهمة</dt><dd>شراء مستلزمات المنزل</dd></div><div class="ac-row"><dt>من</dt><dd>اليوم</dd></div><div class="ac-row"><dt>إلى</dt><dd>الأربعاء، ' + n('16 ديسمبر · 18:00') + '</dd></div></dl>' +
          (actions ? '<div class="ac-actions">' + actions + '</div>' : '') + (c === 'done' ? '<p class="ac-note">يمكن التراجع خلال هذه المحادثة.</p>' : '') + '</div>' +
        '<details class="sources"><summary>' + ic('down', 'ic-xs') + 'المصادر (' + n(3) + ')</summary><ul><li>مهام اليوم · ' + n(8) + '</li><li>تقويم الثلاثاء ' + n(15) + '</li><li>هدف: إتقان العروض التقديمية</li></ul></details>' +
        '<div class="row" style="justify-content:space-between"><div class="chips"><button class="chip" type="button">ترتيب ما تبقى</button><button class="chip" type="button">تذكير قبل الاجتماع</button></div>' +
        '<div class="reply-tools"><button class="icon-btn" type="button" aria-label="نسخ الإجابة">' + ic('copy', 'ic-sm') + '</button><button class="icon-btn" type="button" aria-label="إعادة التوليد">' + ic('refresh', 'ic-sm') + '</button></div></div>' +
      '</div></div></div>';
  }
  function askFoot() {
    return '<div class="as-foot"><div class="scope-wrap"><div class="scope" role="group" aria-label="نطاق البيانات"><button type="button" aria-pressed="true">' + n('آخر 7 أيام') + '</button><button type="button" aria-pressed="false">' + n('آخر 30 يوماً') + '</button><button type="button" aria-pressed="false">الدورة كلها</button></div></div>' +
      '<div class="composer"><button class="icon-btn" type="button" aria-label="إرفاق هدف أو عادة أو مهمة كسياق">' + ic('plus', 'ic-sm') + '</button><label class="sr" for="ask-in">سؤال لمساعد يومي</label>' +
      '<textarea id="ask-in" rows="1" placeholder="سؤال عن اليوم أو الأسبوع أو الأهداف…"></textarea><button class="icon-btn send" type="button" aria-label="إرسال" data-act="ask-action">' + ic('up', 'ic-sm') + '</button></div>' +
      '<p class="privacy">' + ic('lock', 'ic-xs') + '<span>قد يخطئ المساعد؛ تُراجَع التفاصيل قبل الاعتماد. تُرسل بيانات النطاق المختار فقط، ولا تُستعمل للتدريب.</span></p></div>';
  }
  Y.overlays.ask = function () {
    var act = Y.s.ask === 'action';
    return '<aside class="assistant" id="assistant" role="dialog" aria-modal="false" aria-labelledby="as-h" data-overlay="ask"><header class="as-head"><div class="as-title"><span class="as-badge">' + ic('spark', 'ic-sm') + '</span><h2 id="as-h" tabindex="-1">مساعد يومي</h2></div>' +
      '<div class="as-tools"><button class="icon-btn" type="button" aria-label="محادثة جديدة" title="محادثة جديدة" data-act="ask-new">' + ic('pen', 'ic-sm') + '</button>' +
      '<button class="icon-btn" type="button" aria-label="سجل المحادثات" title="سجل المحادثات" data-act="expand-ask">' + ic('history', 'ic-sm') + '</button>' +
      '<button class="icon-btn hide-m" type="button" aria-label="توسيع إلى صفحة كاملة" title="توسيع إلى صفحة كاملة" data-act="expand-ask">' + ic('max', 'ic-sm') + '</button>' +
      '<button class="icon-btn" type="button" aria-label="إغلاق" title="إغلاق" data-close="ask">' + ic('x', 'ic-sm') + '</button></div></header>' +
      '<div class="as-body">' + (act ? askThread() : askEmpty(false)) + '</div>' + askFoot() + '</aside>';
  };
  Y.screens.ask = { render: function (s) {
    var act = s.ask === 'action';
    var hist = [['اليوم', [['المهام التي يمكن تأجيلها', '10:41', true], ['تخطيط صباح الثلاثاء', '07:44']]], ['هذا الأسبوع', [['مراجعة العادات المسائية', 'الإثنين'], ['كم ساعة تركيز في نوفمبر؟', 'الأحد']]], ['سابقاً', [['ملخص الدورة الأولى', '29 نوفمبر'], ['أفضل أوقات القراءة', '22 نوفمبر']]]];
    return '<section class="screen" aria-labelledby="ph"><h1 class="sr" id="ph">مساعد يومي</h1><div class="ask-view">' +
      '<section class="card ask-main"><header class="as-head"><div class="as-title"><span class="as-badge">' + ic('spark', 'ic-sm') + '</span><h2>' + (act ? 'المهام التي يمكن تأجيلها' : 'محادثة جديدة') + '</h2></div>' +
        '<div class="as-tools"><button class="icon-btn" type="button" aria-label="محادثة جديدة" data-set="ask=1&card=">' + ic('pen', 'ic-sm') + '</button><button class="icon-btn" type="button" aria-label="تصغير إلى لوحة جانبية" title="تصغير إلى لوحة" data-act="collapse-ask">' + ic('min', 'ic-sm') + '</button></div></header>' +
        '<div class="as-body"><div class="thread">' + (act ? askThread() : askEmpty(true)) + '</div></div>' + askFoot() + '</section>' +
      '<aside class="card ask-hist" aria-label="سجل المحادثات"><button class="btn btn-ghost btn-block" type="button" data-set="ask=1&card=">' + ic('pen', 'ic-sm') + 'محادثة جديدة</button>' +
        hist.map(function (g) { return '<div class="hh">' + g[0] + '</div>' + g[1].map(function (x) { return '<a href="?screen=ask&ask=action" data-set="ask=action"' + (x[2] && act ? ' aria-current="true"' : '') + '>' + x[0] + '<span>' + n(x[1]) + '</span></a>'; }).join(''); }).join('') +
      '</aside></div></section>';
  } };
})();
