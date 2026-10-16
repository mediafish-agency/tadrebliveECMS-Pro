/**
 * OWNER: M2 (sending). OTP_CENTER_ROUTE (commerce/otp/otp-center-route.ts, the lead's seam): a center's portal sign-in
 * codes through its OWN WhatsApp Business number (docs/PHASE5-PLAN.md §A «OTP routing»).
 *
 *   ready(tenantId)           the route is usable: WhatsApp AVAILABLE to the center (the platform setting) + an active,
 *                             unlocked center + the connection ACTIVE (the notice, enabled, not paused) + `otp_enabled` +
 *                             the saved token opens + the `otp` AUTHENTICATION template of the current set APPROVED in
 *                             Arabic. Cached WA_LIMITS.otpReadinessCacheSec per center (yes and no alike), dropped by
 *                             invalidate() on every connection / template change and on a pause (onWaConfigChanged:
 *                             M1's module calls it through the token, and the provider listens itself).
 *   resolve(tenantId, lang, resend?)  the sender (the template in `lang` when that language is approved, else Arabic), or
 *                             null: not ready, or `resend` of a challenge one of whose earlier center sends Meta failed
 *                             later (M1's processor marks wa_otp_sends `failed` by its wamid) or refused → the central
 *                             route this time.
 *   sender.send(...)          the center's record read again (a center locked / suspended since the cached readiness:
 *                             refused → the central route), then
 *                             wa_otp_sends (idem_key `otp:<challenge>:<n>`, the language — NO code, NO phone) BEFORE the
 *                             Meta call, then M1's waSendNow (synchronous, never through the outbox):
 *                               accepted → `accepted` + the wamid → {sent: true, channel: 'whatsapp'};
 *                               refused before acceptance (nothing went out) → `refused` + Meta's code → {refused: true}:
 *                               OtpService falls back to the central route with the SAME code in the same run();
 *                               ambiguous (the answer was lost) → left `pending` → neither: NO fallback (never two codes).
 * The code lives only in the Graph request; it is never stored, logged or put in an error.
 */
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq, sql } from 'drizzle-orm';
import { WA_LIMITS, WA_TEMPLATE_SET, otpSendKey, otpTemplateMessage, type Lang } from '@ecms/shared';
import { skipsCenterJobs } from '../../auth/subscription-access.js';
import type { OtpCenterRoute, OtpCenterSendRequest, OtpCenterSendResult, OtpCenterSender } from '../../commerce/otp/otp-center-route.js';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import { baseConn, pg } from '../../db/pg.js';
import { platformDb } from '../../db/platform-db.js';
import { tenants } from '../../db/platform.schema.js';
import { guardPoolClients, tenantPools } from '../../db/tenant-pools.js';
import * as tenantSchema from '../../db/tenant.schema.js';
import type { TenantConn, TenantDb, TenantRecord } from '../../db/types.js';
import { centerCredentials, onWaConfigChanged, waSendNow } from '../core/index.js';
import { waAvailable, waState } from '../wa-state.js';

const log = new Logger('WaOtpRoute');

/** What resolve() may learn about a resend (OtpService passes it; the seam's third, optional argument). */
export interface OtpResendInfo {
  challengeId: string;
}

interface Readiness {
  ok: boolean;
  tenant: TenantRecord | null;
  langs: ReadonlySet<'ar' | 'en'>;
}

const NOT_READY: Readiness = { ok: false, tenant: null, langs: new Set() };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Run `fn` on the center's database: the request's own connection when this IS the request's center, else its open
 * pool, else a short one-connection pool of its own (closed right after; commerce/lifecycle/owner-notify.ts's rule).
 */
export async function withCenterConn<T>(t: Pick<TenantRecord, 'id' | 'dbName'>, fn: (db: TenantConn) => Promise<T>): Promise<T> {
  const c = maybeCtx();
  if (c?.tenant?.id === t.id && c.db) return fn(c.db as unknown as TenantConn);
  const lease = tenantPools().leaseIfOpen(t.dbName);
  if (lease) {
    try {
      return await fn(lease.db as unknown as TenantConn);
    } finally {
      lease.release();
    }
  }
  const pool = new pg.Pool({
    ...baseConn(), database: t.dbName, max: 1, idleTimeoutMillis: 1_000, connectionTimeoutMillis: 8_000, application_name: 'ecms-wa-otp', query_timeout: 20_000,
  });
  guardPoolClients(pool, 'wa-otp', { dbName: t.dbName });
  try {
    const db: TenantDb = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' });
    return await fn(db as unknown as TenantConn);
  } finally {
    await pool.end().catch(() => undefined);
  }
}

@Injectable()
export class WaOtpCenterRoute implements OtpCenterRoute, OnModuleInit, OnModuleDestroy {
  private readonly cache = new Map<number, { at: number; r: Readiness }>();
  private off: (() => void) | null = null;

  /** Its own listener too (M1's WaCoreModule also calls invalidate() through the token): never a stale route for a minute. */
  onModuleInit(): void {
    this.off = onWaConfigChanged((tenantId) => this.invalidate(tenantId));
  }

  onModuleDestroy(): void {
    this.off?.();
    this.off = null;
  }

  async ready(tenantId: number): Promise<boolean> {
    return (await this.readiness(tenantId)).ok;
  }

  async resolve(tenantId: number, lang: Lang, resend?: OtpResendInfo): Promise<OtpCenterSender | null> {
    const r = await this.readiness(tenantId);
    if (!r.ok || !r.tenant) return null;
    const tenant = r.tenant;
    if (resend && (await this.earlierSendFailed(tenant, resend.challengeId))) return null;
    const language: 'ar' | 'en' = lang === 'en' && r.langs.has('en') ? 'en' : 'ar';
    return { send: (req) => this.send(tenant, language, req) };
  }

  invalidate(tenantId: number): void {
    this.cache.delete(tenantId);
  }

  /** Tests: forget every center's readiness. */
  clear(): void {
    this.cache.clear();
  }

  /** The cached readiness (see the file comment). Never throws: a failure is "not ready" (not cached). */
  private async readiness(tenantId: number): Promise<Readiness> {
    const hit = this.cache.get(tenantId);
    if (hit && Date.now() - hit.at < WA_LIMITS.otpReadinessCacheSec * 1000) return hit.r;
    try {
      const r = await this.compute(tenantId);
      if (this.cache.size > 5000) this.cache.clear();
      this.cache.set(tenantId, { at: Date.now(), r });
      return r;
    } catch (e) {
      log.warn({ msg: 'otp center route readiness failed', tenantId, err: e instanceof Error ? e.message.split('\n')[0] : String(e) });
      return NOT_READY;
    }
  }

  private async compute(tenantId: number): Promise<Readiness> {
    if (!(await waAvailable(tenantId))) return NOT_READY;
    const [tenant] = await platformDb().select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    if (!tenant || tenant.status !== 'active' || skipsCenterJobs(tenant)) return NOT_READY;
    return withCenterConn(tenant, async (db) => {
      const st = await waState(db, tenant, { withKinds: false });
      if (!st.active || !st.settings?.otpEnabled) return NOT_READY;
      if (!(await centerCredentials(db, tenant)).ok) return NOT_READY;
      const r = await db.execute(sql`select language from wa_templates where kind = 'otp' and name = ${WA_TEMPLATE_SET.otp.name} and status = 'approved'`);
      const langs = new Set((r.rows as { language: 'ar' | 'en' }[]).map((x) => x.language));
      return langs.has('ar') ? { ok: true, tenant, langs } : NOT_READY;
    });
  }

  /** Did Meta refuse, or fail later, an earlier center send of this challenge? (the next resend goes central) */
  private async earlierSendFailed(tenant: TenantRecord, challengeId: string): Promise<boolean> {
    if (!UUID.test(challengeId)) return true;
    try {
      return await withCenterConn(tenant, async (db) => {
        const r = await db.execute(sql`select exists (select 1 from wa_otp_sends where idem_key like ${`otp:${challengeId.toLowerCase()}:%`}
          and status in ('failed', 'refused')) as yes`);
        return (r.rows[0] as { yes?: boolean } | undefined)?.yes === true;
      });
    } catch {
      return true;
    }
  }

  /**
   * The center's record NOW (the readiness is cached up to WA_LIMITS.otpReadinessCacheSec): a center locked
   * (billing_only), suspended or gone since sends no code from its number — the central route instead (Q5-S5).
   */
  private async currentTenant(id: number): Promise<TenantRecord | null> {
    const [t] = await platformDb().select().from(tenants).where(eq(tenants.id, id)).limit(1);
    return t && t.status === 'active' && !skipsCenterJobs(t) ? t : null;
  }

  /** One code through the center's number (see the file comment). Never throws. */
  private async send(cached: TenantRecord, language: 'ar' | 'en', req: OtpCenterSendRequest): Promise<OtpCenterSendResult> {
    const refused = (reason: string): OtpCenterSendResult => ({ sent: false, channel: null, reason, unavailable: false, refused: true });
    const ambiguous = (reason: string): OtpCenterSendResult => ({ sent: false, channel: null, reason, unavailable: false, refused: false });
    if (req.tenantId !== cached.id) return refused('wa_wrong_center');
    // nothing went out yet: a refusal here is the central route with the same code
    const tenant = await this.currentTenant(cached.id).catch(() => null);
    if (!tenant) {
      this.invalidate(cached.id);
      return refused('wa_center_not_ready');
    }
    const key = otpSendKey(req.challengeId, req.sendCount);
    let called = false;
    try {
      return await withCenterConn(tenant, async (db) => {
        const ins = await db.execute(sql`insert into wa_otp_sends (idem_key, language) values (${key}, ${language})
          on conflict (idem_key) do nothing returning id`);
        // this send was tried already (a retry of the same run): never a second message
        if (!ins.rowCount) return ambiguous('wa_duplicate');
        called = true;
        const r = await waSendNow(db, tenant, {
          to: req.phoneE164, payload: { type: 'template', template: otpTemplateMessage(req.code, language) }, opaque: key, timeoutMs: 10_000,
        });
        if (r.kind === 'accepted') {
          await db.execute(sql`update wa_otp_sends set status = 'accepted', wamid = ${r.wamid} where idem_key = ${key} and status = 'pending'`);
          return { sent: true, channel: 'whatsapp', reason: null, unavailable: false, refused: false };
        }
        if (r.kind === 'refused') {
          await db.execute(sql`update wa_otp_sends set status = 'refused', error_code = ${r.code} where idem_key = ${key}`);
          return refused(r.reason.slice(0, 60));
        }
        return ambiguous(`wa_ambiguous:${r.reason}`.slice(0, 60));
      });
    } catch (e) {
      log.warn({ msg: 'otp center send failed', tenant: tenant.slug, err: e instanceof Error ? e.message.split('\n')[0] : String(e) });
      // before the Meta call nothing went out (the fallback is safe); after it, it may have
      return called ? ambiguous('wa_error') : refused('wa_error');
    }
  }
}
