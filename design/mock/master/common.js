/* =====================================================================
   أدوات مشتركة لشاشات المحاكاة الـ 12:
   الأيقونات (نفس مجموعة Icon.tsx)، والوجوه الخمسة (نفس mood-breath.tsx)،
   والقشرة الجوالية (390 × 844)، ومزامنة الوضع والزجاج والحالة مع المعرض.
   ===================================================================== */
(function () {
  const ICONS = {
    home: '<path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" />',
    sun: '<circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" />',
    moon: '<path d="M19.5 14.5A8 8 0 1 1 9.5 4.5a6.5 6.5 0 0 0 10 10z" />',
    chart: '<path d="M5 20v-6M10 20V9M15 20v-8M20 20V5" />',
    wind: '<path d="M3 9h11a3 3 0 1 0-3-3M3 15h14a3 3 0 1 1-3 3M3 12h7" />',
    timer: '<circle cx="12" cy="13.5" r="7" /><path d="M12 13.5V10M10 3h4M18 7l1.2-1.2" />',
    chat: '<path d="M5 4.5h14a1.5 1.5 0 0 1 1.5 1.5v9.5A1.5 1.5 0 0 1 19 17h-8.5L6 20.5V17H5a1.5 1.5 0 0 1-1.5-1.5V6A1.5 1.5 0 0 1 5 4.5z" /><path d="M8.5 10.8h.01M12 10.8h.01M15.5 10.8h.01" stroke-width="2.6" />',
    plus: '<path d="M12 5v14M5 12h14" />',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5" />',
    chev: '<path d="M14.5 6 8.5 12l6 6" />',
    back: '<path d="M9.5 6l6 6-6 6" />',
    down: '<path d="M6.5 9.5l5.5 5.5 5.5-5.5" />',
    up: '<path d="M6.5 14.5l5.5-5.5 5.5 5.5" />',
    x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />',
    info: '<circle cx="12" cy="12" r="8.5" /><path d="M12 11v5M12 8h.01" />',
    gear: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" />',
    clock: '<circle cx="12" cy="12" r="8" /><path d="M12 8v4.2l2.8 1.8" />',
    target: '<circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.5" /><path d="M12 12h.01" stroke-width="3" />',
    cal: '<rect x="4" y="5.5" width="16" height="14.5" rx="3" /><path d="M4 10h16M9 3.5v4M15 3.5v4" />',
    pulse: '<path d="M3 12h4l2.2-5 4.2 10 2.2-5H21" />',
    smile: '<circle cx="12" cy="12" r="8.5" /><path d="M8.8 14.2c1.8 1.8 4.6 1.8 6.4 0M9.3 10h.01M14.7 10h.01" stroke-width="2" />',
    drop: '<path d="M12 3.5c3 4 6 7.2 6 10.5a6 6 0 0 1-12 0c0-3.3 3-6.5 6-10.5z" />',
    book: '<path d="M3.5 5.5c2.8-1 5.8-1 8.5.7 2.7-1.7 5.7-1.7 8.5-.7v13c-2.8-1-5.8-1-8.5.7-2.7-1.7-5.7-1.7-8.5-.7zM12 6.2v13" />',
    walk: '<circle cx="13.5" cy="4.5" r="1.8" /><path d="M10.5 21l2-6-2.8-2.6 1.2-4.4 3 3 3.1 1M9.7 12.4 7.5 16" />',
    alert: '<path d="M12 4 21 19.5H3z" /><path d="M12 10v4.5M12 17h.01" />',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />',
    list: '<path d="M9 7h11M9 12h11M9 17h11M4.5 7h.01M4.5 12h.01M4.5 17h.01" />',
    key: '<circle cx="8" cy="15" r="4" /><path d="M11 12l8-8M16 7l2.5 2.5M14 9l2 2" />',
    sparkle: '<path d="M12 4c.6 3.8 2.2 5.4 6 6-3.8.6-5.4 2.2-6 6-.6-3.8-2.2-5.4-6-6 3.8-.6 5.4-2.2 6-6zM18.5 15.5c.3 1.6 1 2.3 2.5 2.5-1.5.3-2.2 1-2.5 2.5-.3-1.5-1-2.2-2.5-2.5 1.5-.2 2.2-.9 2.5-2.5z" />',
    send: '<path d="M20 4 9.5 14.5M20 4l-6.5 16-4-5.5L4 10.5z" />',
    heart: '<path d="M12 19.5s-7.5-4.4-7.5-10a4.2 4.2 0 0 1 7.5-2.6A4.2 4.2 0 0 1 19.5 9.5c0 5.6-7.5 10-7.5 10z" />',
    user: '<circle cx="12" cy="8.5" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" />',
    tasks: '<path d="M4 6.5 5.6 8 8.5 5M4 12.5 5.6 14l2.9-3M4 18.5 5.6 20l2.9-3M11.5 6.5H20M11.5 12.5H20M11.5 18.5H20" />',
    note: '<path d="M6 3.5h8.5L19 8v11.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z" /><path d="M14 3.5V8h5M8.5 12.5h7M8.5 16h4.5" />',
    thumbUp: '<path d="M7 10v10M11 10l2.5-6a2 2 0 0 1 2 2v4h3.5a2 2 0 0 1 2 2.3l-1 6A2 2 0 0 1 18 20H7V10h4zM4 10h3v10H4z" />',
    thumbDown: '<path d="M17 14V4M13 14l-2.5 6a2 2 0 0 1-2-2v-4H5a2 2 0 0 1-2-2.3l1-6A2 2 0 0 1 6 4h11v10h-4zM20 14h-3V4h3z" />',
    download: '<path d="M12 4v11M8 11l4 4 4-4M5 19h14" />',
    trash: '<path d="M5 7h14M9 7V5h6v2M7 7l1 13h8l1-13M10 11v5M14 11v5" />',
  };

  function icon(name, size) {
    const cls = ['ico', size || ''].filter(Boolean).join(' ');
    return `<svg viewBox="0 0 24 24" class="${cls}" aria-hidden="true" focusable="false">${ICONS[name] || ''}</svg>`;
  }

  function brandMark(size = 32) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="12" fill="none" style="stroke:var(--surface-3)" stroke-width="5"></circle>
      <path d="M16 4a12 12 0 1 0 12 12" fill="none" style="stroke:var(--accent)" stroke-width="5" stroke-linecap="round"></path>
    </svg>`;
  }

  function faceDefs() {
    return `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>
      ${[1, 2, 3, 4, 5].map((i) => `<radialGradient id="fg${i}" cx="36%" cy="28%" r="80%"><stop offset="0" style="stop-color:var(--f${i}-hi)"/><stop offset="1" style="stop-color:var(--f${i})"/></radialGradient>`).join('')}
    </defs></svg>`;
  }

  function moodFace(level) {
    const shine = `<ellipse cx="25" cy="${level <= 2 ? 18 : 17}" rx="9" ry="4.5" style="fill:var(--face-shine)"/>`;
    const eyes = (y) => `<g style="fill:var(--face-ink)"><circle cx="24.5" cy="${y}" r="3"/><circle cx="39.5" cy="${y}" r="3"/></g>`;
    const st = 'fill:none;stroke:var(--face-ink)';
    if (level === 1) return `<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M32 7c13 0 23 9.5 23 23.5C55 46 45 57 32 57S9 46 9 30.5C9 16.5 19 7 32 7z" fill="url(#fg1)"/>${shine}${eyes(32)}<path d="M23.5 45.5c5-5 12-5 17 0" style="${st}" stroke-width="3" stroke-linecap="round"/></svg>`;
    if (level === 2) return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect x="8" y="8" width="48" height="48" rx="20" transform="rotate(10 32 32)" fill="url(#fg2)"/>${shine}${eyes(31)}<path d="M24.5 43.5c4.5-3 10.5-3 15 0" style="${st}" stroke-width="3" stroke-linecap="round"/></svg>`;
    if (level === 3) return `<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="25" fill="url(#fg3)"/>${shine}${eyes(30)}<path d="M25 42h14" style="${st}" stroke-width="3" stroke-linecap="round"/></svg>`;
    if (level === 4) return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect x="7" y="7" width="50" height="50" rx="22" transform="rotate(-8 32 32)" fill="url(#fg4)"/>${shine}${eyes(29)}<path d="M24 39.5c4.5 4.5 11.5 4.5 16 0" style="${st}" stroke-width="3" stroke-linecap="round"/></svg>`;
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect x="7" y="7" width="50" height="50" rx="17" fill="url(#fg5)"/>${shine}${eyes(28)}<path d="M22 37.5c5 7.5 15 7.5 20 0z" style="fill:var(--face-ink);stroke:var(--face-ink)" stroke-width="2.5" stroke-linejoin="round"/></svg>`;
  }

  function tabBar(activeTab) {
    const tabs = [
      { id: 'home', label: 'الرئيسية', ico: 'home' },
      { id: 'day', label: 'اليوم', ico: 'sun' },
      { id: 'progress', label: 'التقدّم', ico: 'chart' },
      { id: 'sessions', label: 'الجلسات', ico: 'wind' },
    ];
    return `
      <div class="y-edge" aria-hidden="true"></div>
      <div class="y-tabs">
        <nav class="tabbar glass" aria-label="التنقل الرئيسي">
          ${tabs.map((t) => `
            <a class="tab" href="#${t.id}" ${t.id === activeTab ? 'aria-current="page"' : ''}>
              ${t.id === activeTab ? '<span class="tab-pill" aria-hidden="true"></span>' : ''}
              <span class="tab-in">${icon(t.ico)}<span>${t.label}</span></span>
            </a>`).join('')}
        </nav>
        <button type="button" class="roundbtn glass" aria-label="إضافة سريعة">
          ${icon('plus', 'l')}
        </button>
      </div>`;
  }

  function applyQueryParams() {
    const q = new URLSearchParams(location.search);
    const theme = q.get('theme') || 'dark';
    const glass = q.get('glass') || 'glass';
    const state = q.get('state') || '1';
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.classList.toggle('solid-glass', glass === 'solid');
    document.documentElement.setAttribute('data-state', state);
    return { theme, glass, state };
  }

  function bindHostSync(onStateChange) {
    const init = applyQueryParams();
    window.addEventListener('message', (ev) => {
      const msg = ev.data || {};
      if (msg.type === 'yawmi-ctrl') {
        if (msg.theme) document.documentElement.setAttribute('data-theme', msg.theme);
        if (msg.glass) document.documentElement.classList.toggle('solid-glass', msg.glass === 'solid');
        if (msg.state && onStateChange) {
          document.documentElement.setAttribute('data-state', String(msg.state));
          onStateChange(String(msg.state));
        }
      }
    });
    return init;
  }

  window.YAWMI_UI = { icon, brandMark, faceDefs, moodFace, tabBar, applyQueryParams, bindHostSync };
})();
