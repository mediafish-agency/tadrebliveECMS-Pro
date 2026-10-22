/**
 * P8-A4 (docs/PHASE8-APPS-PLAN.md §2.6, §0 fact 9): GET /api/public/center-logo carries
 * `Cross-Origin-Resource-Policy: cross-origin` on every answer — 200, 304 and the 404 — so the «ECMS Pro» app's WebView
 * (another origin: capacitor://localhost, https://localhost) can show it in an <img>, which helmet's `same-origin`
 * default blocks. Nothing else of the answer changes (nosniff, the sandbox CSP, the ETag and Cache-Control rules: the
 * receipt HTTP spec pins those). The controller with a stand-in SettingsService and a recording response.
 */
import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { CenterLogoController } from '../../src/modules/settings/center-logo.controller.js';
import type { SettingsService } from '../../src/modules/settings/settings.service.js';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

function recorder() {
  const headers: Record<string, string> = {};
  const res = {
    statusCode: 0,
    body: null as Buffer | null,
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = v;
      return res;
    },
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    type(t: string) {
      headers['content-type'] = t;
      return res;
    },
    end(b?: Buffer) {
      res.body = b ?? null;
      return res;
    },
  };
  return { res, headers };
}

const settings = (logo: { etag: string } | null) => ({
  getLogoMeta: async () => logo,
  getLogo: async () => (logo ? { etag: logo.etag, mime: 'image/png', data: PNG } : null),
}) as unknown as SettingsService;

describe('the center logo: CORP cross-origin (Phase 8)', () => {
  it('200, 304 and 404 all carry it, beside the logo\'s own headers', async () => {
    const c = new CenterLogoController(settings({ etag: 'abc' }));

    const ok = recorder();
    await c.logo(undefined, undefined, ok.res as never);
    expect(ok.res.statusCode).toBe(200);
    expect(ok.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(ok.headers['x-content-type-options']).toBe('nosniff');
    expect(ok.headers['content-security-policy']).toBe("default-src 'none'; sandbox");

    const again = recorder();
    await c.logo('abc', '"abc"', again.res as never);
    expect(again.res.statusCode).toBe(304);
    expect(again.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(again.headers['cache-control']).toBe('public, max-age=31536000, immutable');

    const none = recorder();
    await expect(new CenterLogoController(settings(null)).logo(undefined, undefined, none.res as never)).rejects.toMatchObject({ status: 404 });
    expect(none.headers['cross-origin-resource-policy']).toBe('cross-origin');
  });
});
