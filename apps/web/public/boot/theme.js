// Loaded as an external file: the production CSP (script-src 'self') blocks inline scripts.
// Taiga reads the theme from <body tuiTheme>; set it before first paint.
(function () { try {
  var p = JSON.parse(localStorage.getItem('ecms.prefs') || '{}');
  if (p.theme === 'dark' || (p.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)) document.body.setAttribute('tuiTheme', 'dark');
} catch (e) {} })();
