/**
 * Odoo's billing doorbell over HTTP (docs/ODOO-ECMS-API.md §11; p2-0's seam, B1's body), through the production
 * middleware and global guards (TenancyModule, AuthModule) on an ephemeral port — the pattern every billing HTTP spec
 * copies:
 *  - the app is created with `{ rawBody: true }` (main.ts sets it; there is no shared app factory) and configureApp()'s
 *    JSON parser keeps the exact bytes as `req.rawBody`: the HMAC is checked over THEM, never over a re-serialization;
 *  - POST /api/public/billing/odoo-events is public on ANY host (127.0.0.1 with a port, the platform host, a center
 *    host that does not exist, a foreign host) without a tenant lookup or a token;
 *  - 503 billing_unavailable while no callback secret is stored; 401 invalid_signature for a bad signature; 204 for a
 *    signed event (an unknown invoice is recorded, nothing pulled).
 */
import { createTestPlatformDb, dropTestPlatformDb } from '../platform/platform-test-db.js';
import { randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { API, ODOO_CALLBACK_HEADERS } from '@ecms/shared';
import { odooCallbackBody, signOdooCallback } from '../fakes/fake-odoo-server.js';

process.env.ECMS_SECRET_KEY ??= randomBytes(32).toString('base64');

const up = await createTestPlatformDb();
const { AuthModule } = await import('../../src/auth/auth.module.js');
const { SaasBillingModule } = await import('../../src/commerce/billing/billing.module.js');
const { writePlatformSecret } = await import('../../src/commerce/settings/secrets.js');
const { configureApp } = await import('../../src/core/http/app-setup.js');
const { TenancyModule } = await import('../../src/core/tenancy/tenancy.module.js');
const { platformDb } = await import('../../src/db/platform-db.js');
const { saasBillingEvents } = await import('../../src/db/platform.schema.js');

const SECRET = 'seam-callback-secret-0123456789abcdef0123456789abcdef0123456789';
const REF = '7d0f1c9a-3b0e-4c38-9a51-2f7a1c0e5b11';

describe.skipIf(!up)('the Odoo doorbell over HTTP: any host, raw body, HMAC', () => {
  let app: NestExpressApplication;
  let port = 0;
  let n = 0;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [TenancyModule, AuthModule, SaasBillingModule] }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true, logger: false }));
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;
  });

  afterAll(async () => {
    await app?.close();
    await dropTestPlatformDb();
  });

  /** A fresh event id, its compact body (exactly Odoo's bytes) and a current timestamp. */
  const event = () => {
    const id = `0b6f8f0e-5c3a-4d0e-9d6b-${String(++n).padStart(12, '0')}`;
    return { id, body: odooCallbackBody({ event_id: id, type: 'invoice.paid', occurred_at: '2026-10-08T10:15:30Z', environment: 'test', ecms_invoice_ref: REF }), ts: String(Math.floor(Date.now() / 1000)) };
  };

  const post = (host: string, body: string, h: { id: string; ts: string; sig: string }) =>
    new Promise<{ status: number; body: { code?: string } }>((resolve, reject) => {
      const req = httpRequest({
        host: '127.0.0.1', port, method: 'POST', path: API.saas.odooEvents,
        headers: {
          host, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body),
          [ODOO_CALLBACK_HEADERS.eventId]: h.id, [ODOO_CALLBACK_HEADERS.timestamp]: h.ts, [ODOO_CALLBACK_HEADERS.signature]: h.sig,
        },
      }, (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => (data += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data ? JSON.parse(data) : {} }));
      });
      req.on('error', reject);
      req.end(body);
    });

  const hosts = () => [`127.0.0.1:${port}`, 'ecms.localhost', 'nowhere.ecms.localhost', 'center.example.com'];

  it('503 billing_unavailable on any host while no callback secret is stored (Odoo retries; the poll covers it)', async () => {
    for (const host of hosts()) {
      const e = event();
      const r = await post(host, e.body, { id: e.id, ts: e.ts, sig: signOdooCallback(SECRET, e.ts, e.body) });
      expect(r.status, host).toBe(503);
      expect(r.body.code, host).toBe('billing_unavailable');
    }
  });

  it('204 on any host for a signed event, without a token or a tenant lookup', async () => {
    await writePlatformSecret('odoo.callback_secret', SECRET, platformDb());
    for (const host of hosts()) {
      const e = event();
      const r = await post(host, e.body, { id: e.id, ts: e.ts, sig: signOdooCallback(SECRET, e.ts, e.body) });
      expect(r.status, host).toBe(204);
      const [row] = await platformDb().select().from(saasBillingEvents).where(eq(saasBillingEvents.eventId, e.id));
      // not an invoice of this deployment: recorded, nothing pulled
      expect(row, host).toMatchObject({ source: 'callback', signatureOk: true, outcome: 'unknown_invoice', invoiceRef: REF });
    }
  });

  it('the HMAC covers the exact raw bytes: a re-spaced body only verifies when signed as sent', async () => {
    const e = event();
    const spaced = e.body.replace('{"event_id"', '{ "event_id"');
    const wrong = await post('ecms.localhost', spaced, { id: e.id, ts: e.ts, sig: signOdooCallback(SECRET, e.ts, e.body) });
    expect(wrong.status).toBe(401);
    expect(wrong.body.code).toBe('invalid_signature');
    const right = await post('ecms.localhost', spaced, { id: e.id, ts: e.ts, sig: signOdooCallback(SECRET, e.ts, spaced) });
    expect(right.status).toBe(204);
    // a wrong key, or a signature without the timestamp, is refused
    const f = event();
    expect((await post('ecms.localhost', f.body, { id: f.id, ts: f.ts, sig: signOdooCallback('another-secret-value', f.ts, f.body) })).status).toBe(401);
    expect((await post('ecms.localhost', f.body, { id: f.id, ts: f.ts, sig: 'v1=' })).status).toBe(401);
    // the header's event id must be the body's
    const g = event();
    const other = await post('ecms.localhost', g.body, { id: `${g.id.slice(0, -1)}9`, ts: g.ts, sig: signOdooCallback(SECRET, g.ts, g.body) });
    expect(other.status).toBe(400);
    expect(other.body.code).toBe('invalid_body');
  });
});
