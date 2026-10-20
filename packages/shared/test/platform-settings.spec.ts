/**
 * platform_settings (docs/SAAS-DESIGN.md §2.1): ecms_site_ro can read the table, so no zod schema may describe a
 * secret (CI check), and the default rows (also written by platform migration 0002) must parse with their schemas.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  DEFAULT_PLATFORM_SETTINGS, EDITABLE_PLATFORM_SETTING_KEYS, PLATFORM_SECRET_KEYS, PLATFORM_SETTINGS_SCHEMAS, PLATFORM_SETTING_KEYS,
  parsePlatformSetting,
} from '../src/platform-settings.js';

/** A key that names a secret (or something derived from one). */
const SECRET_LIKE = /secret|token|passw|pwd|api[_-]?key|private|credential|sealed|hash|salt|pepper|cookie|session|bearer|signing|otp_?code/i;
/** A vendor's name is not a secret: «tik-TOK-ENabled» (Phase 7's TikTok fields) would match `token` otherwise. */
const secretLike = (key: string): boolean => SECRET_LIKE.test(key.replace(/tiktok/gi, ''));

/** Every object key reachable in a zod schema (objects, arrays, unions, optionals, records' values…). */
function schemaKeys(schema: z.ZodType, path = '', out: string[] = []): string[] {
  const def = (schema as unknown as { _zod: { def: Record<string, unknown> & { type: string } } })._zod.def;
  switch (def.type) {
    case 'object':
      for (const [k, v] of Object.entries(def['shape'] as Record<string, z.ZodType>)) {
        out.push(path ? `${path}.${k}` : k);
        schemaKeys(v, path ? `${path}.${k}` : k, out);
      }
      break;
    case 'array': schemaKeys(def['element'] as z.ZodType, `${path}[]`, out); break;
    case 'optional': case 'nullable': case 'default': case 'readonly': case 'nonoptional': case 'catch':
      schemaKeys(def['innerType'] as z.ZodType, path, out); break;
    case 'pipe': schemaKeys(def['in'] as z.ZodType, path, out); schemaKeys(def['out'] as z.ZodType, path, out); break;
    case 'union': for (const o of def['options'] as z.ZodType[]) schemaKeys(o, path, out); break;
    case 'record': schemaKeys(def['valueType'] as z.ZodType, `${path}{}`, out); break;
    default: break;
  }
  return out;
}

describe('platform_settings schemas', () => {
  it('contain no secret-like key (ecms_site_ro can SELECT platform_settings)', () => {
    for (const key of PLATFORM_SETTING_KEYS) {
      expect(secretLike(key), key).toBe(false);
      for (const path of schemaKeys(PLATFORM_SETTINGS_SCHEMAS[key])) {
        expect(secretLike(path.split('.').at(-1) ?? ''), `${key}.${path}`).toBe(false);
      }
    }
    // the walker really walks (a regression here would make the check above vacuous)
    expect(schemaKeys(PLATFORM_SETTINGS_SCHEMAS.otp)).toEqual(expect.arrayContaining(['budgets', 'budgets.signup', 'smsTemplate.ar']));
  });

  it('keep secrets out: no platform_secrets key is a settings key', () => {
    for (const k of PLATFORM_SECRET_KEYS) {
      expect(PLATFORM_SETTING_KEYS as readonly string[]).not.toContain(k);
      expect(PLATFORM_SETTING_KEYS as readonly string[]).not.toContain(k.split('.')[0]);
    }
    expect(SECRET_LIKE.test('ga4.api_secret')).toBe(true); // the pattern catches the real secret names
    expect(SECRET_LIKE.test('meta.capi_token')).toBe(true);
    expect(secretLike('tiktok.events_token')).toBe(true);
    expect(secretLike('tiktokToken')).toBe(true);
    expect(secretLike('tiktokEnabled')).toBe(false);
  });

  it('every default parses with its key\'s schema', () => {
    expect([...EDITABLE_PLATFORM_SETTING_KEYS].sort()).toEqual(Object.keys(DEFAULT_PLATFORM_SETTINGS).sort());
    for (const key of EDITABLE_PLATFORM_SETTING_KEYS) {
      expect(parsePlatformSetting(key, DEFAULT_PLATFORM_SETTINGS[key as keyof typeof DEFAULT_PLATFORM_SETTINGS]), key).not.toBeNull();
    }
    expect(DEFAULT_PLATFORM_SETTINGS.signup.mode).toBe('off');
    expect(DEFAULT_PLATFORM_SETTINGS.enforcement).toBe('off');
    expect(DEFAULT_PLATFORM_SETTINGS.billing).toEqual({ enabled: false, testTenantIds: [], mode: 'invoice' });
  });

  it('billing.mode (cart payments, C0): a stored Phase 2 row without it reads as `invoice`; only invoice / cart', () => {
    expect(parsePlatformSetting('billing', { enabled: true, testTenantIds: [3] })).toEqual({ enabled: true, testTenantIds: [3], mode: 'invoice' });
    expect(parsePlatformSetting('billing', { enabled: true, testTenantIds: [], mode: 'cart' })?.mode).toBe('cart');
    expect(parsePlatformSetting('billing', { enabled: true, testTenantIds: [], mode: 'orders' })).toBeNull();
  });

  it('founding_cutoff is the timestamp to_jsonb(now()) writes', () => {
    expect(parsePlatformSetting('founding_cutoff', '2026-10-08T19:21:29.525545+03:00')).toBe('2026-10-08T19:21:29.525545+03:00');
    expect(parsePlatformSetting('founding_cutoff', 'yesterday')).toBeNull();
  });

  it('the OTP SMS template must carry {{code}}', () => {
    const otp = DEFAULT_PLATFORM_SETTINGS.otp;
    expect(parsePlatformSetting('otp', { ...otp, smsTemplate: { ...otp.smsTemplate, ar: 'رمز التحقق الخاص بك جاهز' } })).toBeNull();
    expect(otp.smsTemplate.ar).toContain('{{code}}');
    expect(otp.smsTemplate.en).toContain('{{code}}');
  });

  it('refuses invalid values', () => {
    expect(parsePlatformSetting('signup', { mode: 'open', hourlyCap: 5, dailyCap: 25 })).toBeNull();
    expect(parsePlatformSetting('enforcement', 'maybe')).toBeNull();
    expect(parsePlatformSetting('billing', { enabled: true, testTenantIds: [0] })).toBeNull();
    expect(parsePlatformSetting('analytics', { ga4Id: 'UA-1', pixelId: null, ga4Enabled: true, metaEnabled: false })).toBeNull();
  });
});
