// Loaded as an external file: the production CSP (script-src 'self') blocks inline scripts.
// Icon font gate (styles/_icons.scss): Material Symbols ligature names stay transparent until the icon font has
// loaded, so a slow link shows empty icon slots instead of words (WebKit gives up on font-display:block after 3 s).
// Calling load() here also starts the download before Angular renders the first icon.
(function () {
  var h = document.documentElement, fonts = document.fonts, tries = 0;
  function ready() { h.classList.add('icons-ready'); }
  if (!fonts || !fonts.forEach) return ready();
  (function poll() {
    var face = null;
    fonts.forEach(function (f) { if (f.family.replace(/["']/g, '') === 'Material Symbols Rounded') face = f; });
    if (face) return void face.load().then(ready, function () { /* keep icons hidden rather than show words */ });
    if (++tries < 200) setTimeout(poll, 50); else ready(); // no @font-face at all: never hide icons
  })();
})();
