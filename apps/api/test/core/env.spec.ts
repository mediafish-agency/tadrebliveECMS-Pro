/** config/env.ts: the sales & marketing keys and their cross-checks (docs/SAAS-DESIGN.md §8.5, correction 31). */
import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../src/config/env.js';

const BASE = { JWT_SECRET: 'x'.repeat(40) };
const KEY = Buffer.alloc(32, 7).toString('base64');
const issues = (src: Record<string, string>): string[] => {
  try {
    parseEnv({ ...BASE, ...src });
    return [];
  } catch (e) {
    return ((e as { issues?: { path: (string | number)[] }[] }).issues ?? []).map((i) => i.path.join('.'));
  }
};

describe('env: sales & marketing keys', () => {
  it('boots with none of them (existing deployments)', () => {
    const e = parseEnv(BASE);
    expect(e).toMatchObject({ SITE_PORT: 3001, SITE_CACHE_MB: 64, FILES_DIR: './.data/files', ODOO_ENV: 'test', OTP_DELIVERY: 'off', BILLING_KILL_SWITCH: false });
    expect(e.SITE_DATABASE_URL).toBeUndefined();
    expect(e.ODOO_API_URL).toBeUndefined();
  });

  it('requires ECMS_SECRET_KEY when OTP delivery, Odoo or the site process is on', () => {
    expect(issues({ OTP_DELIVERY: 'log' })).toEqual(['ECMS_SECRET_KEY']);
    expect(issues({ OTP_DELIVERY: 'log', ECMS_SECRET_KEY: KEY })).toEqual([]);
    expect(issues({ ODOO_API_URL: 'http://localhost:8018/ecms/api/v1', ECMS_INSTANCE_ID: 'dev-a' })).toEqual(['ECMS_SECRET_KEY']);
    expect(issues({ SITE_DATABASE_URL: 'postgres://ecms_site_ro:pw@localhost:5433/ecms_platform' })).toEqual(['ECMS_SECRET_KEY']);
    expect(issues({ SITE_DATABASE_URL: 'postgres://ecms_site_ro:pw@localhost:5433/ecms_platform', ECMS_SECRET_KEY: KEY })).toEqual([]);
  });

  it('refuses OTP codes in the production log, plain-http Odoo in production, and Odoo without an instance id', () => {
    const prod = { NODE_ENV: 'production', ECMS_SECRET_KEY: KEY };
    expect(issues({ ...prod, OTP_DELIVERY: 'log' })).toEqual(['OTP_DELIVERY']);
    expect(issues({ ...prod, ODOO_API_URL: 'http://odoo.example/ecms/api/v1', ECMS_INSTANCE_ID: 'prod' })).toEqual(['ODOO_API_URL']);
    expect(issues({ ...prod, ODOO_API_URL: 'https://odoo.example/ecms/api/v1', ECMS_INSTANCE_ID: 'prod', OTP_DELIVERY: 'odoo' })).toEqual([]);
    expect(issues({ ECMS_SECRET_KEY: KEY, ODOO_API_URL: 'https://odoo.example/ecms/api/v1' })).toEqual(['ECMS_INSTANCE_ID']);
    expect(issues({ ECMS_SECRET_KEY: KEY, OTP_DELIVERY: 'odoo' })).toEqual(['ODOO_API_URL']);
  });

  it('parses flags and validates shapes', () => {
    expect(parseEnv({ ...BASE, BILLING_KILL_SWITCH: 'true' }).BILLING_KILL_SWITCH).toBe(true);
    expect(parseEnv({ ...BASE, BILLING_KILL_SWITCH: '0' }).BILLING_KILL_SWITCH).toBe(false);
    expect(parseEnv({ ...BASE, BILLING_KILL_SWITCH: '' }).BILLING_KILL_SWITCH).toBe(false);
    expect(issues({ BILLING_KILL_SWITCH: 'maybe' })).toEqual(['BILLING_KILL_SWITCH']);
    expect(issues({ ODOO_ENV: 'staging' })).toEqual(['ODOO_ENV']);
    expect(issues({ ECMS_SECRET_KEY: KEY, OTP_DELIVERY: 'sms' })).toEqual(['OTP_DELIVERY']);
    expect(issues({ ECMS_SECRET_KEY: KEY, SITE_DATABASE_URL: 'mysql://x' })).toEqual(['SITE_DATABASE_URL']);
    expect(issues({ ECMS_SECRET_KEY: KEY, ODOO_API_URL: 'https://o/x', ECMS_INSTANCE_ID: 'Prod_1' })).toEqual(['ECMS_INSTANCE_ID']);
  });
});
