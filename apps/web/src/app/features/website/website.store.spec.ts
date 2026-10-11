import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it, vi } from 'vitest';
import { Injector, runInInjectionContext } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Subject } from 'rxjs';
import { API, CMS_IF_MATCH_HEADER, DEFAULT_CENTER_SITE_SETTINGS, type CenterSiteSettingsDto } from '@ecms/shared';
import { WebsiteApi } from './website-api';
import { WebsiteStore, contrastIssuesOf } from './website.store';

const SETTINGS = { ...DEFAULT_CENTER_SITE_SETTINGS, draftRev: 4, updatedAt: '2026-10-11T08:00:00Z' } as CenterSiteSettingsDto;
const STATUS = { enabled: false, published: false, siteVersion: null, publishedAt: null, dataRefreshedAt: null, payloadBytes: null, url: 'https://x', media: { usedBytes: 0, maxBytes: 1, usedCount: 0, maxCount: 1 } };

/** The store over a hand-answered HttpClient: every call waits for `answer(i)` / `fail(i)`. */
function harness() {
  const calls: { method: string; url: string; body?: unknown; headers?: HttpHeaders; res: Subject<unknown> }[] = [];
  const req = (method: string, withBody: boolean) => vi.fn((url: string, a?: unknown, b?: { headers?: HttpHeaders }) => {
    const res = new Subject<unknown>();
    const opts = (withBody ? b : a) as { headers?: HttpHeaders } | undefined;
    calls.push({ method, url, body: withBody ? a : undefined, headers: opts?.headers, res });
    return res;
  });
  const http = { get: req('GET', false), post: req('POST', true), put: req('PUT', true), delete: req('DELETE', false), patch: req('PATCH', true) };
  const injector = Injector.create({ providers: [{ provide: HttpClient, useValue: http }, WebsiteApi, WebsiteStore] });
  const store = runInInjectionContext(injector, () => injector.get(WebsiteStore));
  const answer = (i: number, body: unknown) => { calls[i]!.res.next(body); calls[i]!.res.complete(); };
  const fail = (i: number, status: number, code?: string, details?: unknown) =>
    calls[i]!.res.error({ status, error: code ? { statusCode: status, code, message: { ar: code, en: code }, ...(details !== undefined ? { details } : {}) } : null });
  const flush = () => new Promise((r) => setTimeout(r, 0));
  return { store, calls, answer, fail, flush };
}

async function loaded() {
  const h = harness();
  const p = h.store.reload();
  h.answer(0, STATUS);
  h.answer(1, SETTINGS);
  h.answer(2, []);
  await p;
  return h;
}

describe('WebsiteStore', () => {
  it('loads the status, the settings and the pages (single flight)', async () => {
    const h = harness();
    const a = h.store.reload();
    const b = h.store.reload();
    expect(h.calls.map((c) => `${c.method} ${c.url}`)).toEqual([`GET ${API.website.status}`, `GET ${API.website.settings}`, `GET ${API.website.pages}`]);
    expect(h.store.load()).toBe('loading');
    h.answer(0, STATUS);
    h.answer(1, SETTINGS);
    h.answer(2, []);
    await Promise.all([a, b]);
    expect(h.store.load()).toBe('ready');
    expect(h.store.empty()).toBe(true);
    expect(h.store.englishOn()).toBe(false);
  });

  it('a server without the website API (501) is told apart from a failure', async () => {
    const h = harness();
    const p = h.store.reload();
    h.fail(0, 501, 'not_implemented');
    await p;
    expect(h.store.unavailable()).toBe(true);
    expect(h.store.load()).toBe('failed');
  });

  it('a settings save sends only the changed keys with If-Match on the revision shown, and takes the answer', async () => {
    const h = await loaded();
    const p = h.store.saveSettings({ showFees: true });
    const put = h.calls[3]!;
    expect(`${put.method} ${put.url}`).toBe(`PUT ${API.website.settings}`);
    expect(put.body).toEqual({ showFees: true });
    expect(put.headers?.get(CMS_IF_MATCH_HEADER)).toBe('"4"');
    expect(h.store.saving()).toBe(true);
    h.answer(3, { ...SETTINGS, showFees: true, draftRev: 5 });
    expect(await p).toMatchObject({ ok: true });
    expect(h.store.settings()?.draftRev).toBe(5);
    expect(h.store.saving()).toBe(false);
  });

  it('409: someone saved in between — stale until «إعادة التحميل»; no further save is sent meanwhile', async () => {
    const h = await loaded();
    const p = h.store.saveSettings({ showSeats: false });
    h.fail(3, 409, 'cms_stale_draft');
    expect(await p).toEqual({ ok: false, reason: 'stale' });
    expect(h.store.stale()).toBe(true);
    expect(await h.store.saveSettings({ showSeats: false })).toEqual({ ok: false, reason: 'stale' });
    expect(h.calls).toHaveLength(4);
    const r = h.store.reload();
    h.answer(4, STATUS);
    h.answer(5, { ...SETTINGS, draftRev: 9 });
    h.answer(6, []);
    await r;
    expect(h.store.stale()).toBe(false);
    void h.store.saveSettings({ showSeats: false });
    expect(h.calls[7]!.headers?.get(CMS_IF_MATCH_HEADER)).toBe('"9"');
  });

  it('422 site_theme_contrast: the server\'s issues come back for the theme screen', async () => {
    const h = await loaded();
    const issues = [{ pair: 'primary-surface', ratio: 1.41, min: 3 }];
    const p = h.store.saveSettings({ themeKey: 'academic', tokens: { primary: '#F5D90A', accent: '#B8892D', radius: 's', fontPair: 'rubik' } });
    h.fail(3, 422, 'site_theme_contrast', issues);
    expect(await p).toEqual({ ok: false, reason: 'contrast', issues });
    expect(contrastIssuesOf({ error: { details: { issues } } })).toEqual(issues);
    expect(h.store.settings()?.draftRev).toBe(4);
  });

  it('422 site_canonical_invalid and other failures are told apart', async () => {
    const h = await loaded();
    const a = h.store.saveSettings({ canonicalDomain: 'other.com' });
    h.fail(3, 422, 'site_canonical_invalid');
    expect(await a).toEqual({ ok: false, reason: 'canonical' });
    const b = h.store.saveSettings({ poweredBy: false });
    h.fail(4, 500);
    expect(await b).toMatchObject({ ok: false, reason: 'error' });
  });

  it('«نشر الموقع» and «التراجع عن آخر نشر»: POST publish (rollback: {rollback: true}), then the status again', async () => {
    const h = await loaded();
    const p = h.store.publishSite(true);
    expect(h.calls[3]).toMatchObject({ method: 'POST', url: API.website.publish, body: { rollback: true } });
    h.answer(3, { versionNo: 0, publishedAt: 'x', siteVersion: 3, payloadBytes: 1 });
    await h.flush();
    expect(h.calls.slice(4).map((c) => c.url)).toEqual([API.website.status, API.website.pages]);
    h.answer(4, { ...STATUS, published: true, availability: { available: false, reason: 'locked' } });
    h.answer(5, []);
    await p;
    expect(h.store.unavailableReason()).toBe('locked');
    void h.store.publishSite();
    expect(h.calls[6]).toMatchObject({ body: {} });
  });
});
