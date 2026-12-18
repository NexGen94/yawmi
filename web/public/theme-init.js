// The theme chosen on this device, on <html> before the first paint (no flash of the other scheme).
// A classic script in <head>, from 'self' (the CSP allows no inline script). The same logic lives in
// src/settings/theme.ts; tests/theme.test.tsx runs this file. «system» or nothing saved: no attribute.
// «تقليل الحركة» saved on this device (src/settings/motion.ts): data-motion="reduce" before the first paint.
(function () {
  try {
    if (window.localStorage.getItem('yawmi.motion') === 'reduce') document.documentElement.setAttribute('data-motion', 'reduce');
  } catch (e) {
    /* storage blocked: the device decides */
  }
})();
(function () {
  var theme = null;
  try {
    theme = window.localStorage.getItem('yawmi.theme');
  } catch (e) {
    theme = null;
  }
  if (theme !== 'light' && theme !== 'dark') return;
  document.documentElement.setAttribute('data-theme', theme);
  // The status bar takes the page colour of the chosen scheme: both theme-color metas carry it.
  var metas = document.querySelectorAll('meta[name="theme-color"]');
  var chosen = null;
  for (var i = 0; i < metas.length; i += 1) {
    metas[i].setAttribute('data-content', metas[i].getAttribute('content') || '');
    if ((metas[i].getAttribute('media') || '').indexOf(theme) !== -1) chosen = metas[i];
  }
  if (!chosen) return;
  for (var j = 0; j < metas.length; j += 1) metas[j].setAttribute('content', chosen.getAttribute('data-content') || '');
})();
