/**
 * The showcase's own pictures (the center logo, a guardian's photo of a homework page), drawn as SVG / HTML and
 * rasterized by Chrome, so the screenshots never carry a stock or test image. Text-free where a system font could
 * change the pixels (the logo); the homework page uses the Noto fonts every Ubuntu desktop has.
 */
import { chromium, type Browser } from '@playwright/test';

let browser: Browser | null = null;
async function page(w: number, h: number) {
  browser ??= await chromium.launch({ channel: 'chrome' });
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  return { ctx, page: await ctx.newPage() };
}

export async function closeArt(): Promise<void> {
  await browser?.close();
  browser = null;
}

/** «مركز النور التعليمي»'s emblem: a rising sun over an open book, on deep teal (512 × 512 PNG, transparent corners). */
export async function logoPng(): Promise<Buffer> {
  const rays = Array.from({ length: 9 }, (_, i) => -160 + i * 20)
    .map((a) => `<rect x="-7" y="-150" width="14" height="44" rx="7" fill="#F2B544" transform="translate(256 262) rotate(${a + 90})"/>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#14606F"/><stop offset="1" stop-color="#0B3A47"/></linearGradient></defs>
    <circle cx="256" cy="256" r="244" fill="url(#g)"/>
    <circle cx="256" cy="256" r="226" fill="none" stroke="#F2B544" stroke-width="6" opacity=".55"/>
    ${rays}
    <circle cx="256" cy="262" r="74" fill="#F2B544"/>
    <path d="M256 330 C 214 300 150 296 104 312 L104 400 C 150 386 214 390 256 420 Z" fill="#FFFFFF"/>
    <path d="M256 330 C 298 300 362 296 408 312 L408 400 C 362 386 298 390 256 420 Z" fill="#E8F1F2"/>
    <path d="M256 330 L256 420" stroke="#0B3A47" stroke-width="6" stroke-linecap="round"/>
  </svg>`;
  const { ctx, page: p } = await page(512, 512);
  await p.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
  const buf = await p.locator('svg').screenshot({ omitBackground: true, type: 'png' });
  await ctx.close();
  return buf;
}

/** A guardian's phone photo of a math homework page (1024 × 768 PNG). */
export async function homeworkPng(): Promise<Buffer> {
  const lines = ['واجب الرياضيات — التكامل غير المحدد', '١) ∫ (3x² + 2x) dx = x³ + x² + c', '٢) ∫ cos x dx = sin x + c', '٣) ∫ 4 eˣ dx = 4 eˣ + c',
    '٤) ∫ (1/x) dx = ln|x| + c'];
  const html = `<html><body style="margin:0;background:#3d3a36;display:grid;place-items:center;height:768px">
    <div style="width:860px;height:640px;background:repeating-linear-gradient(#fbfaf5 0 46px,#9fb8d8 46px 48px);transform:rotate(-2.2deg);
      box-shadow:0 18px 40px rgba(0,0,0,.45);padding:40px 60px;box-sizing:border-box;direction:rtl;font:30px/48px 'Noto Naskh Arabic','Noto Sans Arabic',serif;color:#1d3f8f">
      ${lines.map((l, i) => `<div style="${i === 0 ? 'font-weight:700;color:#8d1d2c' : ''}">${l}</div>`).join('')}
      <div style="margin-top:22px;color:#2a6a2a;font-size:26px">✓ تم الحل</div>
    </div></body></html>`;
  const { ctx, page: p } = await page(1024, 768);
  await p.setContent(html);
  const buf = await p.screenshot({ type: 'png' });
  await ctx.close();
  return buf;
}
