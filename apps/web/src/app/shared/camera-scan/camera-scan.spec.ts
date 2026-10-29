/**
 * The camera scanner's entry (camera-scan.ts): the camera is offered only where the browser can be asked for one; a
 * touch-only device is told apart (the focus after a cancel); the scanner, its controller and ZXing stay lazy chunks
 * (no static import reaches them from the entry, and none from the dialog to ZXing).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CAMERA_SCAN_SELECTOR, cameraScanAvailable, cameraScanClosed, coarsePointer } from './camera-scan';

const src = (f: string) => readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8');
/** static `import … from '…'` specifiers (not `import('…')`, not `import type`) */
const staticImports = (code: string) =>
  [...code.matchAll(/^import\s+(?!type\b)[^;]*?from\s+'([^']+)'/gms)].map((m) => m[1]!);

describe('the camera scanner\'s entry', () => {
  it('the camera is offered only with getUserMedia (a secure page in a current browser)', () => {
    expect(cameraScanAvailable({ navigator: { mediaDevices: { getUserMedia: () => undefined } } })).toBe(true);
    // http (no mediaDevices), an old browser, a test runner without a window
    expect(cameraScanAvailable({ navigator: {} })).toBe(false);
    expect(cameraScanAvailable({ navigator: { mediaDevices: {} } })).toBe(false);
    expect(cameraScanAvailable({ navigator: { mediaDevices: { getUserMedia: 'yes' } } })).toBe(false);
    expect(cameraScanAvailable(null)).toBe(false);
    expect(cameraScanAvailable(undefined)).toBe(false);
  });

  it('a touch-only device (a phone, a tablet without a mouse) vs one with a mouse or a trackpad', () => {
    const mm = (coarse: boolean, fine: boolean) => ({
      matchMedia: (q: string) => ({ matches: q === '(pointer: coarse)' ? coarse : q === '(any-pointer: fine)' ? fine : false }),
    });
    expect(coarsePointer(mm(true, false))).toBe(true);
    expect(coarsePointer(mm(true, true))).toBe(false); // an iPad with a trackpad
    expect(coarsePointer(mm(false, true))).toBe(false); // a laptop (a touch screen too)
    expect(coarsePointer({})).toBe(false);
    expect(coarsePointer(null)).toBe(false);
    expect(coarsePointer({ matchMedia: () => { throw new Error('no'); } })).toBe(false);
  });

  it('cameraScanClosed waits until the scanner has left the page (its focus trap gone), at most maxMs', async () => {
    let present = true;
    const asked: string[] = [];
    const doc = { querySelector: (q: string) => (asked.push(q), present ? ({} as Element) : null) };
    let done = false;
    const closed = cameraScanClosed(doc).then(() => (done = true));
    await new Promise((r) => setTimeout(r, 100));
    expect(done).toBe(false);
    present = false;
    await closed;
    expect(asked.every((q) => q === CAMERA_SCAN_SELECTOR)).toBe(true);
    // never waits forever
    const t0 = Date.now();
    await cameraScanClosed({ querySelector: () => ({}) as Element }, 120);
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('lazy: the entry imports neither the dialog nor the controller nor ZXing; the dialog loads ZXing on demand', () => {
    const entry = staticImports(src('./camera-scan.ts'));
    expect(entry.filter((s) => s.startsWith('.') || s.includes('zxing'))).toEqual([]);
    expect(src('./camera-scan.ts')).toContain("import('./camera-scan.dialog')");
    const dialog = staticImports(src('./camera-scan.dialog.ts'));
    expect(dialog.some((s) => s.includes('zxing'))).toBe(false);
    expect(src('./camera-scan.dialog.ts')).toContain("import('./zxing-decoder')");
    // only the deep ESM paths of the readers used (the package index would pull in every format and encoder)
    const zx = staticImports(src('./zxing-decoder.ts')).filter((s) => s.startsWith('@zxing/'));
    expect(zx.length).toBeGreaterThan(0);
    for (const s of zx) expect(s).toMatch(/^@zxing\/library\/esm\/core\//);
  });
});
