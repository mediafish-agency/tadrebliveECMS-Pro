/**
 * ecms-site's center reads against a real platform database (integration, local docker Postgres on 5433, a throw-away
 * `ecms_platform_s2…` database, dropped afterwards): the renderer's role `ecms_site_ro` (column grants) resolves a host
 * through a VERIFIED tenant_domains row and reads site_publications by NAMED columns — a `SELECT *` is refused (the
 * role may never read prev_payload) —, the handler renders the published snapshot end to end, falls back for an
 * unpublished one, sees a republish after the purge, and no tenant pool is ever opened. Skipped when the database is
 * not reachable.
 */
import '../core/test-env.js';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrateDb } from '../../src/db/migrator.js';
import { tenantPools } from '../../src/db/tenant-pools.js';
import type { WebAssets } from '../../src/site/assets.js';
import { HtmlCache, PayloadCache } from '../../src/site/cache.js';
import { createCenterSiteHandler } from '../../src/site/center-handler.js';
import type { CenterSiteRequest } from '../../src/site/center-seam.js';
import { CENTER_HOST_SQL, CENTER_PUBLICATION_SQL, PgCenterSource } from '../../src/site/center-source.js';
import { SITE_SESSION_OPTIONS } from '../../src/site/db.js';
import { demoPayload } from './center-fixtures.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const DB = `ecms_platform_s2_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const superConn = { ...conn, user: process.env.PG_SUPERUSER ?? 'postgres', password: process.env.PG_SUPERUSER_PASSWORD ?? 'postgres' };
const SITE_ROLE = 'ecms_site_ro';
const BASE = 'ecms.localhost';

async function client(database: string, c = conn): Promise<pg.Client> {
  const cl = new pg.Client({ ...c, database, connectionTimeoutMillis: 2000 });
  cl.on('error', () => undefined);
  await cl.connect();
  return cl;
}

/** The role exists (created NOLOGIN by the superuser when missing, as the 0007 spec does) BEFORE the migrations grant. */
const up = await (async () => {
  try {
    const su = await client(ADMIN_DB, superConn);
    try {
      if ((await su.query('select 1 from pg_roles where rolname = $1', [SITE_ROLE])).rowCount !== 1) await su.query(`CREATE ROLE ${SITE_ROLE} NOLOGIN`).catch(() => undefined);
    } finally {
      await su.end();
    }
    const admin = await client(ADMIN_DB);
    await admin.query(`CREATE DATABASE ${admin.escapeIdentifier(DB)}`);
    await admin.end();
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!up)('ecms-site center reads (integration, the read-only role)', () => {
  let owner: pg.Client;
  /** ecms-site's pool as the renderer role: the superuser's sessions SET ROLE ecms_site_ro (read-only, timeouts) */
  let pool: pg.Pool;

  beforeAll(async () => {
    await migrateDb(DB, 'platform');
    owner = await client(DB);
    await owner.query(`INSERT INTO tenants (id, slug, name_ar, status, db_name, access) VALUES
      (7, 'alnour', 'مركز النور', 'active', 'ecms_t_s2int_alnour', 'full'), (8, 'draft', 'مسودة', 'active', 'ecms_t_s2int_draft', 'full')`);
    await owner.query(`INSERT INTO tenant_domains (tenant_id, domain, kind, is_primary, verified_at) VALUES
      (7, 'alnour.${BASE}', 'subdomain', true, now()), (8, 'draft.${BASE}', 'subdomain', true, now()), (7, 'pending.example', 'custom', false, null)`);
    const text = JSON.stringify(demoPayload());
    await owner.query(`INSERT INTO site_publications (tenant_id, version, published, payload, payload_bytes, published_at, data_refreshed_at) VALUES ($1, 1, true, $2::jsonb, $3, now(), now())`, [7, text, Buffer.byteLength(text)]);
    await owner.query(`INSERT INTO site_publications (tenant_id, version, published) VALUES (8, 0, false)`);
    pool = new pg.Pool({ ...superConn, database: DB, max: 2, options: `${SITE_SESSION_OPTIONS} -c role=${SITE_ROLE}` });
    pool.on('error', () => undefined);
  });

  afterAll(async () => {
    await pool?.end().catch(() => undefined);
    await owner?.end().catch(() => undefined);
    const admin = await client(ADMIN_DB);
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${admin.escapeIdentifier(DB)} WITH (FORCE)`);
    } finally {
      await admin.end();
    }
  });

  it('the role reads exactly the named columns: host → center, the publication, its stamp; SELECT * is refused', async () => {
    expect((await pool.query('select current_user')).rows[0].current_user).toBe(SITE_ROLE);
    const src = new PgCenterSource(pool);
    expect(await src.resolveHost(`alnour.${BASE}`)).toEqual({ tenantId: 7, slug: 'alnour', status: 'active', access: 'full' });
    expect(await src.resolveHost('pending.example')).toBeNull(); // an unverified claim is no host
    expect(await src.resolveHost('nobody.example')).toBeNull();
    const pub = await src.publication(7);
    expect(pub).toMatchObject({ tenantId: 7, version: 1, published: true });
    expect(JSON.parse(pub!.payloadText!).tenantId).toBe(7);
    expect(await src.stamp(7)).toMatchObject({ version: 1, published: true });
    expect(await src.publication(999)).toBeNull();
    await expect(pool.query('SELECT * FROM site_publications')).rejects.toThrow(/permission denied/);
    await expect(pool.query('SELECT prev_payload FROM site_publications')).rejects.toThrow(/permission denied/);
    await expect(pool.query('SELECT * FROM tenants')).rejects.toThrow(/permission denied/);
    await expect(pool.query('SELECT tenant_id FROM site_refresh_queue')).rejects.toThrow(/permission denied/);
    // the statements the source runs, as the role
    expect((await pool.query(CENTER_HOST_SQL, [`draft.${BASE}`])).rowCount).toBe(1);
    expect((await pool.query(CENTER_PUBLICATION_SQL, [8])).rows[0]).toMatchObject({ published: false, payloadText: null });
  });

  it('the handler end to end: the published site, the fallback for an unpublished one, a republish after the purge; 0 tenant pools', async () => {
    const assets: WebAssets = { urls: { css: '/site.css', js: '/site.js' }, spaIndex: null, dir: null };
    const payloads = new PayloadCache();
    const html = new HtmlCache(4 * 1024 * 1024);
    const logs: string[] = [];
    const handler = createCenterSiteHandler({ pool, payloads, html, assets, production: true, platformHost: BASE, tenantBaseDomain: BASE, log: (_l, msg) => logs.push(msg) });
    const req = (host: string, path: string): CenterSiteRequest => ({ method: 'GET', host, hostHeader: host, path, search: '', ifNoneMatch: undefined, clientIp: '127.0.0.1', raw: {} as CenterSiteRequest['raw'] });

    const home = await handler.answer(req(`alnour.${BASE}`, '/'));
    expect(home?.status).toBe(200);
    expect(home!.body.toString()).toContain('مركز النور التعليمي');
    expect((await handler.answer(req(`alnour.${BASE}`, '/courses/math-sec3')))?.status).toBe(200);
    expect((await handler.answer(req(`alnour.${BASE}`, '/sitemap.xml')))!.body.toString()).toContain('<loc>https://alnour.ecms.localhost/courses/math-sec3</loc>');
    expect(await handler.answer(req(`draft.${BASE}`, '/'))).toBeNull();
    expect(await handler.answer(req('pending.example', '/'))).toBeNull();

    const next = demoPayload();
    next.center.name = { ar: 'مركز النور الجديد', en: 'New Al Nour' };
    await owner.query(`UPDATE site_publications SET version = 2, payload = $1::jsonb, prev_version = 1 WHERE tenant_id = 7`, [JSON.stringify(next)]);
    payloads.delete(7); // what /__site/purge {scope: 't:7'} does (server.ts)
    html.clear();
    expect((await handler.answer(req(`alnour.${BASE}`, '/')))!.body.toString()).toContain('مركز النور الجديد');

    await owner.query(`UPDATE site_publications SET published = false WHERE tenant_id = 7`);
    payloads.delete(7);
    html.clear();
    expect(await handler.answer(req(`alnour.${BASE}`, '/'))).toBeNull();
    expect(logs.filter((m) => m === 'site_center_error')).toEqual([]);
    expect(tenantPools().size).toBe(0);
  });
});
