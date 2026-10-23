/**
 * The showcase's lecture videos (docs/SHOWCASE.md «The learning world»): a teacher's board slides of «مركز النور التعليمي»'s
 * physics course, drawn as HTML and rasterized by Chrome, then encoded by ffmpeg into what a phone records — H.264 High
 * 1280 × 720 at 30 fps with a (silent) AAC track — so the protected player shows a real lesson, never a test card. The
 * slides are fictitious teaching material; the fonts are the Noto fonts every Ubuntu desktop has.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

export interface Slide {
  /** the slide's kicker (the course · the lecture) */
  kicker: string;
  title: string;
  /** paragraphs (Arabic) */
  lines?: string[];
  /** a formula shown large, left to right */
  formula?: string;
  /** an SVG drawing (a circuit) */
  svg?: string;
  /** seconds on screen */
  seconds: number;
}

const W = 1280;
const H = 720;

/** A simple circuit: a battery, a resistor R, an ammeter A in series and a voltmeter V across R. */
export const CIRCUIT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="460" height="330" viewBox="0 0 460 330" fill="none" stroke="#F3F1E7" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
  <g transform="translate(0 34)">
    <path d="M60 110 V60 H170 l10 -16 l20 32 l20 -32 l20 32 l20 -32 l10 16 H400 V260 H254 M206 260 H60 V170 M60 110 V128 M60 152 V170"/>
    <path d="M28 128 H92" stroke-width="5"/><path d="M44 152 H76" stroke-width="9"/>
    <path d="M150 60 V0 H206 M254 0 H310 V60" stroke-width="3"/>
    <circle cx="230" cy="0" r="24" fill="#24473F"/><circle cx="230" cy="260" r="24" fill="#24473F"/>
    <g fill="#F3F1E7" stroke="none" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="24" font-weight="700" text-anchor="middle">
      <text x="230" y="9">V</text><text x="230" y="269">A</text><text x="230" y="104">R</text>
      <text x="106" y="134" fill="#F2C14E">+</text><text x="106" y="166" fill="#F2C14E">−</text>
    </g>
  </g>
</svg>`;

function slideHtml(s: Slide, n: number, total: number): string {
  const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>
    html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden}
    body{background:radial-gradient(ellipse at 30% 20%,#2F5A50 0%,#24473F 55%,#1C3A33 100%);font-family:'Noto Sans Arabic','Noto Naskh Arabic','Noto Sans',sans-serif;color:#F3F1E7;position:relative}
    .band{position:absolute;inset:0;border:14px solid #8A5A35;box-shadow:inset 0 0 0 3px #6E4527}
    .kicker{position:absolute;top:48px;right:72px;left:72px;font-size:24px;color:#F2C14E;font-weight:600}
    h1{position:absolute;top:92px;right:72px;left:72px;margin:0;font-size:52px;line-height:1.25;font-weight:700}
    .lines{position:absolute;top:200px;right:72px;left:${s.svg ? 600 : 72}px;font-size:31px;line-height:1.75}
    .lines p{margin:0 0 14px}
    .formula{position:absolute;bottom:${s.svg ? 150 : s.lines?.length ? 96 : 230}px;left:${s.svg ? 600 : 0}px;right:${s.svg ? 72 : 0}px;text-align:center;direction:ltr;
      font-family:'Noto Serif','DejaVu Serif',serif;font-style:italic;font-size:${s.lines?.length ? 64 : 92}px;color:#FFFFFF}
    .formula span{display:inline-block;padding:10px 36px;border:3px solid #F2C14E;border-radius:14px;background:rgba(255,255,255,.06)}
    .svg{position:absolute;top:210px;left:80px}
    .foot{position:absolute;bottom:30px;right:72px;left:72px;display:flex;justify-content:space-between;font-size:20px;color:#B8C9C2}
  </style></head><body><div class="band"></div>
    <div class="kicker">${esc(s.kicker)}</div><h1>${esc(s.title)}</h1>
    ${s.lines?.length ? `<div class="lines">${s.lines.map((l) => `<p>${esc(l)}</p>`).join('')}</div>` : ''}
    ${s.svg ? `<div class="svg">${s.svg}</div>` : ''}
    ${s.formula ? `<div class="formula"><span>${esc(s.formula)}</span></div>` : ''}
    <div class="foot"><span>مركز النور التعليمي · أ. منى عبد الله</span><span dir="ltr">${n} / ${total}</span></div>
  </body></html>`;
}

/**
 * Renders the slides and encodes the lecture (a slow push-in on every slide, so the picture moves like a camera on a
 * board). Answers the MP4's path and its duration.
 */
export async function lectureMp4(slides: Slide[], out: string): Promise<{ file: string; seconds: number }> {
  const dir = `${out}.slides`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    for (const [i, s] of slides.entries()) {
      await page.setContent(slideHtml(s, i + 1, slides.length));
      await page.evaluate(() => document.fonts.ready);
      writeFileSync(join(dir, `s${i}.png`), await page.screenshot({ type: 'png' }));
    }
    await ctx.close();
  } finally {
    await browser.close();
  }
  // each slide: a 0 → 3 % push-in over its seconds (zoompan at 30 fps), then the slides joined, then a silent stereo track
  const inputs: string[] = [];
  const parts: string[] = [];
  slides.forEach((s, i) => {
    const frames = Math.round(s.seconds * 30);
    inputs.push('-loop', '1', '-framerate', '30', '-t', String(s.seconds), '-i', join(dir, `s${i}.png`));
    parts.push(`[${i}:v]scale=${W * 2}:${H * 2},zoompan=z='1+0.03*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${W}x${H}:fps=30,format=yuv420p[v${i}]`);
  });
  const seconds = slides.reduce((a, s) => a + s.seconds, 0);
  const filter = `${parts.join(';')};${slides.map((_, i) => `[v${i}]`).join('')}concat=n=${slides.length}:v=1:a=0[v]`;
  const r = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...inputs,
    '-f', 'lavfi', '-t', String(seconds), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
    '-filter_complex', filter, '-map', '[v]', '-map', `${slides.length}:a`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-profile:v', 'high', '-g', '60', '-c:a', 'aac', '-b:a', '96k',
    '-movflags', '+faststart', '-shortest', out], { encoding: 'utf8', timeout: 600_000 });
  if (r.status !== 0) throw new Error(`ffmpeg (lecture): ${r.stderr}`);
  rmSync(dir, { recursive: true, force: true });
  return { file: out, seconds };
}
