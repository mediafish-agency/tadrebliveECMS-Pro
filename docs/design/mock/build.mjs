#!/usr/bin/env node
// Keeps the M1.1 mocks self-contained while their shared parts live once:
//   <style id="signal-pro">…</style>      ← signal-pro.css
//   <style id="mock-screens">…</style>    ← mock-screens.css
//   <!--@icons-->…<!--/@icons-->          ← the Lucide-style icon sprite (stroke icons, ISC licence)
//   <!--@mark-->…<!--/@mark-->            ← the app mark (brand/mark.svg polygon)
//   <!--@qr-->, <!--@barcode-->           ← decorative QR / Code 128-like patterns (symbols in the sprite; they encode nothing)
//   <style id="brand-assets"> + <!--@tadreb-->  ← apps/web/public/brand/tadreb-live.png once, as a CSS data URI
// Usage: node docs/design/mock/build.mjs   (idempotent; run after editing a .css file or a marker)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pages = ['home.html', 'pricing.html', 'home-en.html'];
const read = (p) => readFileSync(join(here, p), 'utf8');

const css = { 'signal-pro': read('signal-pro.css'), 'mock-screens': read('mock-screens.css') };

/** Lucide paths (https://lucide.dev, ISC) drawn with the `.i` class: stroke = currentColor, 1.75 width. */
const ICONS = {
  check: '<path d="M20 6 9 17l-5-5"/>',
  'circle-check': '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  'circle-x': '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/>',
  'clipboard-pen': '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M10.4 12.6a2 2 0 0 1 3 3L8 21l-4 1 1-4Z"/><path d="M16 4h2a2 2 0 0 1 2 2v5.5M4 13.5V6a2 2 0 0 1 2-2h2"/>',
  'circle-dashed': '<path d="M10.1 2.18a9.93 9.93 0 0 1 3.8 0M17.6 3.71a9.95 9.95 0 0 1 2.69 2.7M21.82 10.1a9.93 9.93 0 0 1 0 3.8M20.29 17.6a9.95 9.95 0 0 1-2.7 2.69M13.9 21.82a9.94 9.94 0 0 1-3.8 0M6.4 20.29a9.95 9.95 0 0 1-2.69-2.7M2.18 13.9a9.93 9.93 0 0 1 0-3.8M3.71 6.4a9.95 9.95 0 0 1 2.7-2.69"/>',
  'scan-line': '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 12h10"/>',
  'scan-face': '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01"/>',
  'receipt-text': '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M14 8H8M16 12H8M13 16H8"/>',
  banknote: '<rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
  'graduation-cap': '<path d="M21.42 10.92a1 1 0 0 0-.02-1.84l-8.57-3.9a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.83l8.57 3.91a2 2 0 0 0 1.66 0z"/><path d="M22 10v6M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  'message-circle': '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  'shield-check': '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  'file-spreadsheet': '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4M8 13h2M14 13h2M8 17h2M14 17h2"/>',
  monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8M12 17v4"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  'layout-dashboard': '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
  'clipboard-check': '<rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/>',
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  printer: '<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6"/><rect x="6" y="14" width="12" height="8" rx="1"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  'credit-card': '<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M2 10h20"/>',
  store: '<path d="M15 21v-5a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5"/><path d="M17.77 10.88a2.8 2.8 0 0 1-3.7-.37 2.8 2.8 0 0 1-4.14 0 2.8 2.8 0 0 1-3.7.37 2.8 2.8 0 0 1-.59-4.14l3.08-3.48A2 2 0 0 1 10.2 2.5h3.6a2 2 0 0 1 1.48.76l3.08 3.48a2.8 2.8 0 0 1-.59 4.14"/><path d="M5 10.95V19a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8.05"/>',
  wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  smartphone: '<rect width="14" height="20" x="5" y="2" rx="2"/><path d="M12 18h.01"/>',
  delete: '<path d="M10 5a2 2 0 0 0-1.34.52l-6.33 5.74a1 1 0 0 0 0 1.48l6.33 5.74A2 2 0 0 0 10 19h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2z"/><path d="m12 9 6 6M18 9l-6 6"/>',
  'book-open': '<path d="M12 7v14M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
  'id-card': '<path d="M16 10h2M16 14h2"/><path d="M6.17 15a3 3 0 0 1 5.66 0"/><circle cx="9" cy="11" r="2"/><rect x="2" y="5" width="20" height="14" rx="2"/>',
  'undo-2': '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11"/>',
  'user-plus': '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/>',
  'user-search': '<circle cx="10" cy="7" r="4"/><path d="M10.3 15H7a4 4 0 0 0-4 4v2"/><circle cx="17" cy="17" r="3"/><path d="m21 21-1.9-1.9"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5M12 3v12"/>',
  languages: '<path d="m5 8 6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6"/>',
  'circle-user': '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="10" r="3"/><path d="M7 20.66V19a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v1.66"/>',
  maximize: '<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>',
  'log-out': '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  'book-user': '<path d="M15 13a3 3 0 1 0-6 0"/><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/><circle cx="12" cy="8" r="2"/>',
  sparkles: '<path d="M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.14-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0L14.06 8.5A2 2 0 0 0 15.5 9.94l6.14 1.58a.5.5 0 0 1 0 .96L15.5 14.06a2 2 0 0 0-1.44 1.44l-1.58 6.14a.5.5 0 0 1-.96 0z"/>',
};


const mark =
  '<svg class="brand-mark" viewBox="-18 -24 559 559" aria-hidden="true" focusable="false"><polygon points="78,4 445,212 445,298 78,507 78,418 352,253 78,89" fill="#DC0022"/></svg>';

/** Deterministic PRNG, so the decorative patterns never change between builds. */
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function qr() {
  const n = 25, r = rng(20261008), cells = [];
  const finder = (x, y) => {
    for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) {
      const edge = i === 0 || i === 6 || j === 0 || j === 6, core = i >= 2 && i <= 4 && j >= 2 && j <= 4;
      if (edge || core) cells.push([x + i, y + j]);
    }
  };
  finder(0, 0); finder(n - 7, 0); finder(0, n - 7);
  const inFinder = (x, y) => (x < 8 && y < 8) || (x > n - 9 && y < 8) || (x < 8 && y > n - 9);
  for (let x = 0; x < n; x++) for (let y = 0; y < n; y++) {
    if (inFinder(x, y)) continue;
    if (x === 6 || y === 6) { if ((x + y) % 2 === 0) cells.push([x, y]); continue; }
    if (r() < 0.47) cells.push([x, y]);
  }
  const d = cells.map(([x, y]) => `M${x} ${y}h1v1h-1z`).join('');
  return `<symbol id="qr" viewBox="-1 -1 ${n + 2} ${n + 2}"><rect x="-1" y="-1" width="${n + 2}" height="${n + 2}" fill="#fff"/><path d="${d}" fill="#111" shape-rendering="crispEdges"/></symbol>`;
}

function barcode() {
  const r = rng(85654), bars = [];
  let x = 0;
  while (x < 116) {
    const w = 1 + Math.floor(r() * 3), gap = 1 + Math.floor(r() * 3);
    bars.push(`M${x} 0h${w}v30h-${w}z`);
    x += w + gap;
  }
  return `<symbol id="bc" viewBox="0 0 ${x} 30" preserveAspectRatio="none"><path d="${bars.join('')}" fill="#111" shape-rendering="crispEdges"/></symbol>`;
}

const sprite =
  '<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>' +
  Object.entries(ICONS).map(([k, v]) => `<symbol id="i-${k}" viewBox="0 0 24 24">${v}</symbol>`).join('') +
  qr() + barcode() + '</defs></svg>';

// the tadreb.live wordmark once per page, as a CSS background (production serves /brand/tadreb-live.png)
const logoPng = readFileSync(join(here, '../../../apps/web/public/brand/tadreb-live.png')).toString('base64');
css['brand-assets'] = `.tl-logo { display: inline-block; flex: none; aspect-ratio: 739 / 138; block-size: 18px; background: url(data:image/png;base64,${logoPng}) center / contain no-repeat; }\n`;

const blocks = {
  icons: sprite,
  mark,
  qr: '<svg class="qr" aria-hidden="true" focusable="false"><use href="#qr"/></svg>',
  barcode: '<svg class="bc" aria-hidden="true" focusable="false" preserveAspectRatio="none"><use href="#bc"/></svg>',
  tadreb: '<span class="tl-logo" role="img" aria-label="tadreb.live"></span>',
};

for (const page of pages) {
  if (!existsSync(join(here, page))) continue;
  let html = read(page);
  for (const [id, body] of Object.entries(css)) {
    html = html.replace(new RegExp(`(<style id="${id}">)[\\s\\S]*?(</style>)`), (_, a, b) => `${a}\n${body}${b}`);
  }
  for (const [id, body] of Object.entries(blocks)) {
    html = html.replace(new RegExp(`<!--@${id}-->[\\s\\S]*?<!--/@${id}-->`, 'g'), () => `<!--@${id}-->${body}<!--/@${id}-->`);
  }
  writeFileSync(join(here, page), html);
  console.log(`built ${page} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
}
