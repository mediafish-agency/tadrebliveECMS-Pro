/**
 * SiteDataRefresher (docs/SAAS-DESIGN.md §6 «Publish and refresh»): keeps the DATA of every published center site —
 * the public catalog (courses, teachers, seat buckets, fees), the media it shows and the catalog's visibility settings
 * — at most about two minutes behind the center's records, WITHOUT ever publishing a draft: it rewrites only those parts
 * of the published snapshot (snapshot.ts refreshSnapshotData: same version, `dataRefreshedAt`, epoch + purge after the
 * commit when something changed). A center without a published site costs nothing (dirty.ts marks only published
 * ones; a mark for an unpublished one is dropped).
 *
 * Where the marks come from (`site_refresh_queue`, written AFTER the commit):
 *  - engine hooks on `group`, `teacher`, `enrollment` and `payment-plan` (create / update / delete, imports included),
 *    CHAINED onto the existing hooks at application bootstrap (registerHooks() merges by key: a plain registration
 *    would replace the domain hooks' afterUpdate);
 *  - the website's own editors (teacher profiles, group publication, media alt text, the visibility settings);
 *  - an ACTIVITY check every pass for the centers in use right now (tenant-activity.ts) whose pool is already open
 *    (tenantPools().leaseIfOpen(): never opens one): a cheap fingerprint of the catalog's source tables catches what no
 *    hook sees (the enrolment endpoint's direct inserts, grade / subject renames, SQL services) — and, since p9-int,
 *    every change of «التعلّم»'s public catalog (the `learn` part: courses, units, lessons, covers; LEARN_FINGERPRINT_SQL);
 *  - a DAILY sweep (Cairo day) that marks every published center, the backstop.
 *
 * The worker: every 60 s, claims up to BATCH marks with `FOR UPDATE SKIP LOCKED` and a lease (attempts + 1), rebuilds
 * them two at a time through the center's open pool or a short private connection (the monthly-billing.job.ts
 * pattern: a sweep never fills the pool LRU), then deletes the mark — only when its `dirty_since` is still the one
 * claimed (a change during the rebuild keeps it for the next pass). A failure keeps the mark with a backoff and
 * `last_error`; after MAX_ATTEMPTS it waits for a new mark or the daily sweep. A center that is not active, or whose
 * database is on another schema version, is skipped.
 *
 * It also watches the published centers' availability (availability.ts): a change of `tenants.status` / `access` bumps
 * the center's `t:<id>` epoch so ecms-site re-reads it (the 503 page; its purge forgets the center's hosts too), and so
 * does a center already unavailable at the watch's first look of it. Off under tests (they call tick()).
 */
import { HttpException, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq, sql } from 'drizzle-orm';
import { cairoToday, siteScopeForTenant, type CenterSitePayload } from '@ecms/shared';
import { maybeCtx, runInPlatformTx, runWithContext, type ReqCtx } from '../../core/tenancy/tenant-context.js';
import { recentTenants } from '../../core/tenancy/tenant-activity.js';
import { onTenantWiped } from '../../core/tenancy/tenant-wiped.js';
import { errorText, latestSchemaVersion } from '../../db/migrator.js';
import { baseConn, pg } from '../../db/pg.js';
import { platformDb } from '../../db/platform-db.js';
import { sitePublications, tenants } from '../../db/platform.schema.js';
import { guardPoolClients, tenantPools } from '../../db/tenant-pools.js';
import * as tenantSchema from '../../db/tenant.schema.js';
import type { PlatformDb, TenantDb, TenantRecord } from '../../db/types.js';
import { declareJob, recordJobRun } from '../../platform/job-status.js';
import { raiseOpsAlert } from '../../platform/ops-alerts.js';
import { getHooks, registerHooks, type ModelHooks } from '../../registry/hooks.js';
import { bumpSiteEpoch } from '../site-purge.js';
import { centerSiteAvailability } from './availability.js';
import { markSiteDirty, markSiteDirtyAfterCommit } from './dirty.js';
import { loadSettings } from './settings.service.js';
import { catalogMediaIds } from './public-catalog.js';
import { rebuildSnapshotData, referencedMediaIds, refreshSnapshotData, type RefreshOutcome, type SnapshotData } from './snapshot.js';

const START_DELAY_MS = 15_000;
const EVERY_MS = 60_000;
const CONCURRENCY = 2;
const BATCH = 20;
const LEASE_SEC = 180;
export const MAX_ATTEMPTS = 8;
/** Centers with a request this recent get the activity check. */
const ACTIVE_WITHIN_MS = 3 * 60_000;
const JOB_NAME = 'site-data-refresh';

export const siteRefresherEnabled = (): boolean => !process.env['VITEST'] && process.env['NODE_ENV'] !== 'test';

/* ------------------------------------------------------------------ engine hooks (chained) */

const CHAINED = Symbol('ecms.siteDirty');
type AnyHook = ((...args: unknown[]) => unknown) & { [CHAINED]?: true };

/** Models whose writes change a published catalog. */
export const SITE_DATA_MODELS = ['group', 'teacher', 'enrollment', 'payment-plan'] as const;

function markFromHook(model: string): void {
  const t = maybeCtx()?.tenant;
  if (t) markSiteDirtyAfterCommit(t.id, model);
}

/** Wrap `key` of `model`'s hooks so the existing hook runs first (and may refuse), then the mark is queued. */
function chain(model: string, key: 'afterCreate' | 'afterUpdate' | 'beforeDelete'): void {
  const prev = getHooks(model)[key] as AnyHook | undefined;
  if (prev?.[CHAINED]) return;
  const fn: AnyHook = async (...args: unknown[]) => {
    if (prev) await prev(...args);
    markFromHook(model);
  };
  fn[CHAINED] = true;
  registerHooks(model, { [key]: fn } as ModelHooks);
}

/** Chain the dirty marks onto the engine hooks of SITE_DATA_MODELS (idempotent; after every module registered its own). */
export function registerSiteDataHooks(): void {
  for (const model of SITE_DATA_MODELS) for (const key of ['afterCreate', 'afterUpdate', 'beforeDelete'] as const) chain(model, key);
}

/* ------------------------------------------------------------------ a catalog that no longer fits */

/** A refused write because the payload is over the cap (assertPublishable or the database's CHECK). */
const isTooLarge = (e: unknown): boolean => e instanceof HttpException && (e.getResponse() as { code?: string } | null)?.code === 'site_payload_too_large';

/**
 * `data` without what the live payload does not show yet: only the courses and teachers already live (each as it is
 * now, so a removal, a hidden photo or fee, a full group all apply), and the media they and the pages still use.
 */
export function withoutAdditions(data: SnapshotData, live: CenterSitePayload): SnapshotData {
  const courses = new Set(live.catalog.courses.map((c) => c.slug));
  const teachers = new Set(live.catalog.teachers.map((x) => x.slug));
  const catalog = { ...data.catalog, courses: data.catalog.courses.filter((c) => courses.has(c.slug)), teachers: data.catalog.teachers.filter((x) => teachers.has(x.slug)) };
  const ids = referencedMediaIds(live.pages.map((p) => p.doc));
  if (live.settings.seoDefaults.ogImageMediaId) ids.add(live.settings.seoDefaults.ogImageMediaId);
  for (const id of catalogMediaIds(catalog)) ids.add(id);
  return { ...data, catalog, media: data.media.filter((m) => ids.has(m.id)) };
}

/* ------------------------------------------------------------------ the worker */

export interface RefreshRun {
  refreshed: number[];
  unchanged: number[];
  dropped: number[];
  failed: { tenantId: number; error: string }[];
}

interface Claimed {
  tenantId: number;
  /** exactly as stored (text: a JS Date would drop the microseconds and never match again) */
  dirtySince: string;
  attempts: number;
}

/** The catalog's source tables in one cheap fingerprint (the activity check). */
const FINGERPRINT_SQL = sql`select md5(concat_ws('|',
  (select count(*) || ':' || coalesce(max(updated_at)::text, '') from groups),
  (select count(*) filter (where state = 'active') || ':' || count(*) || ':' || coalesce(max(updated_at)::text, '') from enrollments),
  (select count(*) || ':' || coalesce(max(updated_at)::text, '') from teachers),
  (select coalesce(md5(string_agg(concat_ws(',', id, amount, type, installments_count, active), ';' order by id)), '') from payment_plans),
  (select coalesce(md5(string_agg(concat_ws(',', id, name_ar, name_en, short_ar, sequence), ';' order by id)), '') from grades),
  (select coalesce(md5(string_agg(concat_ws(',', id, name_ar, name_en), ';' order by id)), '') from subjects),
  (select count(*) || ':' || coalesce(max(updated_at)::text, '') from teacher_profiles),
  (select count(*) || ':' || coalesce(max(updated_at)::text, '') from group_public),
  (select coalesce(md5(string_agg(concat_ws(',', id, alt::text, deleted_at), ';' order by id)), '') from site_media),
  (select concat_ws(',', show_fees, show_seats, auto_publish_groups) from site_settings where id = 1)
)) as fp, to_regclass('public.lrn_courses') is not null as lrn`;

/**
 * Phase 9 (p9-int): the sources of the snapshot's `learn` catalog (public-learn.ts: courses, units, lessons, their cover
 * images, the center's switch) — read only where tenant 0017 created them (`lrn` above). Every authoring write moves its
 * row's `updated_at` (a delete moves a count), so a course published, unpublished, edited, archived or made / no longer
 * public, a lesson or a unit of it, reaches the published site within a pass like the catalog's own sources.
 */
const LEARN_FINGERPRINT_SQL = sql`select md5(concat_ws('|',
  (select count(*) || ':' || coalesce(max(updated_at)::text, '') from lrn_courses),
  (select count(*) || ':' || coalesce(max(updated_at)::text, '') from lrn_units),
  (select count(*) || ':' || coalesce(max(updated_at)::text, '') from lrn_lessons),
  (select count(*) || ':' || coalesce(max(updated_at)::text, '') from lrn_media where kind = 'image'),
  (select concat_ws(',', enabled, updated_at) from lrn_settings where id = 1)
)) as fp`;

@Injectable()
export class SiteDataRefresher implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('SiteDataRefresher');
  private startTimer: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<RefreshRun> | null = null;
  private stopped = false;
  private lastSweepDay: string | null = null;
  /** tenantId → `<status>|<access>` of the published centers (the availability watch) */
  private readonly availability = new Map<number, string>();
  /** tenantId → the last catalog fingerprint seen (the activity check) */
  private readonly fingerprints = new Map<number, string>();

  constructor() {
    // a wiped center (center-wipe.ts) starts again from its new state
    onTenantWiped('site-refresher', (t) => {
      this.availability.delete(t.id);
      this.fingerprints.delete(t.id);
    });
  }

  onApplicationBootstrap(): void {
    // after every module's onModuleInit: the domain hooks are registered, ours wrap them
    registerSiteDataHooks();
    if (!siteRefresherEnabled()) return;
    declareJob(JOB_NAME);
    this.startTimer = setTimeout(() => this.scheduledTick(), START_DELAY_MS);
    this.startTimer.unref();
    this.timer = setInterval(() => this.scheduledTick(), EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.startTimer) clearTimeout(this.startTimer);
    if (this.timer) clearInterval(this.timer);
    this.startTimer = null;
    this.timer = null;
  }

  private scheduledTick(): void {
    this.tick().then(() => recordJobRun(JOB_NAME), (e: unknown) => {
      recordJobRun(JOB_NAME, e);
      this.log.warn(JSON.stringify({ msg: 'site data refresh failed', err: errorText(e) }));
    });
  }

  /** One pass (never overlaps itself): the daily sweep, the activity check, the availability watch, then the queue. */
  tick(now: Date = new Date(), db: PlatformDb = platformDb()): Promise<RefreshRun> {
    this.running ??= this.pass(now, db).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async pass(now: Date, db: PlatformDb): Promise<RefreshRun> {
    const day = cairoToday(now);
    if (day !== this.lastSweepDay) {
      await this.dailySweep(db);
      this.lastSweepDay = day;
    }
    await this.activityCheck(db).catch((e) => this.log.warn(`activity check: ${errorText(e)}`));
    await this.watchAvailability(db).catch((e) => this.log.warn(`availability watch: ${errorText(e)}`));
    return this.drain(db);
  }

  /** Mark every published center (the daily backstop). */
  async dailySweep(db: PlatformDb = platformDb()): Promise<void> {
    await db.execute(sql`
      insert into site_refresh_queue (tenant_id, dirty_since, reason)
      select tenant_id, now(), 'daily' from site_publications where published
      on conflict (tenant_id) do update set
        attempts = case when site_refresh_queue.lease_until > now() then site_refresh_queue.attempts else 0 end`);
  }

  /** The centers in use with an open pool: mark the ones whose catalog sources changed since the last look. */
  async activityCheck(db: PlatformDb = platformDb()): Promise<number[]> {
    const active = recentTenants(ACTIVE_WITHIN_MS);
    if (!active.length) return [];
    const published = await db.select({ tenantId: sitePublications.tenantId }).from(sitePublications)
      .where(sql`${sitePublications.published} and ${sitePublications.tenantId} = any(${`{${active.map((t) => t.id).join(',')}}`}::int[])`);
    const ids = new Set(published.map((p) => p.tenantId));
    const marked: number[] = [];
    for (const t of active) {
      if (!ids.has(t.id)) {
        this.fingerprints.delete(t.id);
        continue;
      }
      const lease = tenantPools().leaseIfOpen(t.dbName);
      if (!lease) continue;
      try {
        const base = (await lease.db.execute(FINGERPRINT_SQL)).rows[0] as { fp: string; lrn: boolean };
        const fp = base.lrn ? `${base.fp}|${String(((await lease.db.execute(LEARN_FINGERPRINT_SQL)).rows[0] as { fp: string }).fp)}` : String(base.fp);
        if (this.fingerprints.get(t.id) !== fp) {
          this.fingerprints.set(t.id, fp);
          await markSiteDirty(t.id, 'activity', db);
          marked.push(t.id);
        }
      } catch (e) {
        this.log.warn(`fingerprint ${t.slug}: ${errorText(e)}`);
      } finally {
        lease.release();
      }
    }
    return marked;
  }

  /** A published center whose status / access changed since the last pass, or unavailable at its first look: epoch + purge (ecms-site re-reads it). */
  async watchAvailability(db: PlatformDb = platformDb()): Promise<number[]> {
    const list = await db.select({ tenantId: sitePublications.tenantId, status: tenants.status, access: tenants.access })
      .from(sitePublications).innerJoin(tenants, eq(tenants.id, sitePublications.tenantId)).where(eq(sitePublications.published, true));
    const bumped: number[] = [];
    const seen = new Set<number>();
    for (const r of list) {
      seen.add(r.tenantId);
      const a = centerSiteAvailability(r);
      const key = `${a.available}|${a.reason ?? ''}`;
      const before = this.availability.get(r.tenantId);
      this.availability.set(r.tenantId, key);
      // a change since the last pass; or, at the first look of a center (published since, or the API restarted), one
      // already unavailable — ecms-site may hold its host entry from before the change (60 s): a purge costs nothing
      if (before === undefined ? !a.available : before !== key) {
        await runInPlatformTx((tx) => bumpSiteEpoch(tx, siteScopeForTenant(r.tenantId)), db);
        bumped.push(r.tenantId);
        // Phase 4: `portalOpen` is false while the center is locked — a change of access rebuilds the data part
        if (before !== undefined) await markSiteDirty(r.tenantId, 'availability', db);
      }
    }
    for (const id of [...this.availability.keys()]) if (!seen.has(id)) this.availability.delete(id);
    return bumped;
  }

  /** Claim marks (SKIP LOCKED, leased) and rebuild them, CONCURRENCY at a time, until none is due. */
  async drain(db: PlatformDb = platformDb()): Promise<RefreshRun> {
    const run: RefreshRun = { refreshed: [], unchanged: [], dropped: [], failed: [] };
    for (let round = 0; round < 10 && !this.stopped; round++) {
      const claimed = await this.claim(db);
      if (!claimed.length) break;
      let next = 0;
      const worker = async () => {
        while (next < claimed.length && !this.stopped) await this.one(claimed[next++]!, db, run);
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, claimed.length) }, worker));
    }
    if (run.refreshed.length || run.failed.length) this.log.log(JSON.stringify(run));
    return run;
  }

  private async claim(db: PlatformDb): Promise<Claimed[]> {
    const r = await db.execute(sql`
      update site_refresh_queue q set lease_until = now() + make_interval(secs => ${LEASE_SEC}), attempts = q.attempts + 1
      where q.tenant_id in (
        select tenant_id from site_refresh_queue
        where (lease_until is null or lease_until < now()) and attempts < ${MAX_ATTEMPTS}
        order by dirty_since limit ${BATCH} for update skip locked)
      returning q.tenant_id as "tenantId", q.dirty_since::text as "dirtySince", q.attempts`);
    return (r.rows as { tenantId: number; dirtySince: string; attempts: number }[])
      .map((x) => ({ tenantId: Number(x.tenantId), dirtySince: String(x.dirtySince), attempts: Number(x.attempts) }));
  }

  private async one(c: Claimed, db: PlatformDb, run: RefreshRun): Promise<void> {
    try {
      const outcome = await this.refreshCenter(c.tenantId, db);
      if (outcome === 'stale' || outcome === 'later') {
        // a publish wrote the row meanwhile / the center is not ready: try again next pass, no attempt spent
        await db.execute(sql`update site_refresh_queue set lease_until = null, attempts = greatest(attempts - 1, 0) where tenant_id = ${c.tenantId}`);
        return;
      }
      const del = await db.execute(sql`delete from site_refresh_queue where tenant_id = ${c.tenantId} and dirty_since = ${c.dirtySince}::timestamptz`);
      if (!del.rowCount) {
        // marked again during the rebuild: keep it for the next pass
        await db.execute(sql`update site_refresh_queue set lease_until = null, attempts = 0, last_error = null where tenant_id = ${c.tenantId}`);
      }
      (outcome === 'refreshed' ? run.refreshed : outcome === 'unchanged' ? run.unchanged : run.dropped).push(c.tenantId);
    } catch (e) {
      const error = errorText(e).slice(0, 500);
      run.failed.push({ tenantId: c.tenantId, error });
      const backoffSec = Math.min(3600, 60 * 2 ** Math.max(0, c.attempts - 1));
      await db.execute(sql`
        update site_refresh_queue set lease_until = now() + make_interval(secs => ${backoffSec}), last_error = ${error}
        where tenant_id = ${c.tenantId}`).catch(() => undefined);
    }
  }

  /**
   * Rebuild the data part of one center's published snapshot. 'unpublished' / 'gone' = nothing to do (the mark goes),
   * 'later' = the center is not on this code's schema yet.
   */
  async refreshCenter(tenantId: number, db: PlatformDb = platformDb()): Promise<RefreshOutcome | 'gone' | 'later'> {
    const [t] = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    if (!t || t.status !== 'active') return 'gone';
    if (t.schemaVersion !== latestSchemaVersion('tenant')) return 'later';
    const [pub] = await db.select({ published: sitePublications.published, payload: sitePublications.payload, updatedAt: sitePublications.updatedAt })
      .from(sitePublications).where(eq(sitePublications.tenantId, tenantId));
    if (!pub?.published || !pub.payload) return 'unpublished';
    return this.withTenantDb(t, db, async () => {
      const conn = maybeCtx()!.db!;
      const settings = await loadSettings(conn);
      const live = pub.payload as CenterSitePayload;
      const data = await rebuildSnapshotData(conn, live, settings, db); // + `portalOpen` (Phase 4: the header link)
      try {
        return await refreshSnapshotData(tenantId, data, pub.updatedAt);
      } catch (e) {
        if (!isTooLarge(e)) throw e;
        // The catalog grew past the cap: the full refresh will never fit until the center makes room. What it HID since
        // the publish (a group taken off the site, a teacher's photo whose consent was withdrawn, a fee hidden) must
        // still leave the live site, so the catalog goes out without its ADDITIONS — the courses and teachers already
        // live, as they are now — and the operators are told; the additions come with the next refresh that fits.
        const shrunk = withoutAdditions(data, live);
        const out = await refreshSnapshotData(tenantId, shrunk, pub.updatedAt);
        await raiseOpsAlert({
          kind: 'site_payload_full', severity: 'warning', subject: siteScopeForTenant(tenantId),
          details: { slug: t.slug, waiting: { courses: data.catalog.courses.length - shrunk.catalog.courses.length, teachers: data.catalog.teachers.length - shrunk.catalog.teachers.length } },
        }, db);
        return out;
      }
    });
  }

  /** Run `fn` in a tenant context on the center's open pool, else on a short private connection closed after. */
  private async withTenantDb<T>(t: TenantRecord, db: PlatformDb, fn: () => Promise<T>): Promise<T> {
    const lease = tenantPools().leaseIfOpen(t.dbName);
    let own: pg.Pool | null = null;
    let tdbHandle: TenantDb;
    if (lease) tdbHandle = lease.db;
    else {
      own = new pg.Pool({ ...baseConn(), database: t.dbName, max: 1, idleTimeoutMillis: 1_000, connectionTimeoutMillis: 8_000, application_name: 'ecms-site-refresh', query_timeout: 30_000 });
      guardPoolClients(own, 'site-refresh', { dbName: t.dbName });
      tdbHandle = drizzle({ client: own, schema: tenantSchema, casing: 'snake_case' });
    }
    try {
      const c: ReqCtx = { kind: 'tenant', tenant: t, db: tdbHandle, platformDb: db, lang: 'ar', host: '' };
      return await runWithContext(c, fn);
    } finally {
      lease?.release();
      if (own) await own.end().catch(() => undefined);
    }
  }
}
