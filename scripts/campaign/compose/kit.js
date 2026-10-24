/*
 * The compositions' runtime (scripts/campaign/render.ts drives it): device frames around the real pictures, the
 * camera (a centre and a zoom over the source picture), the static layouts, the video stage with its scenes and
 * burnt-in captions, and the checks the renderer reads back (on-image text share, overflow, safe zones, the font).
 *
 *   KIT.renderStatic(spec) → builds the picture;   KIT.check(spec) → { textRatio, problems }
 *   KIT.setupVideo(spec)   → builds the stage;     KIT.seek(t)     → shows instant t (s), resolves once painted-ready
 *
 * Phase 11: the tour (scripts/campaign/tour.ts, compose/tour.html) uses the same stage with `format.stage: 'tour'`
 * (1920 × 1080: the screen on one side, the chapter's number, title and captions on the reading side), `spec.chapter`
 * (the persistent header), `spec.fadeIn` (the first scene fades in from the page too) and `spec.fadeOut` (every layer
 * fades out to the page over the chapter's last seconds), so the chapters join without a cut.
 */
(() => {
  'use strict';
  const CHEV = 'polygon(0 0, 100% 41.4%, 100% 58.4%, 0 100%, 0 82.3%, 74.7% 49.5%, 0 16.9%)';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, k) => a + (b - a) * k;
  const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
  const easeOut = (k) => 1 - Math.pow(1 - k, 3);
  const h = (tag, cls, parent, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    if (parent) parent.appendChild(el);
    return el;
  };
  const px = (v) => `${Math.round(v * 100) / 100}px`;

  const state = { dir: 'rtl', W: 0, H: 0, canvas: null, lang: 'ar' };

  /* ------------------------------------------------------------------ geometry in the reading direction */
  /** Place a box given its start-edge offset (right in Arabic, left in English). */
  function place(el, x, y, w, hgt) {
    if (w == null) {
      // a box of its own width: anchor its start edge
      el.style[state.dir === 'rtl' ? 'right' : 'left'] = px(x);
    } else {
      el.style.left = px(state.dir === 'rtl' ? state.W - x - w : x);
    }
    el.style.top = px(y);
    if (w != null) el.style.width = px(w);
    if (hgt != null) el.style.height = px(hgt);
  }

  /** Place a stage box: physical (`phys`, left-based: the 9:16 safe zone is not symmetric) or start-relative. */
  function placeBox(el, box, w, hgt) {
    if (box.phys) {
      el.style.left = px(box.x);
      el.style.top = px(box.y);
      el.style.width = px(w != null ? w : box.w);
      el.style.height = px(hgt != null ? hgt : box.h);
    } else place(el, box.x, box.y, w != null ? w : box.w, hgt != null ? hgt : box.h);
  }

  /* ------------------------------------------------------------------ pictures */
  function srcOf(pic, lang, frame) {
    const en = lang === 'en' ? pic.en || {} : {};
    const src = en.src || pic.src;
    if (src.startsWith('clip:')) return `/clips/${src.slice(5)}/${String((frame || 0) + 1).padStart(5, '0')}.jpg`;
    return `/shots/${lang}-${pic.view}/${src}.png`;
  }

  /** The picture's camera / ring / cut in the language shown: English mirrors the Arabic numbers unless given. */
  function geo(pic, lang, sw, cam, ring) {
    const en = lang === 'en' ? pic.en || {} : null;
    const mirror = (r) => (r ? { ...r, x: sw - r.x - r.w } : r);
    const mcam = (c) => (c ? { ...c, cx: sw - c.cx } : c);
    if (!en) return { cam, ring, cut: pic.cut };
    return { cam: en.cam || mcam(cam), ring: en.ring || mirror(ring), cut: en.cut || mirror(pic.cut) };
  }

  async function loadImg(img, url) {
    if (img.dataset.url === url) return;
    img.dataset.url = url;
    img.src = url;
    try { await img.decode(); } catch { /* a missing frame keeps the previous picture */ }
  }

  /**
   * A device around a picture. `width` is the device's outer width; `aspect` the browser screen's width ÷ height
   * (phones and paper follow their picture). Returns { el, height, screen, setCam(cam), ring }.
   */
  function device(kind, opts) {
    const { width, aspect, srcW, srcH, cut } = opts;
    const el = h('div', `dev dev-${kind}`);
    let screenW, screenH, height;
    let screen;
    if (kind === 'browser') {
      const bar = clamp(Math.round(width * 0.05), 26, 46);
      const b = h('div', 'bar', el);
      b.style.height = px(bar);
      h('i', '', b); h('i', '', b); h('i', '', b);
      const url = h('span', 'url', b, 'alnour.ecms.tadreb.live');
      url.style.fontSize = px(clamp(bar * 0.36, 10, 16));
      h('i', '', b).style.visibility = 'hidden';
      screenW = width;
      screenH = Math.round(width / aspect);
      screen = h('div', 'screen', el);
      screen.style.width = px(screenW);
      screen.style.height = px(screenH);
      height = bar + screenH;
    } else if (kind === 'phone') {
      const bezel = Math.round(width * 0.034);
      screenW = width - 2 * bezel;
      screenH = Math.round(screenW * (srcH / srcW));
      height = screenH + 2 * bezel;
      screen = h('div', 'screen', el);
      screen.style.left = px(bezel);
      screen.style.top = px(bezel);
      screen.style.width = px(screenW);
      screen.style.height = px(screenH);
      const island = h('div', 'island', el);
      island.style.width = px(screenW * 0.27);
      island.style.height = px(screenW * 0.075);
      island.style.top = px(bezel + screenW * 0.03);
    } else {
      const c = cut || { x: 0, y: 0, w: srcW, h: srcH };
      screenW = width;
      screenH = Math.round(width * (c.h / c.w));
      height = screenH;
      screen = h('div', 'screen', el);
      screen.style.width = px(screenW);
      screen.style.height = px(screenH);
      screen = h('div', 'clipbox', screen);
    }
    el.style.width = px(width);
    el.style.height = px(height);
    const img = h('img', 'pic', screen);
    img.alt = '';
    // masks: parts of the picture hidden under its own flat background (the kiosk's real-time clock)
    const masks = (opts.masks || []).map((m) => {
      const el = h('div', '', screen);
      Object.assign(el.style, { position: 'absolute', background: m.color });
      return { el, r: m };
    });
    const ring = h('div', 'ring', screen);
    const dev = { el, height, width, screen, img, ringEl: ring, screenW, screenH, srcW, srcH };
    /** Show the source rect the camera frames (cut: the picture's own cut-out); ring in source px. */
    dev.setCam = (cam, ringRect) => {
      let x0, y0, cw, ch;
      if (kind === 'paper') {
        const c = cut || { x: 0, y: 0, w: srcW, h: srcH };
        x0 = c.x; y0 = c.y; cw = c.w; ch = c.h;
      } else {
        const B = { x: 0, y: 0, w: srcW, h: srcH };
        const z = cam ? cam.z : 1;
        cw = srcW / z;
        ch = cw * (screenH / screenW);
        if (ch > B.h) { ch = B.h; cw = ch * (screenW / screenH); }
        if (cw > B.w) { cw = B.w; ch = cw * (screenH / screenW); }
        const cx = cam ? cam.cx : B.x + B.w / 2;
        const cy = cam ? cam.cy : B.y + B.h / 2;
        x0 = clamp(cx - cw / 2, B.x, B.x + B.w - cw);
        y0 = clamp(cy - ch / 2, B.y, B.y + B.h - ch);
      }
      const s = screenW / cw;
      img.style.width = px(srcW * s);
      img.style.height = px(srcH * s);
      img.style.left = px(-x0 * s);
      img.style.top = px(-y0 * s);
      for (const m of masks) {
        m.el.style.left = px((m.r.x - x0) * s);
        m.el.style.top = px((m.r.y - y0) * s);
        m.el.style.width = px(m.r.w * s);
        m.el.style.height = px(m.r.h * s);
      }
      if (ringRect) {
        const pad = 10;
        ring.style.left = px((ringRect.x - x0) * s - pad);
        ring.style.top = px((ringRect.y - y0) * s - pad);
        ring.style.width = px(ringRect.w * s + 2 * pad);
        ring.style.height = px(ringRect.h * s + 2 * pad);
      }
    };
    return dev;
  }

  async function sizeOf(url) {
    const probe = new Image();
    probe.src = url;
    await probe.decode();
    return { w: probe.naturalWidth, h: probe.naturalHeight };
  }

  /* ------------------------------------------------------------------ the shared pieces */
  function canvas(spec, W, H) {
    document.documentElement.lang = spec.lang;
    state.dir = spec.lang === 'ar' ? 'rtl' : 'ltr';
    state.lang = spec.lang;
    state.W = W;
    state.H = H;
    document.body.innerHTML = '';
    const c = h('div', `canvas ${spec.theme}`, document.body);
    c.dir = state.dir;
    c.style.width = px(W);
    c.style.height = px(H);
    if (spec.zoom && spec.zoom !== 1) c.style.zoom = String(spec.zoom);
    c.style.setProperty('--glow-x', state.dir === 'rtl' ? '88%' : '12%');
    c.style.setProperty('--glow-x2', state.dir === 'rtl' ? '8%' : '92%');
    h('div', 'glow', c);
    state.canvas = c;
    return c;
  }

  function chevron(parent, x, y, size) {
    const ch = h('div', 'chev', parent);
    place(ch, x, y, size * 0.74, size);
    ch.style.clipPath = CHEV;
    return ch;
  }

  function brand(parent, size, withTag) {
    const b = h('div', 'brand', parent);
    b.style.fontSize = px(size);
    h('span', 'mark', b);
    h('span', 'word', b, 'ECMS Pro');
    if (withTag) h('span', 'tag', b, withTag);
    b.dataset.t = '1';
    return b;
  }

  function cta(parent, text, size) {
    const c = h('span', 'cta', parent);
    c.style.fontSize = px(size);
    c.style.padding = `${px(size * 0.62)} ${px(size * 1.05)}`;
    const t = h('span', '', c, text);
    t.dataset.t = '1';
    h('span', 'arrow', c);
    return c;
  }

  /* ------------------------------------------------------------------ statics */
  const LAYOUTS = {
    sq: { pad: 60, brand: 30, brandY: 52, copyY: 118, h1: 60, h1lh: 1.28, benefit: 27, gap: 14, ctaGap: 26, cta: 26, assure: 21, aspect: 1.6, vGap: 40, padB: 46 },
    portrait: { pad: 64, brand: 32, brandY: 58, copyY: 128, h1: 66, h1lh: 1.28, benefit: 29, gap: 16, ctaGap: 30, cta: 28, assure: 23, aspect: 1.45, vGap: 48, padB: 56 },
    // the 9:16 safe zone: 64 px on the left, 140 px on the right (TikTok's buttons) whatever the language
    story: { pad: 64, brand: 36, brandY: 300, copyY: 380, h1: 74, h1lh: 1.28, benefit: 33, gap: 18, ctaGap: 34, cta: 32, assure: 26, aspect: 1.3, vGap: 64, padB: 70, physPad: { left: 64, right: 140 } },
    land: { pad: 48, brand: 24, brandY: 40, copyY: 0, h1: 42, h1lh: 1.3, benefit: 20, gap: 10, ctaGap: 18, cta: 19, assure: 16, aspect: 1.5, copyW: 500, padB: 40 },
  };

  async function renderStatic(spec) {
    const { format, lang, concept, common } = spec;
    const L = LAYOUTS[format.layout];
    const W = format.layout === 'sq' ? 1080 : format.w;
    const H = format.layout === 'sq' ? 1080 : format.h;
    const zoom = format.w / W;
    const c = canvas({ lang, theme: concept.theme, zoom }, W, H);
    const isLand = format.layout === 'land';
    const padStart = L.physPad ? (state.dir === 'rtl' ? L.physPad.right : L.physPad.left) : L.pad;
    const padEnd = L.physPad ? (state.dir === 'rtl' ? L.physPad.left : L.physPad.right) : L.pad;
    // the brand's chevron, large and faint, at the end side behind the pictures
    const chs = isLand ? H * 0.95 : H * 0.62;
    chevron(c, W - chs * 0.74 * 0.82, isLand ? H * 0.03 : H - chs * 1.02, chs);

    // brand and copy
    const b = brand(c, L.brand);
    const copyW = isLand ? L.copyW : W - padStart - padEnd;
    place(b, padStart, L.brandY);
    const copy = h('div', 'copy', c);
    const h1 = h('h1', '', copy, concept.headline[lang]);
    h1.style.fontSize = px(L.h1);
    h1.style.lineHeight = String(lang === 'ar' ? L.h1lh : L.h1lh - 0.12);
    h1.dataset.t = 'h1';
    const ben = h('p', 'benefit', copy, concept.benefit[lang]);
    ben.style.fontSize = px(L.benefit);
    ben.style.lineHeight = lang === 'ar' ? '1.55' : '1.4';
    ben.style.marginTop = px(L.gap);
    ben.dataset.t = '1';
    const row = h('div', 'cta-row', copy);
    row.style.marginTop = px(L.ctaGap);
    cta(row, common.cta[lang], L.cta);
    const as = h('span', 'assure', row, common.assure[lang]);
    as.style.fontSize = px(L.assure);
    as.dataset.t = '1';
    place(copy, padStart, L.copyY, copyW);
    await document.fonts.ready;
    if (isLand) {
      const ch = copy.getBoundingClientRect().height / zoom;
      const top = Math.max(L.brandY + 54, (H - ch) / 2 + 14);
      copy.style.top = px(top);
    }
    const copyBottom = (copy.getBoundingClientRect().bottom - c.getBoundingClientRect().top) / zoom;

    // the visual area
    let area;
    if (isLand) area = { x: padStart + copyW + 36, y: 34, w: W - (padStart + copyW + 36) - 30, h: H - 34 - 30 };
    else area = { x: padStart - 20, y: copyBottom + L.vGap, w: W - (padStart - 20) - Math.max(padEnd - 40, 30), h: H - (copyBottom + L.vGap) - L.padB };
    await visual(c, spec, L, area, format.layout);
  }

  /** The two devices of a concept inside `area` (start-relative), the main one at the end side. */
  async function visual(c, spec, L, area, layout) {
    const { lang, concept } = spec;
    const main = concept.main;
    const second = concept.second;
    const mainUrl = srcOf(main, lang);
    const secUrl = srcOf(second, lang);
    const [ms, ss] = await Promise.all([sizeOf(mainUrl), sizeOf(secUrl)]);
    const mg = geo(main, lang, ms.w, main.cam, main.ring);
    const sg = geo(second, lang, ss.w, second.cam, second.ring);
    const phoneAspect = (s) => s.w / s.h;

    if (main.device === 'phone' && second.device === 'phone') {
      // two phones: the main one in front at the start side, the second behind it toward the end, both inside the area
      let hMain = area.h;
      let wMain = phoneW(hMain, phoneAspect(ms));
      let wSec = phoneW(hMain * 0.9, phoneAspect(ss));
      const ovl = 0.3;
      let total = wMain + wSec - wMain * ovl;
      if (total > area.w) {
        const k = area.w / total;
        hMain *= k; wMain *= k; wSec *= k; total = area.w;
      }
      const d2 = device('phone', { width: wSec, srcW: ss.w, srcH: ss.h });
      const d1 = device('phone', { width: wMain, srcW: ms.w, srcH: ms.h });
      const x1 = area.x + (area.w - total) / 2;
      const x2 = x1 + wMain - wMain * ovl;
      c.appendChild(d2.el);
      c.appendChild(d1.el);
      place(d2.el, x2, area.y + (area.h - d2.height) / 2 + (layout === 'land' ? 0 : 10), wSec, d2.height);
      place(d1.el, x1, area.y + (area.h - d1.height) / 2, wMain, d1.height);
      await Promise.all([show(d1, mainUrl, mg), show(d2, secUrl, sg)]);
      return;
    }

    // main browser at the end side, the phone / receipt at the start side over its corner (the story: the browser
    // on top across the width, the phone under its start corner)
    const P = { sq: { secH: 0.92, ov: 0.24 }, portrait: { secH: 0.9, ov: 0.24 }, land: { secH: 0.8, ov: 0.2 }, story: { secH: 0.62, ov: 0.3 } }[layout];
    const secIsPaper = second.device === 'paper';
    const secCut = sg.cut;
    const secAspect = secIsPaper ? secCut.w / secCut.h : phoneAspect(ss);
    const widthFor = (hh) => (second.device === 'phone' ? phoneW(hh, secAspect) : hh * secAspect);
    let secH = area.h * P.secH;
    let secW = widthFor(secH);
    let mainW = layout === 'story' ? area.w : area.w - secW * (1 - P.ov);
    const barOf = (w) => clamp(Math.round(w * 0.05), 26, 46);
    let mainH = barOf(mainW) + mainW / L.aspect;
    const maxMainH = area.h * (layout === 'story' ? 0.7 : 0.9);
    if (mainH > maxMainH) {
      mainW = (maxMainH - barOf(mainW)) * L.aspect;
      mainH = barOf(mainW) + mainW / L.aspect;
    }
    if (layout === 'story') {
      secH = Math.min(area.h * P.secH, area.h - mainH * 0.42);
      secW = widthFor(secH);
    }
    const d1 = device('browser', { width: mainW, aspect: L.aspect, srcW: ms.w, srcH: ms.h });
    const d2 = device(second.device, { width: secW, srcW: ss.w, srcH: ss.h, cut: secCut });
    c.appendChild(d1.el);
    c.appendChild(d2.el);
    const mainX = area.x + area.w - mainW;
    const mainY = layout === 'story' ? area.y : area.y + Math.max(0, (area.h - d1.height) * (layout === 'land' ? 0.5 : 0.25));
    place(d1.el, mainX, mainY, mainW, d1.height);
    const secX = area.x + (layout === 'story' ? 24 : 0);
    const secY = area.y + area.h - d2.height;
    place(d2.el, secX, secY, secW, d2.height);
    if (concept.chip) {
      const chip = h('div', 'chip', c);
      chip.style.fontSize = px(L.assure * 1.02);
      chip.style.padding = `${px(L.assure * 0.55)} ${px(L.assure * 0.9)}`;
      h('span', 'dot', chip);
      const t = h('span', '', chip, concept.chip[lang]);
      t.dataset.t = '1';
      await document.fonts.ready;
      const z = Number(state.canvas.style.zoom || 1);
      const r = chip.getBoundingClientRect();
      // at the browser's top end corner, half over its edge
      place(chip, mainX + mainW - r.width / z - 18, mainY - r.height / z / 2);
    }
    await Promise.all([show(d1, mainUrl, mg), show(d2, secUrl, sg)]);
  }

  function phoneW(height, aspect) {
    // outer width of a phone whose outer height is `height`: screen w = W − 2b, screen h = sw / aspect, H = sh + 2b, b = .034W
    return height / ((1 - 0.068) / aspect + 0.068);
  }

  async function show(dev, url, g) {
    await loadImg(dev.img, url);
    dev.setCam(g.cam, g.ring);
    if (g.ring) dev.ringEl.classList.add('on');
  }

  /** The logo assets (Google's business logo 1:1 and 4:1): the lockup on white, nothing else. */
  async function renderLogo(spec) {
    const { w, h: H } = spec.format;
    const c = canvas({ lang: 'en', theme: 'paper' }, w, H);
    c.style.background = '#ffffff';
    c.querySelector('.glow').remove();
    const b = brand(c, spec.format.h * (w === H ? 0.2 : 0.36));
    await document.fonts.ready;
    const r = b.getBoundingClientRect();
    b.style.left = px((w - r.width) / 2);
    b.style.top = px((H - r.height) / 2);
    b.style.right = '';
  }

  /* ------------------------------------------------------------------ checks */
  /**
   * The share of the picture covered by text (the tight boxes of every text line of the overlay copy; the pictures'
   * own interface text is not counted), lines of the headline, and every overlay box inside the canvas and its safe zone.
   */
  function check(spec) {
    const c = state.canvas;
    const cr = c.getBoundingClientRect();
    const zoom = cr.width / state.W;
    const safe = spec.safe || { top: 0, bottom: 0, left: 0, right: 0 };
    const problems = [];
    let area = 0;
    const nodes = c.querySelectorAll('[data-t]');
    for (const el of nodes) {
      if (getComputedStyle(el).visibility === 'hidden' || Number(getComputedStyle(el).opacity) === 0) continue;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const tops = new Set();
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!n.textContent.trim()) continue;
        const r = document.createRange();
        r.selectNodeContents(n);
        for (const rect of r.getClientRects()) {
          area += rect.width * rect.height;
          tops.add(Math.round(rect.top));
          const x0 = (rect.left - cr.left) / zoom, y0 = (rect.top - cr.top) / zoom, x1 = (rect.right - cr.left) / zoom, y1 = (rect.bottom - cr.top) / zoom;
          if (x0 < safe.left - 0.5 || y0 < safe.top - 0.5 || x1 > state.W - safe.right + 0.5 || y1 > state.H - safe.bottom + 0.5) {
            problems.push(`text outside the safe zone: «${n.textContent.trim().slice(0, 40)}» at ${Math.round(x0)},${Math.round(y0)}–${Math.round(x1)},${Math.round(y1)}`);
          }
        }
      }
      if (el.dataset.t === 'h1' && tops.size > (spec.maxLines || 2)) problems.push(`the headline runs on ${tops.size} lines`);
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline') problems.push(`overflow: «${el.textContent.trim().slice(0, 40)}»`);
    }
    for (const d of c.querySelectorAll('.dev')) {
      const r = d.getBoundingClientRect();
      const x0 = (r.left - cr.left) / zoom, y0 = (r.top - cr.top) / zoom, x1 = (r.right - cr.left) / zoom, y1 = (r.bottom - cr.top) / zoom;
      if (spec.devicesInside && (x0 < -0.5 || y0 < -0.5 || x1 > state.W + 0.5 || y1 > state.H + 0.5)) problems.push(`a device runs off the picture: ${Math.round(x0)},${Math.round(y0)}–${Math.round(x1)},${Math.round(y1)}`);
    }
    // text over a device (the copy must not sit on a screenshot)
    const devRects = [...c.querySelectorAll('.dev')].map((d) => d.getBoundingClientRect());
    for (const el of c.querySelectorAll('.copy, .brand')) {
      const r = el.getBoundingClientRect();
      for (const d of devRects) if (r.left < d.right && r.right > d.left && r.top < d.bottom && r.bottom > d.top) problems.push(`«${el.textContent.trim().slice(0, 30)}» overlaps a device`);
    }
    const fontOk = document.fonts.check(`700 40px "Rubik Variable"`, spec.lang === 'ar' ? 'مركز' : 'Center');
    if (!fontOk) problems.push('Rubik is not loaded');
    return { textRatio: area / (cr.width * cr.height), problems };
  }

  function guides(safe) {
    const g = h('div', 'guide', state.canvas);
    g.style.left = px(safe.left);
    g.style.top = px(safe.top);
    g.style.width = px(state.W - safe.left - safe.right);
    g.style.height = px(state.H - safe.top - safe.bottom);
  }

  /* ------------------------------------------------------------------ video */
  const STAGES = {
    tall: { cap: { x: 64, y: 290, w: 876, h: 270, phys: true }, capFont: 56, dev: { x: 30, y: 590, w: 1020, h: 1040, phys: true }, aspect: 1.12, phoneH: 1020, title: 80, sub: 40, brand: 46, endTitle: 66, cta: 40, url: 34, price: 30, safeTitle: { x: 64, y: 290, w: 876, h: 950, phys: true } },
    square: { cap: { x: 60, y: 44, w: 960, h: 176 }, capFont: 46, dev: { x: 50, y: 236, w: 980, h: 810 }, aspect: 1.6, phoneH: 800, title: 70, sub: 34, brand: 40, endTitle: 58, cta: 34, url: 30, price: 26, safeTitle: { x: 60, y: 60, w: 960, h: 960 } },
    wide: { cap: { x: 72, y: 200, w: 620, h: 680 }, capFont: 56, dev: { x: 740, y: 70, w: 1110, h: 940 }, aspect: 1.6, phoneH: 930, title: 84, sub: 40, brand: 48, endTitle: 70, cta: 38, url: 34, price: 30, safeTitle: { x: 120, y: 80, w: 1680, h: 920 } },
    // the tour (16:9): the chapter's header and its captions in a column on the reading side, the screen beside it
    tour: { chapter: { x: 96, y: 210, w: 560, h: 250 }, cap: { x: 96, y: 500, w: 560, h: 380 }, capFont: 44, dev: { x: 720, y: 70, w: 1130, h: 940 }, aspect: 1.6, phoneH: 900, title: 88, sub: 48, brand: 64, endTitle: 80, cta: 44, url: 40, price: 34, safeTitle: { x: 160, y: 120, w: 1600, h: 840 } },
  };

  const V = { scenes: [], spec: null };

  async function setupVideo(spec) {
    const { format, lang } = spec;
    const S = STAGES[format.stage];
    const c = canvas({ lang, theme: spec.theme }, format.w, format.h);
    if (format.stage === 'tour') c.classList.add('tour');
    chevron(c, format.w * 0.55, format.h * 0.08, Math.min(format.w, format.h) * 0.9);
    V.spec = spec;
    V.scenes = [];
    V.chapter = null;
    if (spec.chapter && S.chapter) {
      // the chapter's number and title: one element over every scene of the chapter (no flicker between scenes)
      const ch = h('div', 'chapter', c);
      placeBox(ch, S.chapter);
      const num = h('div', 'num', ch, spec.chapter.num);
      num.dataset.t = '1';
      const t = h('h3', '', ch, spec.chapter.title);
      t.dataset.t = '1';
      V.chapter = ch;
    }
    let t0 = 0;
    for (const sc of spec.scenes) {
      const layer = h('div', 'scene', c);
      Object.assign(layer.style, { position: 'absolute', inset: '0', opacity: '0' });
      const entry = { sc, t0, t1: t0 + sc.dur, layer, parts: {} };
      if (sc.kind === 'hook') buildHook(entry, S, spec);
      else if (sc.kind === 'end') buildEnd(entry, S, spec);
      else await buildPic(entry, S, spec);
      V.scenes.push(entry);
      t0 += sc.dur;
    }
    V.total = t0;
    await document.fonts.ready;
    return { total: t0 };
  }

  function titleBox(layer, S) {
    const box = h('div', 'title', layer);
    placeBox(box, S.safeTitle);
    return box;
  }

  function buildHook(entry, S, spec) {
    const { sc } = entry;
    const lang = spec.lang;
    const box = titleBox(entry.layer, S);
    const b = brand(box, S.brand);
    b.style.position = 'static';
    const t = h('h2', '', box, sc.title[lang]);
    t.style.fontSize = px(S.title);
    t.style.lineHeight = lang === 'ar' ? '1.32' : '1.15';
    t.style.maxWidth = px(S.safeTitle.w);
    t.dataset.t = '1';
    if (sc.sub && sc.sub[lang]) {
      const s = h('div', 'sub', box, sc.sub[lang]);
      s.style.fontSize = px(S.sub);
      s.dataset.t = '1';
    }
    entry.parts = { b, t };
  }

  function buildEnd(entry, S, spec) {
    const { sc } = entry;
    const { lang, common } = spec;
    const box = titleBox(entry.layer, S);
    box.style.gap = px(S.sub * 0.62);
    const b = brand(box, S.brand * 1.25, common.tagline[lang]);
    b.style.position = 'static';
    const t = h('h2', '', box, common.endTitle[lang]);
    t.style.fontSize = px(S.endTitle);
    t.style.lineHeight = lang === 'ar' ? '1.32' : '1.15';
    t.dataset.t = '1';
    const s = h('div', 'sub', box, common.endSub[lang]);
    s.style.fontSize = px(S.sub * 0.9);
    s.dataset.t = '1';
    if (sc.price) {
      // the Basic plan's line (COMMON.price), or the concept's own lines (Phase 10: the Learning plan and its storage pack)
      const lines = (typeof sc.price === 'object' ? sc.price[lang] : common.price[lang]).split('\n');
      for (const line of lines) {
        const p = h('div', 'price', box, line);
        p.style.fontSize = px(S.price);
        p.dataset.t = '1';
      }
    }
    const c = cta(box, common.cta[lang], S.cta);
    c.style.marginTop = px(S.sub * 0.4);
    const u = h('div', 'url', box, common.url);
    u.style.fontSize = px(S.url);
    u.dataset.t = '1';
    entry.parts = { b, t, c };
  }

  async function buildPic(entry, S, spec) {
    const { sc } = entry;
    const lang = spec.lang;
    const pic = sc.pic;
    const isClip = pic.src.startsWith('clip:');
    const first = srcOf(pic, lang, 0);
    const size = await sizeOf(first);
    const frames = isClip ? spec.clipFrames[pic.src.slice(5)] : 1;
    const g0 = geo(pic, lang, size.w, sc.cam ? sc.cam[0] : pic.cam, pic.ring);
    const g1 = geo(pic, lang, size.w, sc.cam ? sc.cam[1] : pic.cam, pic.ring);
    const D = S.dev;
    let dev;
    if (pic.device === 'browser') {
      let w = D.w;
      let hgt = clamp(Math.round(w * 0.05), 26, 46) + w / S.aspect;
      if (hgt > D.h) { w = (D.h - clamp(Math.round(w * 0.05), 26, 46)) * S.aspect; hgt = D.h; }
      dev = device('browser', { width: w, aspect: S.aspect, srcW: size.w, srcH: size.h, masks: pic.masks });
    } else if (pic.device === 'phone') {
      dev = device('phone', { width: phoneW(Math.min(S.phoneH, D.h), size.w / size.h), srcW: size.w, srcH: size.h, masks: pic.masks });
    } else {
      const cut = g0.cut;
      const hgt = Math.min(S.phoneH, D.h);
      dev = device('paper', { width: hgt * (cut.w / cut.h), srcW: size.w, srcH: size.h, cut });
    }
    entry.layer.appendChild(dev.el);
    const dx = D.x + (D.w - dev.width) / 2;
    const dy = D.y + Math.max(0, (D.h - dev.height) * (spec.format.stage === 'tall' ? 0.15 : 0.5));
    placeBox(dev.el, { ...D, x: dx, y: dy }, dev.width, dev.height);
    // captions
    const capEls = sc.caps.map((cp) => {
      const cap = h('div', 'cap', entry.layer);
      placeBox(cap, S.cap);
      const bx = h('div', 'box', cap);
      bx.style.fontSize = px(S.capFont);
      h('span', 'bar', bx);
      const tx = h('span', '', bx, cp.text[lang]);
      tx.dataset.t = '1';
      cap.style.opacity = '0';
      return { cap, cp };
    });
    entry.parts = { dev, g0, g1, frames, isClip, capEls, pic, lang };
    await loadImg(dev.img, first);
    dev.setCam(g0.cam, g0.ring);
  }

  async function seek(t) {
    const pending = [];
    // the tour: the chapter fades out to the page over its last `fadeOut` seconds (and its header with it)
    const out = V.spec.fadeOut ? clamp((V.total - t) / V.spec.fadeOut, 0, 1) : 1;
    if (V.chapter) {
      const kin = easeOut(clamp(t / 0.6, 0, 1));
      V.chapter.style.opacity = String(kin * out);
      V.chapter.style.transform = `translateY(${px((1 - kin) * 14)})`;
    }
    for (let i = 0; i < V.scenes.length; i++) {
      const e = V.scenes[i];
      const visible = t >= e.t0 - 1e-6 && t < e.t1 + 1e-6 && (i === V.scenes.length - 1 || t < e.t1);
      if (!visible) { e.layer.style.opacity = '0'; e.layer.style.visibility = 'hidden'; continue; }
      e.layer.style.visibility = 'visible';
      const st = t - e.t0;
      const fade = i === 0 && !V.spec.fadeIn ? 1 : clamp(st / (V.spec.fadeIn ? 0.45 : 0.3), 0, 1);
      e.layer.style.opacity = String(fade * out);
      if (e.sc.kind === 'pic') pending.push(stepPic(e, st));
      else stepTitle(e, st);
    }
    await Promise.all(pending);
  }

  function stepTitle(e, st) {
    const { b, t, c } = e.parts;
    const k = easeOut(clamp(st / 0.6, 0, 1));
    if (t) { t.style.transform = `translateY(${px((1 - k) * 36)})`; t.style.opacity = String(k); }
    if (b) b.style.opacity = String(clamp(st / 0.35, 0, 1));
    if (c) {
      const kc = easeOut(clamp((st - 0.35) / 0.5, 0, 1));
      c.style.transform = `scale(${0.92 + 0.08 * kc})`;
      c.style.opacity = String(kc);
    }
  }

  async function stepPic(e, st) {
    const { dev, g0, g1, frames, isClip, capEls, pic, lang } = e.parts;
    const sc = e.sc;
    // the device comes in
    const ki = easeOut(clamp(st / 0.55, 0, 1));
    dev.el.style.transform = `translateY(${px((1 - ki) * 46)}) scale(${0.965 + 0.035 * ki})`;
    // the camera
    const mv = ease(clamp((st - 0.3) / Math.max(0.5, sc.dur - 0.8), 0, 1));
    const cam = g0.cam && g1.cam ? { cx: lerp(g0.cam.cx, g1.cam.cx, mv), cy: lerp(g0.cam.cy, g1.cam.cy, mv), z: lerp(g0.cam.z, g1.cam.z, mv) } : g0.cam;
    dev.setCam(cam, g0.ring);
    if (g0.ring) {
      const on = sc.ringAt != null && st >= sc.ringAt;
      dev.ringEl.classList.toggle('on', on);
      if (on) {
        const kr = easeOut(clamp((st - sc.ringAt) / 0.35, 0, 1));
        dev.ringEl.style.transform = `scale(${1.25 - 0.25 * kr})`;
        dev.ringEl.style.opacity = String(kr);
      }
    }
    // captions
    for (let j = 0; j < capEls.length; j++) {
      const { cap, cp } = capEls[j];
      const end = cp.to != null ? cp.to : sc.dur;
      const kin = easeOut(clamp((st - cp.at) / 0.28, 0, 1));
      const kout = cp.to != null ? clamp((end - st) / 0.2, 0, 1) : 1;
      const vis = st >= cp.at && st < end + 1e-6 ? Math.min(kin, kout) : 0;
      cap.style.opacity = String(vis);
      cap.style.transform = `translateY(${px((1 - kin) * 18)})`;
      cap.style.visibility = vis > 0 ? 'visible' : 'hidden';
    }
    // the clip's frame
    if (isClip) {
      const rate = sc.rate || 1;
      const f = clamp(Math.floor(((sc.from || 0) + st * rate) * 30 + 1e-6), 0, frames - 1);
      await loadImg(dev.img, srcOf(pic, lang, f));
    }
  }

  window.KIT = { renderStatic, renderLogo, check, guides, setupVideo, seek, state, V };
})();
