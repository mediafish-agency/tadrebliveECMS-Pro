/**
 * p3-0's API seams for the center websites (integration, a throw-away center database migrated with 0013):
 *  - GET /api/boot says `siteEnabled` from site_settings.enabled (false on a new / migrated center: nothing changes);
 *  - the draft preview `GET /__preview/:token` hands a center page's token (`t:<tenantId>`) to A5's
 *    CENTER_PREVIEW_RENDERER — only on a host of THAT center, only for a page — and answers its 404 page otherwise
 *    (another center, the platform host, no provider yet), with the preview's protections forced on what A5 returns;
 *  - the builder routes and the inquiry intake exist and answer 501 `not_implemented` until A5 fills them.
 */
import '../cms/cms-test-env.js';
import 'reflect-metadata';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { siteScopeForTenant, SITE_SCOPE_PLATFORM } from '@ecms/shared';
import { BootController } from '../../src/auth/boot.controller.js';
import { CENTER_PREVIEW_RENDERER, type CenterPreviewRenderer } from '../../src/cms/center/contracts.js';
import { SiteInquiryController } from '../../src/cms/center/inquiry.controller.js';
import { WebsiteController } from '../../src/cms/center/website.controller.js';
import { runWithContext, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { migrateDb } from '../../src/db/migrator.js';
import { pg } from '../../src/db/pg.js';
import { platformDb } from '../../src/db/platform-db.js';
import * as tenantSchema from '../../src/db/tenant.schema.js';
import type { TenantDb, TenantRecord } from '../../src/db/types.js';
import { PreviewController } from '../../src/site-preview/preview.controller.js';
import { PreviewService } from '../../src/site-preview/preview.service.js';
import { mintPreviewToken, previewKey } from '../../src/site-preview/preview-token.js';

const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const CENTER_DB = `ecms_t_p3seam${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

const up = await (async () => {
  const admin = new pg.Client({ ...conn, database: ADMIN_DB, connectionTimeoutMillis: 2000 });
  admin.on('error', () => undefined);
  try {
    await admin.connect();
    await admin.query(`CREATE DATABASE ${admin.escapeIdentifier(CENTER_DB)}`);
    return true;
  } catch {
    return false;
  } finally {
    await admin.end().catch(() => undefined);
  }
})();
let pool: pg.Pool | null = null;
let db: TenantDb;
if (up) {
  await migrateDb(CENTER_DB, 'tenant');
  pool = new pg.Pool({ ...conn, database: CENTER_DB, max: 2 });
  db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' });
  await db.execute(sql`insert into center_settings (id, name_ar) values (1, 'مركز النور') on conflict do nothing`);
}

const tenant = (id: number): TenantRecord => ({
  id, slug: `nour${id}`, nameAr: 'مركز النور', nameEn: null, dbName: CENTER_DB, status: 'active', access: 'full', schemaVersion: 0,
} as unknown as TenantRecord);
const as = <T>(kind: 'tenant' | 'platform', t: TenantRecord | null, fn: () => Promise<T>): Promise<T> => {
  const c: ReqCtx = { kind, tenant: t, db: t ? db : null, platformDb: platformDb(), lang: 'ar', host: t ? `${t.slug}.ecms.localhost` : 'ecms.localhost' };
  return runWithContext(c, fn);
};

/** A minimal express Response: what the preview controller writes. */
function fakeRes() {
  const r = { statusCode: 0, headers: {} as Record<string, string>, body: '' };
  const res = {
    status(n: number) { r.statusCode = n; return res; },
    set(h: Record<string, string>) { Object.assign(r.headers, h); return res; },
    send(b: string) { r.body = b; return res; },
  };
  return { r, res: res as never };
}

const calls: { pageId: number; lang: string | null }[] = [];
const fakeRenderer: CenterPreviewRenderer = {
  async render(pageId, lang) {
    calls.push({ pageId, lang });
    if (pageId === 404) return null;
    // a renderer that forgot the protections: the controller forces them
    return { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': 'x=1' }, html: `<p>draft ${pageId}</p>` };
  },
};
const moduleRef = (provider: CenterPreviewRenderer | null) => ({
  get: (token: unknown) => {
    if (token === CENTER_PREVIEW_RENDERER && provider) return provider;
    throw new Error('not found');
  },
}) as never;

const failure = async (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    const ex = e as { getStatus?: () => number; getResponse?: () => { code?: string } };
    return { status: ex.getStatus?.(), code: ex.getResponse?.()?.code };
  }
  throw new Error('expected a failure');
};

describe.skipIf(!up)('p3-0 center-site seams (integration)', () => {
  afterAll(async () => {
    await pool?.end();
    const admin = new pg.Client({ ...conn, database: ADMIN_DB });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${admin.escapeIdentifier(CENTER_DB)} WITH (FORCE)`).finally(() => admin.end());
  });

  it('boot: siteEnabled follows site_settings.enabled (off on a migrated center)', async () => {
    const boot = new BootController();
    expect(await as('tenant', tenant(7), () => boot.boot())).toMatchObject({ kind: 'tenant', access: 'full', siteEnabled: false });
    await db.execute(sql`update site_settings set enabled = true`);
    expect((await as('tenant', tenant(7), () => boot.boot())).siteEnabled).toBe(true);
    await db.execute(sql`update site_settings set enabled = false`);
    // the platform host never says anything about a website
    expect((await as('platform', null, () => boot.boot())).siteEnabled).toBeUndefined();
  });

  it('preview: a center token renders through A5’s provider on its own center only, protections forced', async () => {
    const key = previewKey()!;
    expect(key).toBeTruthy();
    const token = (scope: string, id = 12, target: 'page' | 'post' = 'page') => mintPreviewToken({ scope, target, id, kind: 'editor' }, new Date(), key).token;
    const ctl = new PreviewController(new PreviewService(), moduleRef(fakeRenderer));

    const ok = fakeRes();
    await as('tenant', tenant(7), () => ctl.render(token(siteScopeForTenant(7)), 'en', ok.res));
    expect(ok.r.statusCode).toBe(200);
    expect(ok.r.body).toBe('<p>draft 12</p>');
    expect(calls.at(-1)).toEqual({ pageId: 12, lang: 'en' });
    expect(ok.r.headers['Content-Security-Policy']).toBe("sandbox allow-scripts allow-popups; frame-ancestors 'self'");
    expect(ok.r.headers['X-Frame-Options']).toBe('SAMEORIGIN');
    expect(ok.r.headers['X-Robots-Tag']).toBe('noindex');
    expect(ok.r.headers['Set-Cookie']).toBeUndefined();

    const before = calls.length;
    for (const [kind, t, tok] of [
      ['tenant', tenant(8), token(siteScopeForTenant(7))], // another center's host
      ['platform', null, token(siteScopeForTenant(7))], // the platform host
      ['tenant', tenant(7), token(siteScopeForTenant(7), 12, 'post')], // a center has no posts
      ['tenant', tenant(7), token(SITE_SCOPE_PLATFORM)], // a platform page on a center host
      ['tenant', tenant(7), 'forged.token'],
    ] as const) {
      const out = fakeRes();
      await as(kind, t, () => ctl.render(tok, undefined, out.res));
      expect(out.r.statusCode, `${kind} ${tok.slice(0, 12)}`).toBe(404);
      expect(out.r.headers['X-Robots-Tag']).toBe('noindex');
    }
    expect(calls.length).toBe(before); // none of them reached the provider
    // no such page, or no provider yet (before A5): the 404 page
    const missing = fakeRes();
    await as('tenant', tenant(7), () => ctl.render(token(siteScopeForTenant(7), 404), undefined, missing.res));
    expect(missing.r.statusCode).toBe(404);
    const noProvider = fakeRes();
    await as('tenant', tenant(7), () => new PreviewController(new PreviewService(), moduleRef(null)).render(token(siteScopeForTenant(7)), undefined, noProvider.res));
    expect(noProvider.r.statusCode).toBe(404);
  });

  it('the builder routes and the inquiry intake answer 501 not_implemented until A5', async () => {
    const w = new WebsiteController();
    for (const fn of [() => w.status(), () => w.settings(), () => w.publishPage(1), () => w.saveTeacher(1), () => w.starter()]) {
      expect(await failure(fn)).toEqual({ status: 501, code: 'not_implemented' });
    }
    expect(await failure(() => new SiteInquiryController().create())).toEqual({ status: 501, code: 'not_implemented' });
  });
});
