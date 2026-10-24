/**
 * The CMS, media and preview endpoints through a real Nest HTTP server (the route-kind and permission guards, the
 * global exception filter, helmet; a test middleware stands in for the tenancy middleware and the JWT guard: it sets
 * the host kind from `x-test-host` and the signed-in admin's permissions from `x-test-perms`):
 *  - every /api/platform/cms/* route is platform-host only (404 elsewhere) and needs its permission (401 / 403);
 *  - If-Match: 428 without, 409 stale, the new revision on success; schema refusals with their codes;
 *  - publish answers 422 with the issues, then 200;
 *  - preview: a token from POST …/preview-token renders the draft at GET /__preview/:token with the sandbox CSP,
 *    SAMEORIGIN framing, noindex, no-store and no Referer; a forged token, a tenant host or a missing page is a 404
 *    page with the same protections; the share link lasts 24 hours;
 *  - media multipart: SVG / unexpected fields 422, over 2 MB 413, a PNG 201, list, delete 204.
 */
import { removeTestFilesDir } from './cms-test-env.js';
import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import {
  API, CMS_PREVIEW_TTL, MEDIA_LIMITS, cmsRevTag, emptyPageDoc, newSection,
  type CmsMediaDto, type CmsPageDto, type CmsPreviewTokenResponse, type CmsPublishResponse, type CmsSaveDraftResponse, type L,
} from '@ecms/shared';
import { PermissionsGuard } from '../../src/auth/guards/permissions.guard.js';
import { RouteKindGuard } from '../../src/auth/guards/route-kind.guard.js';
import { CmsModule } from '../../src/cms/cms.module.js';
import { AllExceptionsFilter } from '../../src/core/http/all-exceptions.filter.js';
import { configureApp } from '../../src/core/http/app-setup.js';
import { MediaModule } from '../../src/core/media/media.module.js';
import { runWithContext, type AuthUser, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { SitePreviewModule } from '../../src/site-preview/site-preview.module.js';
import { cmsPosts } from '../../src/db/platform.schema.js';
import { png } from '../helpers/images.js';
import { mkAdmin, openCmsDb } from './fixtures.js';

const cms = await openCmsDb();
let app: NestExpressApplication | undefined;
let base = '';
let admin: AuthUser;

const need = (t: TestContext) => { if (!app) t.skip(); };
const L = (ar: string, en: string): L => ({ ar, en });
const CONTENT = 'cms:edit,cms:publish,media:manage';

interface Res {
  status: number;
  headers: Headers;
  json: Record<string, unknown> & { code?: string; details?: Record<string, unknown> };
  text: string;
}

async function call(method: string, path: string, o: { perms?: string | null; host?: string; body?: unknown; form?: FormData; headers?: Record<string, string> } = {}): Promise<Res> {
  const headers: Record<string, string> = { 'x-test-host': o.host ?? 'ecms.localhost', ...o.headers };
  if (o.perms !== null) headers['x-test-perms'] = o.perms ?? CONTENT;
  let body: string | FormData | undefined;
  if (o.form) body = o.form;
  else if (o.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(o.body);
  }
  const res = await fetch(base + path, { method, headers, body, redirect: 'manual' });
  const text = await res.text();
  let json = {} as Res['json'];
  if ((res.headers.get('content-type') ?? '').includes('json')) json = JSON.parse(text) as Res['json'];
  return { status: res.status, headers: res.headers, json, text };
}

function richDoc(ar: string, en: string) {
  const s = newSection('rich-text', 'rich01');
  (s.data as { body: L }).body = L(ar, en);
  return { ...emptyPageDoc(), sections: [s] };
}

beforeAll(async () => {
  if (!cms.up) return;
  admin = await mkAdmin(cms.db);
  const moduleRef = await Test.createTestingModule({
    imports: [CmsModule, MediaModule, SitePreviewModule],
    providers: [
      { provide: APP_GUARD, useClass: RouteKindGuard },
      { provide: APP_GUARD, useClass: PermissionsGuard },
      { provide: APP_FILTER, useClass: AllExceptionsFilter },
    ],
  }).compile();
  app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  app.use((req: { headers: Record<string, string | undefined>; ecms?: ReqCtx; ip?: string }, _res: unknown, next: () => void) => {
    const host = req.headers['x-test-host'] ?? 'ecms.localhost';
    const perms = req.headers['x-test-perms'];
    const c: ReqCtx = {
      kind: host === 'ecms.localhost' ? 'platform' : 'tenant', tenant: null, db: null, platformDb: cms.db, lang: 'ar', host, ip: req.ip,
      user: perms === undefined ? undefined : { ...admin, perms: new Set(perms.split(',').filter(Boolean)) },
    };
    req.ecms = c;
    runWithContext(c, next);
  });
  configureApp(app);
  await app.init();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

afterAll(async () => {
  await app?.close().catch(() => undefined);
  await cms.end();
  removeTestFilesDir();
});

describe('CMS API over HTTP', () => {
  it('is platform-host only and checks each route\'s permission', async (t) => {
    need(t);
    expect((await call('GET', API.platform.cms.pages, { host: 'nour-center.ecms.localhost' })).status).toBe(404);
    expect((await call('GET', API.platform.cms.pages, { perms: null })).status).toBe(401);
    expect((await call('GET', API.platform.cms.pages, { perms: 'lead:read,dashboard:read' })).status).toBe(403);
    expect((await call('GET', API.platform.cms.pages, { perms: 'cms:edit' })).status).toBe(200);
    expect((await call('GET', API.platform.cms.media, { perms: 'media:manage' })).status).toBe(403); // browsing is an editor's right
    expect((await call('GET', API.platform.cms.global('nav'), { perms: 'cms:edit' })).json).toMatchObject({ key: 'nav', draftRev: 0 });
    expect((await call('GET', API.platform.cms.global('secrets'))).status).toBe(404);
  });

  it('saves drafts with If-Match and publishes with cms:publish (422 with the issues first)', async (t) => {
    need(t);
    const created = await call('POST', API.platform.cms.pages, { body: { slug: 'about', kind: 'about', title: L('من نحن', 'About us') } });
    expect(created.status).toBe(201);
    const page = created.json as unknown as CmsPageDto;
    const url = API.platform.cms.pageDraft(page.id);
    const noRev = await call('PUT', url, { body: { draft: richDoc('نص', '') } });
    expect(noRev).toMatchObject({ status: 428, json: { code: 'cms_if_match_required' } });
    const ok = await call('PUT', url, { body: { draft: richDoc('نص', '') }, headers: { 'if-match': cmsRevTag(1) } });
    expect(ok.status).toBe(200);
    expect((ok.json as unknown as CmsSaveDraftResponse).draftRev).toBe(2);
    const stale = await call('PUT', url, { body: { draft: richDoc('نص', '') }, headers: { 'if-match': cmsRevTag(1) } });
    expect(stale).toMatchObject({ status: 409, json: { code: 'cms_stale_draft', message: { ar: 'عدّل شخص آخر هذا المحتوى. أعد التحميل.' }, details: { draftRev: 2 } } });
    const unknown = await call('PUT', url, { body: { draft: { sections: [{ id: 'abc123', type: 'iframe', data: {} }] } }, headers: { 'if-match': '"2"' } });
    expect(unknown).toMatchObject({ status: 422, json: { code: 'cms_unknown_block', details: { type: 'iframe' } } });
    const xss = richDoc('x', 'x');
    (xss.sections[0] as unknown as { anchor: string }).anchor = '"><script>alert(1)</script>';
    expect((await call('PUT', url, { body: { draft: xss }, headers: { 'if-match': '"2"' } })).json.code).toBe('cms_invalid_section');

    const publish = API.platform.cms.pagePublish(page.id);
    expect((await call('POST', publish, { perms: 'cms:edit', body: { draftRev: 2 } })).status).toBe(403);
    const invalid = await call('POST', publish, { body: { draftRev: 2 } });
    expect(invalid).toMatchObject({ status: 422, json: { code: 'cms_publish_invalid', details: { issues: [{ sectionId: 'rich01', path: 'body', lang: 'en', code: 'required' }] } } });
    await call('PUT', url, { body: { draft: richDoc('نص', 'Text') }, headers: { 'if-match': '"2"' } });
    const done = await call('POST', publish, { body: { draftRev: 3 } });
    expect(done.status).toBe(200);
    expect(done.json as unknown as CmsPublishResponse).toMatchObject({ versionNo: 1, epoch: expect.any(Number) });
    const versions = await call('GET', API.platform.cms.pageVersions(page.id));
    expect(versions.json).toEqual([expect.objectContaining({ versionNo: 1, publishedByName: admin.name })]);
  });

  it('globals accept {draft} and the value itself', async (t) => {
    need(t);
    const contact = { phones: ['01000000000'], whatsapp: '201000000000', email: 'info@tadreb.live', address: L('القاهرة', 'Cairo'), hours: L('', '') };
    const a = await call('PUT', API.platform.cms.global('contact'), { body: { draft: contact }, headers: { 'if-match': '"0"' } });
    expect(a.json).toMatchObject({ draftRev: 1 });
    const b = await call('PUT', API.platform.cms.global('contact'), { body: { ...contact, email: null }, headers: { 'if-match': '"1"' } });
    expect(b.json).toMatchObject({ draftRev: 2 });
    expect((await call('GET', API.platform.cms.global('contact'))).json).toMatchObject({ draft: { email: null, phones: ['01000000000'] } });
    const pub = await call('POST', API.platform.cms.globalPublish('contact'), { body: { draftRev: 2 } });
    expect(pub.status).toBe(200);
  });
});

describe('draft preview over HTTP', () => {
  it('renders the current draft with the sandboxed, never-cached, never-indexed headers', async (t) => {
    need(t);
    const page = (await call('POST', API.platform.cms.pages, { body: { slug: 'p/preview', kind: 'standard', title: L('معاينة', 'Preview') } })).json as unknown as CmsPageDto;
    await call('PUT', API.platform.cms.pageDraft(page.id), { body: { draft: richDoc('<script>alert(1)</script>', 'English text') }, headers: { 'if-match': '"1"' } });
    expect((await call('POST', API.platform.cms.previewToken(page.id), { perms: 'lead:read' })).status).toBe(403);
    const tok = await call('POST', API.platform.cms.previewToken(page.id));
    expect(tok.status).toBe(200);
    const { token, url, expiresAt } = tok.json as unknown as CmsPreviewTokenResponse;
    expect(url).toBe(`/__preview/${token}`);
    expect(Date.parse(expiresAt) - Date.now()).toBeLessThanOrEqual(CMS_PREVIEW_TTL.editorSec * 1000);

    const r = await call('GET', url, { perms: null });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-security-policy')).toBe("sandbox allow-scripts allow-popups; frame-ancestors 'self'");
    expect(r.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(r.headers.get('x-robots-tag')).toBe('noindex');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('referrer-policy')).toBe('no-referrer');
    expect(r.headers.get('content-type')).toMatch(/^text\/html/);
    expect(r.text).toContain('data-section-id="rich01"');
    expect(r.text).toMatch(/<html lang="ar" dir="rtl"/);
    expect(r.text).not.toContain('<script>alert(1)</script>');
    expect((await call('GET', `${url}?lang=en`, { perms: null })).text).toMatch(/<html lang="en" dir="ltr"/);

    // the share link: 24 hours
    const share = (await call('POST', API.platform.cms.shareLink(page.id))).json as unknown as CmsPreviewTokenResponse;
    expect(Date.parse(share.expiresAt) - Date.now()).toBeGreaterThan((CMS_PREVIEW_TTL.shareSec - 60) * 1000);
    expect((await call('GET', share.url, { perms: null })).status).toBe(200);
  });

  it('answers a bad token, a center host or a missing page with a protected 404 page', async (t) => {
    need(t);
    const page = (await call('POST', API.platform.cms.pages, { body: { slug: 'p/gone', kind: 'standard', title: L('ب', 'b') } })).json as unknown as CmsPageDto;
    const { url, token } = (await call('POST', API.platform.cms.previewToken(page.id))).json as unknown as CmsPreviewTokenResponse;
    const forged = `${token.slice(0, -2)}${token.endsWith('AA') ? 'BB' : 'AA'}`;
    for (const r of [
      await call('GET', `/__preview/${forged}`, { perms: null }),
      await call('GET', '/__preview/not-a-token', { perms: null }),
      await call('GET', url, { perms: null, host: 'nour-center.ecms.localhost' }),
      await call('GET', `/__preview/${(await call('POST', API.platform.cms.previewToken(999_999))).json['token'] ?? 'x'}`, { perms: null }),
    ]) {
      expect(r.status).toBe(404);
      expect(r.headers.get('x-robots-tag')).toBe('noindex');
      expect(r.headers.get('cache-control')).toBe('no-store');
      expect(r.headers.get('content-security-policy')).toContain('sandbox');
      expect(r.text).toContain('رابط المعاينة غير صحيح أو انتهت صلاحيته');
    }
    expect((await call('POST', API.platform.cms.previewToken(999_999))).status).toBe(404);
  });

  it('previews a blog / help post\'s Markdown draft the same way (its own token: a page token never opens it)', async (t) => {
    need(t);
    const [post] = await cms.db.insert(cmsPosts).values({
      kind: 'blog', slug: 'preview-post', title: L('مقال تجريبي', 'Trial post'), langs: ['ar', 'en'],
      bodyMd: L(`## مقدمة\n\nفقرة [رابط](javascript:alert(1)) و<script>alert(1)</script>\n\n${'نص طويل '.repeat(3000)}`, 'Intro'),
    }).returning({ id: cmsPosts.id });
    const tokenUrl = `/api/platform/cms/posts/${post!.id}/preview-token`;
    expect((await call('POST', tokenUrl, { perms: 'media:manage' })).status).toBe(403);
    expect((await call('POST', '/api/platform/cms/posts/999999/preview-token')).status).toBe(404);
    const { url } = (await call('POST', tokenUrl)).json as unknown as CmsPreviewTokenResponse;
    const r = await call('GET', url, { perms: null });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-security-policy')).toBe("sandbox allow-scripts allow-popups; frame-ancestors 'self'");
    expect(r.headers.get('cache-control')).toBe('no-store');
    // the body spans several rich-text sections (20 000 characters each), all rendered
    expect(r.text).toContain('data-section-id="body00"');
    expect(r.text).toContain('data-section-id="body01"');
    expect(r.text).not.toContain('<script>alert(1)</script>');
    const share = await call('POST', `/api/platform/cms/posts/${post!.id}/share-link`);
    expect(Date.parse((share.json as unknown as CmsPreviewTokenResponse).expiresAt) - Date.now()).toBeGreaterThan((CMS_PREVIEW_TTL.shareSec - 60) * 1000);
  });

  it('a draft with «أحدث المقالات» previews the LIVE posts (never a draft-only or future one)', async (t) => {
    need(t);
    const past = new Date(Date.now() - 86_400_000);
    await cms.db.insert(cmsPosts).values([
      { kind: 'blog', slug: 'live-in-preview', title: L('مقال منشور للمعاينة', 'Live post'), langs: ['ar', 'en'], bodyMd: L('نص', 'Text'), bodyPublished: L('نص', 'Text'), status: 'published', publishedAt: past },
      { kind: 'blog', slug: 'draft-in-preview', title: L('مسودة لا تظهر', 'Draft post'), langs: ['ar', 'en'], bodyMd: L('نص', 'Text') },
      { kind: 'blog', slug: 'future-in-preview', title: L('مقال مجدول لاحقًا', 'Future post'), langs: ['ar', 'en'], bodyMd: L('نص', 'Text'), bodyPublished: L('نص', 'Text'), status: 'published', publishedAt: new Date(Date.now() + 86_400_000) },
    ]);
    const page = (await call('POST', API.platform.cms.pages, { body: { slug: 'p/latest-preview', kind: 'standard', title: L('أحدث', 'Latest') } })).json as unknown as CmsPageDto;
    const latest = newSection('blog-latest', 'latest01');
    (latest.data as { count: number }).count = 6;
    expect((await call('PUT', API.platform.cms.pageDraft(page.id), { body: { draft: { ...emptyPageDoc(), sections: [latest] } }, headers: { 'if-match': '"1"' } })).status).toBe(200);
    const { url } = (await call('POST', API.platform.cms.previewToken(page.id))).json as unknown as CmsPreviewTokenResponse;
    const html = (await call('GET', url, { perms: null })).text;
    expect(html).toContain('data-section-id="latest01"');
    expect(html).toContain('مقال منشور للمعاينة');
    expect(html).toContain('href="/blog/live-in-preview"');
    expect(html).not.toContain('مسودة لا تظهر');
    expect(html).not.toContain('مقال مجدول لاحقًا');
  });
});

describe('media over HTTP', () => {
  const upload = (files: Record<string, Buffer | string>, perms = CONTENT) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(files)) {
      if (typeof v === 'string') form.append(k, v);
      else form.append(k, new Blob([v]), `${k}.bin`);
    }
    return call('POST', API.platform.cms.media, { form, perms });
  };

  it('accepts a PNG (201), refuses SVG and unexpected fields (422), over 2 MB (413), and needs media:manage', async (t) => {
    need(t);
    expect((await upload({ original: png(20, 20) }, 'cms:edit')).status).toBe(403);
    const svg = await upload({ original: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>') });
    expect(svg).toMatchObject({ status: 422, json: { code: 'cms_media_invalid', details: { field: 'original', reason: 'type' } } });
    const extra = await upload({ original: png(20, 20), payload: png(5, 5) });
    expect(extra).toMatchObject({ status: 422, json: { code: 'cms_media_invalid' } });
    const big = await upload({ original: Buffer.alloc(MEDIA_LIMITS.maxVariantBytes + 10) });
    expect(big).toMatchObject({ status: 413, json: { code: 'cms_media_too_large' } });
    const ok = await upload({ original: png(20, 20), meta: JSON.stringify({ alt: L('مربع', 'Square') }) });
    expect(ok.status).toBe(201);
    const m = ok.json as unknown as CmsMediaDto;
    expect(m).toMatchObject({ width: 20, height: 20, mime: 'image/png', alt: L('مربع', 'Square') });
    expect((await call('GET', API.platform.cms.media)).json).toEqual(expect.arrayContaining([expect.objectContaining({ id: m.id, usage: 0 })]));
    const patched = await call('PATCH', API.platform.cms.mediaItem(m.id), { body: { alt: L('مربع أحمر', 'Red square') } });
    expect(patched.json).toMatchObject({ alt: L('مربع أحمر', 'Red square') });
    expect((await call('DELETE', API.platform.cms.mediaItem(m.id))).status).toBe(204);
    expect((await call('DELETE', API.platform.cms.mediaItem(m.id))).status).toBe(404);
  });

  it('Phase 7 video: an MP4 with its poster (201), over MEDIA_LIMITS.video.maxBytes (413), a broken one (422), only `video` + `meta`, media:manage; ?kind=', async (t) => {
    need(t);
    const loop = readFileSync(new URL('../media/fixtures/video-loop.mp4', import.meta.url));
    const send = (files: Record<string, Buffer | string>, perms = CONTENT) => {
      const form = new FormData();
      for (const [k, v] of Object.entries(files)) {
        if (typeof v === 'string') form.append(k, v);
        else form.append(k, new Blob([v]), `${k}.mp4`);
      }
      return call('POST', API.platform.cms.mediaVideo, { form, perms });
    };
    const poster = (await upload({ original: png(64, 36), meta: JSON.stringify({ alt: L('غلاف', 'Poster') }) })).json as unknown as CmsMediaDto;
    const meta = JSON.stringify({ alt: L('مقطع', 'Clip'), posterMediaId: poster.id });
    expect((await send({ video: loop, meta }, 'cms:edit')).status).toBe(403);
    expect(await send({ video: Buffer.alloc(MEDIA_LIMITS.video.maxBytes + 10), meta })).toMatchObject({ status: 413, json: { code: 'cms_media_too_large', details: { maxBytes: MEDIA_LIMITS.video.maxBytes } } });
    // Phase 11: the upload's limit IS MEDIA_LIMITS.video.maxBytes (24 MiB): a file of exactly that size gets through
    // multipart to the video check (not an MP4 here: 422, never 413)
    expect(await send({ video: Buffer.alloc(MEDIA_LIMITS.video.maxBytes), meta })).toMatchObject({ status: 422, json: { code: 'cms_media_invalid', details: { field: 'video', reason: 'type' } } });
    expect(await send({ video: loop.subarray(0, 900), meta })).toMatchObject({ status: 422, json: { code: 'cms_media_invalid', details: { field: 'video' } } });
    expect(await send({ video: loop, original: png(5, 5), meta })).toMatchObject({ status: 422, json: { code: 'cms_media_invalid' } });
    const ok = await send({ video: loop, meta });
    expect(ok).toMatchObject({ status: 201, json: { kind: 'video', mime: 'video/mp4', posterMediaId: poster.id, durationMs: 1000 } });
    const kinds = (await call('GET', `${API.platform.cms.media}?kind=video`)).json as unknown as CmsMediaDto[];
    expect(kinds.map((x) => x.kind)).toEqual(kinds.map(() => 'video'));
    expect(kinds.some((x) => x.id === (ok.json as unknown as CmsMediaDto).id)).toBe(true);
  });
});
