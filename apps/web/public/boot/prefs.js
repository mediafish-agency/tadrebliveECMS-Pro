// Loaded as an external file: the production CSP (script-src 'self') blocks inline scripts.
// Apply saved language/density before Angular boots (no flash of wrong direction).
(function () { try {
  var p = JSON.parse(localStorage.getItem('ecms.prefs') || '{}'); var h = document.documentElement;
  if (p.lang === 'en') { h.lang = 'en'; h.dir = 'ltr'; }
  if (p.theme === 'dark' || (p.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)) h.classList.add('dark');
  if (p.density === 'compact') h.classList.add('compact');
} catch (e) {} })();
