/**
 * Reading what the page printed: the text of a QR image (jsQR, injected from node_modules) and, when zbar is installed,
 * of a 1D barcode (`zbarimg` on the image drawn large). Used by receipt.spec.ts (the receipt's QR) and cards.spec.ts
 * (the student card's QR and Code 128 barcode).
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';

const JSQR = createRequire(import.meta.url).resolve('jsqr/dist/jsQR.js');

/** The text of the QR <img> at `img`: drawn on a white 480 px canvas without smoothing, read with jsQR (null: none). */
export async function decodeQr(page: Page, img: Locator): Promise<string | null> {
  // evaluated through the DevTools protocol, not as a <script> tag: the production CSP behind the front door (no
  // inline script) applies to the page, never to the test's own evaluation (Phase 7: the console's host runs it there)
  if (!(await page.evaluate(() => typeof (window as unknown as { jsQR?: unknown }).jsQR === 'function'))) {
    await page.evaluate(`(function () { ${readFileSync(JSQR, 'utf8')}\n}).call(window)`);
  }
  return img.evaluate(async (el: HTMLImageElement) => {
    await el.decode();
    const size = 480;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const g = canvas.getContext('2d')!;
    g.imageSmoothingEnabled = false;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, size, size);
    g.drawImage(el, 0, 0, size, size);
    const { data } = g.getImageData(0, 0, size, size);
    const jsQR = (window as unknown as { jsQR: (d: Uint8ClampedArray, w: number, h: number) => { data: string } | null }).jsQR;
    return jsQR(data, size, size)?.data ?? null;
  });
}

/** zbar's command-line reader, when installed (e.g. `apt install zbar-tools`). */
export function hasZbar(): boolean {
  try {
    execFileSync('zbarimg', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * The text of a barcode <img> at `img`, read by zbarimg (null: unreadable). The image is drawn 1600 px wide on a white
 * canvas in the page (an SVG barcode stays sharp at any size; a screenshot at 96 dpi gives a scanner under 2 px per
 * module), saved as PNG. `type` is zbar's symbology name, e.g. 'CODE-128'.
 */
export async function decodeBarcode(img: Locator, type = 'CODE-128'): Promise<string | null> {
  const dataUrl = await img.evaluate(async (el: HTMLImageElement) => {
    await el.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 240;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(el, 0, 20, canvas.width, 200);
    return canvas.toDataURL('image/png');
  });
  const dir = mkdtempSync(join(tmpdir(), 'ecms-barcode-'));
  try {
    const file = join(dir, 'code.png');
    writeFileSync(file, Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64'));
    const out = execFileSync('zbarimg', ['-q', file], { encoding: 'utf8' }).trim();
    const line = out.split('\n').find((l) => l.startsWith(`${type}:`));
    return line ? line.slice(type.length + 1) : null;
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
