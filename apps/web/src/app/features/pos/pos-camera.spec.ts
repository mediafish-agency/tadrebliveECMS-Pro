/**
 * «مسح بالكاميرا» at the reception (pos.page.*, pos-books.ts): the scan bar's icon is a camera button only where the
 * browser has a camera API (else the plain icon stays), the scan box keeps its label (`for`, so the button never becomes
 * the label's control), the «الكتب» tab gets the same button, and a camera read goes through onScan — the path of a USB
 * scanner's read — never straight to the student lookup. The POS imports only the scanner's light entry.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TID } from '@ecms/shared';

const src = (f: string) => readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8');

describe('the reception screen\'s camera button', () => {
  const html = src('./pos.page.html');
  const ts = src('./pos.page.ts');

  it('a camera button where there is a camera API, else the decorative icon', () => {
    expect(TID.pos.camera).toBe('pos-camera');
    const bar = html.slice(html.indexOf('<section class="scanbar"'), html.indexOf('</section>', html.indexOf('<section class="scanbar"')));
    expect(bar).toMatch(/@if \(cameraOk\) \{[\s\S]*?tuiIconButton[\s\S]*?\[attr\.data-testid\]="TID\.pos\.camera"[\s\S]*?\(click\)="scanCamera\(\)"[\s\S]*?\} @else \{\s*<tui-icon icon="@tui\.scan-line" class="scan-ico" aria-hidden="true" \/>/);
    // its name and hint: «مسح بالكاميرا»
    expect(bar).toContain(`[tuiHint]="t('camera.open')"`);
    expect(bar).toContain(`{{ t('camera.open') }}</button>`);
    // the label stays the scan box's
    expect(bar).toMatch(/<label class="scan-field" for="pos-scan-input">/);
    expect(bar).toMatch(/<input #scanBox id="pos-scan-input"/);
    expect(ts).toMatch(/cameraOk = cameraScanAvailable\(this\.doc\.defaultView\)/);
  });

  it('the «الكتب» tab and «بيع سريع» get the same button; its read goes where a scanner\'s would', () => {
    const panels = html.match(/<ecms-pos-books [^>]*\/>/g) ?? [];
    expect(panels).toHaveLength(2);
    for (const p of panels) expect(p).toContain('[camera]="cameraOk" (cameraScan)="scanCamera()"');
    const books = src('./pos-books.ts');
    expect(books).toMatch(/@if \(camera\(\)\) \{[\s\S]*?TID\.pos\.books\.camera[\s\S]*?cameraScan\.emit\(\)/);
    const body = ts.slice(ts.indexOf('protected async scanCamera()'), ts.indexOf('protected submitScan('));
    expect(body).toContain('this.withDialog(() => scanWithCamera(');
    expect(body).toContain('this.onScan(text)');
    expect(body).not.toContain('state.lookup');
  });

  it('the POS imports only the light entry (the dialog, the controller and ZXing are lazy chunks)', () => {
    const imports = [...ts.matchAll(/from '([^']*camera-scan[^']*)'/g)].map((m) => m[1]);
    expect(imports).toEqual(['../../shared/camera-scan/camera-scan']);
  });
});
