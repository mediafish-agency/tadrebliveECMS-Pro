/**
 * Reading what the page printed: the text of a QR image (jsQR, injected from node_modules) and, when zbar is installed,
 * of a 1D barcode (`zbarimg` on a screenshot of the image). Used by receipt.spec.ts (the receipt's QR) and cards.spec.ts
 * (the student card's QR and Code 128 barcode).
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';

const JSQR = createRequire(import.meta.url).resolve('jsqr/dist/jsQR.js');

/** The text of the QR <img> at `img`: drawn on a white 480 px canvas without smoothing, read with jsQR (null: none). */
export async function decodeQr(page: Page, img: Locator): Promise<string | null> {
  await page.addScriptTag({ path: JSQR });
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
 * The text of a barcode <img> at `img`, read by zbarimg from a screenshot of it drawn 4 device pixels per CSS pixel
 * wide (null: unreadable). `type` is zbar's symbology name, e.g. 'CODE-128'.
 */
export async function decodeBarcode(img: Locator, type = 'CODE-128'): Promise<string | null> {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-barcode-'));
  try {
    const file = join(dir, 'code.png');
    writeFileSync(file, await img.screenshot({ scale: 'device' }));
    const out = execFileSync('zbarimg', ['-q', file], { encoding: 'utf8' }).trim();
    const line = out.split('\n').find((l) => l.startsWith(`${type}:`));
    return line ? line.slice(type.length + 1) : null;
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
