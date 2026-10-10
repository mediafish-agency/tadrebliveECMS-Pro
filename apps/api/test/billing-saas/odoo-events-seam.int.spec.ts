/**
 * The p2-0 seam of Odoo's billing doorbell (docs/ODOO-ECMS-API.md §11), through the production middleware and global
 * guards (TenancyModule, AuthModule) on an ephemeral port — the pattern every billing HTTP spec copies:
 *  - the app is created with `{ rawBody: true }` (main.ts sets it; there is no shared app factory) and configureApp()'s
 *    JSON parser keeps the exact bytes as `req.rawBody`;
 *  - POST /api/public/billing/odoo-events is public on ANY host (127.0.0.1 with a port, the platform host, a center
 *    host that does not exist) without a tenant lookup or a token.
 * Until B1 the skeleton answers 501 `not_implemented` with the raw body's length; B1 replaces these expectations with
 * the real ones (204, 401 invalid_signature, …) and keeps the any-host and raw-body cases.
 */
import '../core/test-env.js';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API, ODOO_CALLBACK_HEADERS } from '@ecms/shared';
import { AuthModule } from '../../src/auth/auth.module.js';
import { SaasBillingModule } from '../../src/commerce/billing/billing.module.js';
import { configureApp } from '../../src/core/http/app-setup.js';
import { TenancyModule } from '../../src/core/tenancy/tenancy.module.js';
import { signOdooCallback } from '../fakes/fake-odoo-server.js';

/** The worked example of §11 (198 bytes). */
const BODY = '{"event_id":"0b6f8f0e-5c3a-4d0e-9d6b-3f1c2a7e9b10","type":"invoice.paid","occurred_at":"2026-10-08T10:15:30Z","environment":"test","data":{"ecms_invoice_ref":"7d0f1c9a-3b0e-4c38-9a51-2f7a1c0e5b11"}}';

describe('the Odoo doorbell seam (p2-0)', () => {
  let app: NestExpressApplication;
  let port = 0;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [TenancyModule, AuthModule, SaasBillingModule] }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true, logger: false }));
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;
  });

  afterAll(async () => {
    await app?.close();
  });

  const post = (host: string, body: string) =>
    new Promise<{ status: number; body: { code?: string; details?: { received?: number | null } } }>((resolve, reject) => {
      const ts = '1791454530';
      const req = httpRequest({
        host: '127.0.0.1', port, method: 'POST', path: API.saas.odooEvents,
        headers: {
          host, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body),
          [ODOO_CALLBACK_HEADERS.eventId]: '0b6f8f0e-5c3a-4d0e-9d6b-3f1c2a7e9b10', [ODOO_CALLBACK_HEADERS.timestamp]: ts,
          [ODOO_CALLBACK_HEADERS.signature]: signOdooCallback('test-callback-secret', ts, body),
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

  it('answers on any host without a token or a tenant lookup, with the exact raw bytes available', async () => {
    for (const host of [`127.0.0.1:${port}`, 'ecms.localhost', 'nowhere.ecms.localhost', 'center.example.com']) {
      const r = await post(host, BODY);
      expect(r.status, host).toBe(501);
      expect(r.body.code, host).toBe('not_implemented');
      expect(r.body.details?.received, host).toBe(198);
    }
  });

  it('the raw body is the bytes sent, not a re-serialization (spacing and key order kept)', async () => {
    const spaced = BODY.replace('{"event_id"', '{ "event_id"');
    const r = await post('ecms.localhost', spaced);
    expect(r.body.details?.received).toBe(Buffer.byteLength(spaced));
  });
});
