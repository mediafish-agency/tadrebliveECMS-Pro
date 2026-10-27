/**
 * Integration harness of the billing specs (B1): a throw-away platform DB (test/platform/platform-test-db.ts), the
 * fake Odoo IN PROCESS (test/fakes/fake-odoo-server.ts: control it through `odoo.fake`), and a real Nest HTTP server
 * created with `{ rawBody: true }` (main.ts sets it; there is no shared app factory) with the production middleware
 * and global guards plus SaasBillingModule — whose doorbell the fake's callbacks reach on 127.0.0.1:<port>.
 *
 * B3's SubscriptionPaymentSink: `sink` overrides SUBSCRIPTION_PAYMENT_SINK. It records every call and hands it to B3's
 * real sink (LifecyclePaymentSink, `sink.delegate`) — so the money specs run the real lifecycle (state, monotonic period,
 * events, access) and can still count the calls; without a delegate it does the least the lifecycle would (state
 * `active`, `current_period_end = greatest(…, periodEnd)`, price / period).
 *
 * Centers come in two kinds: `center()` = platform rows only (a tenant, its subscription) for the service-level money
 * specs; `provisionCenter()` = a real center database with its owner (the HTTP specs of the owner endpoints).
 * Import this module FIRST in a spec.
 */
import { TEST_PLATFORM_DB, createTestPlatformDb, dropTestPlatformDb } from '../platform/platform-test-db.js';
import { randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { eq, sql } from 'drizzle-orm';
import type { SubscriptionState } from '@ecms/shared';

process.env.ECMS_SECRET_KEY ??= randomBytes(32).toString('base64');
process.env.ODOO_API_URL ??= 'http://127.0.0.1:9/ecms/api/v1';
process.env.ECMS_INSTANCE_ID ??= 'test-b1';
process.env.ODOO_ENV ??= 'test';
process.env.DEV_WEB_PORT ??= '4321';

const { AuthModule } = await import('../../src/auth/auth.module.js');
const { hashPassword } = await import('../../src/auth/password.js');
const { TokenService } = await import('../../src/auth/token.service.js');
const { CommerceModule } = await import('../../src/commerce/commerce.module.js');
const { LifecyclePaymentSink } = await import('../../src/commerce/lifecycle/payment-sink.js');
const { SaasBillingModule } = await import('../../src/commerce/billing/billing.module.js');
const { SUBSCRIPTION_PAYMENT_SINK } = await import('../../src/commerce/billing/contracts.js');
const { saveOdooCredentials } = await import('../../src/commerce/odoo/credentials.js');
const { OdooService, setOdooClientOptionsForTests } = await import('../../src/commerce/odoo/odoo.service.js');
const { putSetting } = await import('../../src/commerce/settings/platform-settings.js');
const { configureApp } = await import('../../src/core/http/app-setup.js');
const { TenancyModule } = await import('../../src/core/tenancy/tenancy.module.js');
const { platformDb, platformPool } = await import('../../src/db/platform-db.js');
const { platformAdmins, saasPlanPrices, saasSubscriptions, tenants } = await import('../../src/db/platform.schema.js');
const { tenantPools } = await import('../../src/db/tenant-pools.js');
const { PlatformModule } = await import('../../src/platform/platform.module.js');
const { PlatformConsoleModule } = await import('../../src/platform/console.module.js');
const { TenantsService } = await import('../../src/platform/tenants.service.js');
const { withClient } = await import('../../src/db/platform-db.js');
const { RegistryModule } = await import('../../src/registry/registry.module.js');
const { FakeOdoo, startFakeOdooServer } = await import('../fakes/fake-odoo-server.js');
const defaultEnv = () => FakeOdoo.defaultEnv();
type PaidFacts = import('../../src/commerce/billing/contracts.js').PaidInvoiceFacts;
type VoidedFacts = import('../../src/commerce/billing/contracts.js').VoidedInvoiceFacts;
type Sink = import('../../src/commerce/billing/contracts.js').SubscriptionPaymentSink;

export { TEST_PLATFORM_DB };
export const PLATFORM = 'ecms.localhost';
export const centerHost = (slug: string): string => `${slug}.ecms.localhost`;
export const PUBLIC_KEY = `pk_ecms_${'cd34'.repeat(8)}`;
export const CLIENT_SECRET = 'fake-odoo-client-secret-0123456789abcdef';
export const CALLBACK_SECRET = 'b1-callback-secret-0123456789abcdef0123456789abcdef0123456789ab';

/** The recording sink in front of B3's SubscriptionPaymentSink (see the file comment). */
export class StubSink implements Sink {
  paid: PaidFacts[] = [];
  voided: VoidedFacts[] = [];
  /** throw from onInvoicePaid (a lifecycle failure must roll the payment back) */
  failNext = false;
  /** B3's real sink: every call goes on to it (set by the harness at boot) */
  delegate: Sink | null = null;

  async onInvoicePaid(f: PaidFacts, tx: Parameters<Sink['onInvoicePaid']>[1]): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('stub sink failure');
    }
    if (this.delegate) {
      await this.delegate.onInvoicePaid(f, tx);
      this.paid.push(f);
      return;
    }
    this.paid.push(f);
    await tx.execute(sql`update subscriptions set state = 'active', price_id = ${f.priceId}, period = ${f.period},
      current_period_start = coalesce(current_period_start, ${f.periodStart}::date),
      current_period_end = greatest(coalesce(current_period_end, ${f.periodEnd}::date), ${f.periodEnd}::date), version = version + 1, updated_at = now()
      where id = ${f.subscriptionId}`);
  }

  async onInvoiceVoided(f: VoidedFacts, tx: Parameters<Sink['onInvoiceVoided']>[1]): Promise<void> {
    if (this.delegate) await this.delegate.onInvoiceVoided(f, tx);
    this.voided.push(f);
  }

  reset(): void {
    this.paid = [];
    this.voided = [];
    this.failNext = false;
  }
}

export interface Res<T = unknown> {
  status: number;
  body: T;
  headers: Record<string, string | string[] | undefined>;
}

export interface CallOpts {
  host?: string;
  body?: unknown;
  /** exact bytes (the doorbell) */
  raw?: string | Buffer;
  token?: string | null;
  headers?: Record<string, string>;
}

let ipSeq = 0;
const freshIp = (): string => {
  ipSeq++;
  return `198.19.${(ipSeq >> 8) & 255}.${ipSeq & 255}`;
};

let seq = 0;
/** A unique slug of this run (center databases are named after it). */
export const runSlug = (tag: string): string => `b1${tag}${Date.now().toString(36)}${++seq}`.slice(0, 31);

export interface HarnessOptions {
  /** called on the configured app before it listens (cart payments' PCI spec: a spy after the body parsers) */
  beforeListen?: (app: NestExpressApplication) => void;
  /** more modules (center-wipe's delete spec: TenantWipeModule) */
  imports?: unknown[];
}

export async function startBillingHarness(opts: HarnessOptions = {}) {
  const up = await createTestPlatformDb();
  const odoo = await startFakeOdooServer(0);
  const sink = new StubSink();
  const tokens = new TokenService(new JwtService({ secret: process.env['JWT_SECRET'] }));
  let app: NestExpressApplication | null = null;
  let port = 0;
  const boot = async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [TenancyModule, AuthModule, PlatformModule, RegistryModule, CommerceModule, PlatformConsoleModule, SaasBillingModule, ...((opts.imports ?? []) as never[])],
    }).overrideProvider(SUBSCRIPTION_PAYMENT_SINK).useValue(sink).compile();
    sink.delegate = moduleRef.get(LifecyclePaymentSink, { strict: false });
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true, logger: ['error'] }));
    opts.beforeListen?.(app);
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;
  };

  const doorbellUrl = () => `http://127.0.0.1:${port}/api/public/billing/odoo-events`;

  /**
   * The fake's settings back to their defaults (faults, flags, callback delivery, the call log), wired to this app
   * (callbacks signed with CALLBACK_SECRET). Its BOOKS stay — partners, products, invoices, idempotency keys,
   * events — like a real Odoo between two requests (a full reset would forget what ECMS synced).
   */
  const resetOdoo = () => {
    const f = odoo.fake;
    f.env = { ...f.env, ...defaultEnv(), callbackUrl: doorbellUrl(), callbackSecret: CALLBACK_SECRET };
    f.faults = [];
    f.calls = [];
    f.callbackSettings = { duplicate: false, reorder: false, badSignature: false, delayMs: 0, hold: false };
    f.callbackAttempts = [];
    f.notifications = [];
  };

  if (up) {
    await boot();
    setOdooClientOptionsForTests({ url: odoo.url, readTimeoutMs: 3_000, writeTimeoutMs: 3_000 });
    await saveOdooCredentials({ publicKey: PUBLIC_KEY, secret: CLIENT_SECRET, callbackSecret: CALLBACK_SECRET }, platformDb());
    resetOdoo();
  }

  const call = <T>(method: string, path: string, o: CallOpts = {}): Promise<Res<T>> => {
    const payload = o.raw !== undefined ? o.raw : o.body === undefined ? undefined : JSON.stringify(o.body);
    const headers: Record<string, string> = { host: o.host ?? PLATFORM, 'accept-language': 'ar', 'x-forwarded-for': freshIp(), ...(o.headers ?? {}) };
    if (payload !== undefined) {
      headers['content-type'] ??= 'application/json';
      headers['content-length'] = String(Buffer.byteLength(payload));
    }
    if (o.token) headers['authorization'] = `Bearer ${o.token}`;
    return new Promise((resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port, method, path, headers }, (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => (data += c));
        res.on('end', () => {
          let body: unknown = data;
          try {
            body = data ? JSON.parse(data) : null;
          } catch {
            /* not JSON */
          }
          resolve({ status: res.statusCode ?? 0, body: body as T, headers: res.headers });
        });
      });
      req.on('error', reject);
      if (payload !== undefined) req.write(payload);
      req.end();
    });
  };

  let admin: { id: number; token: string } | null = null;
  let priceIds: { month: number; year: number } | null = null;

  /** The standard plan's prices (1140 / 11400 VAT included), once. */
  const prices = async () => {
    if (priceIds) return priceIds;
    const [plan] = await platformDb().execute(sql`select id from plans where code = 'standard'`).then((r) => r.rows as { id: number }[]);
    const [m] = await platformDb().insert(saasPlanPrices).values({ planId: plan!.id, period: 'month', amountGross: 1140 }).returning();
    const [y] = await platformDb().insert(saasPlanPrices).values({ planId: plan!.id, period: 'year', amountGross: 11400 }).returning();
    priceIds = { month: m!.id, year: y!.id };
    return priceIds;
  };

  return {
    up,
    odoo,
    sink,
    tokens,
    get app() {
      return app!;
    },
    get port() {
      return port;
    },
    doorbellUrl,
    resetOdoo,
    call,
    prices,
    /** Billing on + a fresh healthy ping recorded (the checkout's billing_not_ready clears). */
    async enableBilling(testTenantIds: number[] = []) {
      await putSetting('billing', { enabled: true, testTenantIds }, platformDb());
      const p = await app!.get(OdooService).ping();
      if (!p.ok || !p.billingReady) throw new Error(`ping not ready: ${p.error}`);
    },
    async adminToken() {
      if (!admin) {
        const [a] = await platformDb().insert(platformAdmins).values({
          email: `b1-${Date.now().toString(36)}@test.local`, name: 'B1 admin', passwordHash: await hashPassword('Platform-pw-123'),
        }).returning();
        admin = { id: a!.id, token: await tokens.signAccess(a!.id, 0, 'platform') };
      }
      return admin;
    },
    centerToken: (tenantId: number, userId: number) => tokens.signAccess(userId, 0, `t:${tenantId}`),
    /**
     * A center as platform rows only (no database): a tenant and its subscription (standard, invoice) in `state`.
     * Enough for the services; not for the HTTP routes of a center host.
     */
    async center(o: { state?: SubscriptionState; free?: boolean; trialEndsAt?: string | null; currentPeriodEnd?: string | null; phone?: string } = {}) {
      const slug = runSlug('c');
      const [t] = await platformDb().insert(tenants).values({
        slug, nameAr: `مركز ${slug}`, nameEn: `Center ${slug}`, status: 'active', dbName: `ecms_t_none_${slug}`, ownerName: 'مالك', ownerPhone: o.phone ?? '01022211100',
      }).returning();
      const planCode = o.free ? 'founding' : 'standard';
      const [plan] = await platformDb().execute(sql`select id from plans where code = ${planCode}`).then((r) => r.rows as { id: number }[]);
      const [s] = await platformDb().insert(saasSubscriptions).values({
        tenantId: t!.id, planId: plan!.id, billingMode: o.free ? 'free' : 'invoice', state: o.state ?? (o.free ? 'active' : 'trialing'),
        trialEndsAt: o.free ? null : o.trialEndsAt === undefined ? null : o.trialEndsAt, currentPeriodEnd: o.currentPeriodEnd ?? null,
        currentPeriodStart: o.currentPeriodEnd ? '2026-01-01' : null,
      }).returning();
      return { tenantId: t!.id, slug, subscriptionId: s!.id };
    },
    /**
     * A real center (its database and owner): the owner's user id and a token for the center host. Phase 10: a new
     * center's trial is on the Learning plan; these specs keep the Basic plan (`standard`, 1140 / 11400: one v1.3-style
     * plan line) unless `planCode` says otherwise.
     */
    async provisionCenter(phone: string, planCode: string = 'standard') {
      const slug = runSlug('p');
      const created = await app!.get(TenantsService).create(
        { slug, nameAr: `مركز ${slug}`, nameEn: null, plan: undefined, ownerName: 'مالك المركز', ownerPhone: phone, ownerPassword: 'Owner-pw-2026', subscription: { planCode } },
        { wait: true },
      );
      const [t] = await platformDb().select().from(tenants).where(eq(tenants.id, created.tenantId));
      const ownerId = await withClient(t!.dbName, 'b1-test', async (c) => (await c.query<{ id: number }>('select id from users where is_owner')).rows[0]!.id);
      const staffId = await withClient(t!.dbName, 'b1-test', async (c) => (await c.query<{ id: number }>(
        `insert into users (name, login, phone, password_hash) values ('موظف', $1, $2, 'x') returning id`, [`0102${String(created.tenantId).padStart(7, '0')}`, `+20102${String(created.tenantId).padStart(7, '0')}`])).rows[0]!.id);
      const [s] = await platformDb().select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, created.tenantId));
      return {
        tenantId: created.tenantId, slug, host: centerHost(slug), subscriptionId: s!.id, ownerId,
        ownerToken: await tokens.signAccess(ownerId, 0, `t:${created.tenantId}`), staffToken: await tokens.signAccess(staffId, 0, `t:${created.tenantId}`),
      };
    },
    async subscriptionOf(id: number) {
      return (await platformDb().select().from(saasSubscriptions).where(eq(saasSubscriptions.id, id)))[0]!;
    },
    async restart() {
      await app?.close();
      await boot();
      odoo.fake.env.callbackUrl = doorbellUrl();
    },
    async dropAll() {
      setOdooClientOptionsForTests(null);
      await new Promise<void>((r) => odoo.server.close(() => r()));
      if (!up) return;
      const rows = await platformDb().select({ dbName: tenants.dbName }).from(tenants);
      for (const t of rows) {
        if (t.dbName.startsWith('ecms_t_none_')) continue;
        await tenantPools().evictNow(t.dbName).catch(() => undefined);
        const client = await platformPool().connect();
        try {
          await client.query(`DROP DATABASE IF EXISTS ${client.escapeIdentifier(t.dbName)} WITH (FORCE)`);
        } finally {
          client.release();
        }
      }
      await app?.close();
      await dropTestPlatformDb();
    },
  };
}

/** Poll until `fn` returns a truthy value (or fail after `ms`). */
export async function eventually<T>(fn: () => Promise<T | null | undefined | false>, ms = 20_000, every = 100): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, every));
  }
}

export type BillingHarness = Awaited<ReturnType<typeof startBillingHarness>>;
