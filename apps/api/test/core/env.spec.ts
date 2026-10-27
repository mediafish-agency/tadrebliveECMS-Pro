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

describe('env: Phase 5 keys (media storage, the Graph API)', () => {
  const SPACES = {
    MEDIA_STORAGE: 'spaces', MEDIA_S3_ENDPOINT: 'https://fra1.digitaloceanspaces.com', MEDIA_S3_REGION: 'fra1', MEDIA_S3_BUCKET: 'ecms-media',
    MEDIA_S3_KEY: 'DO00ABCDEFGH', MEDIA_S3_SECRET: 'secret', MEDIA_CDN_BASE: 'https://ecms-media.fra1.cdn.digitaloceanspaces.com',
  };

  it('boots with none of them: local storage, the pinned Graph version', () => {
    const e = parseEnv(BASE);
    expect(e).toMatchObject({ MEDIA_STORAGE: 'local', WA_GRAPH_URL: 'https://graph.facebook.com', WA_GRAPH_VERSION: 'v26.0' });
    expect(e.MEDIA_CDN_BASE).toBeUndefined();
    expect(e.PRIVATE_MEDIA_DIR).toBeUndefined();
  });

  it('spaces needs every bucket key and the CDN; a key never without its secret', () => {
    expect(issues(SPACES)).toEqual([]);
    expect(issues({ MEDIA_STORAGE: 'spaces' })).toEqual(['MEDIA_S3_ENDPOINT', 'MEDIA_S3_REGION', 'MEDIA_S3_BUCKET', 'MEDIA_S3_KEY', 'MEDIA_S3_SECRET', 'MEDIA_CDN_BASE']);
    expect(issues({ ...SPACES, MEDIA_CDN_BASE: '' })).toEqual(['MEDIA_CDN_BASE']);
    // the keys may be written before the flip (media-setup.sh): local storage still boots
    expect(issues({ ...SPACES, MEDIA_STORAGE: 'local' })).toEqual([]);
    expect(issues({ MEDIA_S3_KEY: 'k' })).toEqual(['MEDIA_S3_SECRET']);
    expect(issues({ MEDIA_S3_SECRET: 's' })).toEqual(['MEDIA_S3_KEY']);
    expect(issues({ MEDIA_STORAGE: 's3' })).toEqual(['MEDIA_STORAGE']);
    expect(issues({ MEDIA_S3_ENDPOINT: 'https://x/path' })).toEqual(['MEDIA_S3_ENDPOINT']);
    expect(issues({ MEDIA_S3_BUCKET: 'Bad_Bucket' })).toEqual(['MEDIA_S3_BUCKET']);
  });

  it('MEDIA_S3_PREFIX: a plain folder; MEDIA_CDN_BASE carries it as its path (and has no path without it)', () => {
    const shared = { ...SPACES, MEDIA_S3_BUCKET: 'ecms-backups', MEDIA_S3_PREFIX: 'ecms/media', MEDIA_CDN_BASE: 'https://ecms-backups.fra1.cdn.digitaloceanspaces.com/ecms/media' };
    expect(issues(shared)).toEqual([]);
    expect(parseEnv({ ...BASE, ...shared }).MEDIA_S3_PREFIX).toBe('ecms/media');
    expect(issues({ ...shared, MEDIA_CDN_BASE: `${shared.MEDIA_CDN_BASE}/` })).toEqual([]);
    expect(issues({ ...shared, NODE_ENV: 'production' })).toEqual([]);
    expect(parseEnv({ ...BASE, ...SPACES, MEDIA_S3_PREFIX: '' }).MEDIA_S3_PREFIX).toBeUndefined();
    for (const bad of ['/ecms/media', 'ecms/media/', 'ecms//media', 'ecms/../media', 'ecms/./media', '..', 'Ecms/Media', 'ecms media', 'ecms/me"dia', 'ecms\\media', 'ecms/{media}', `${'a'.repeat(101)}`]) {
      expect(issues({ ...shared, MEDIA_S3_PREFIX: bad }), bad).toContain('MEDIA_S3_PREFIX');
    }
    expect(issues({ ...shared, MEDIA_S3_PREFIX: 'a'.repeat(100), MEDIA_CDN_BASE: `https://cdn.example/${'a'.repeat(100)}` })).toEqual([]);
    // the base's path must be the prefix: the CDN serves a key at its own path
    expect(issues({ ...shared, MEDIA_CDN_BASE: 'https://ecms-backups.fra1.cdn.digitaloceanspaces.com' })).toEqual(['MEDIA_CDN_BASE']);
    expect(issues({ ...shared, MEDIA_CDN_BASE: 'https://ecms-backups.fra1.cdn.digitaloceanspaces.com/ecms' })).toEqual(['MEDIA_CDN_BASE']);
    expect(issues({ ...shared, MEDIA_CDN_BASE: 'https://ecms-backups.fra1.cdn.digitaloceanspaces.com/ecms/media/files' })).toEqual(['MEDIA_CDN_BASE']);
    expect(issues({ ...SPACES, MEDIA_CDN_BASE: 'https://ecms-media.fra1.cdn.digitaloceanspaces.com/ecms/media' })).toEqual(['MEDIA_CDN_BASE']);
    for (const bad of ['https://cdn.example/ecms/../media', 'https://cdn.example/ecms//media', 'https://cdn.example/ecms/media?x=1', 'https://cdn.example/ecms/media#x', 'https://cdn.example/Ecms/media', 'https://cdn.example/ecms/me dia']) {
      expect(issues({ ...shared, MEDIA_CDN_BASE: bad }), bad).toContain('MEDIA_CDN_BASE');
    }
    // the keys may be written before the flip with local storage: the same checks apply
    expect(issues({ ...shared, MEDIA_STORAGE: 'local', MEDIA_CDN_BASE: 'https://cdn.example' })).toEqual(['MEDIA_CDN_BASE']);
  });

  it('https in production for the bucket, the CDN and the Graph API; a version like v26.0', () => {
    const prod = { NODE_ENV: 'production' };
    expect(issues({ ...prod, ...SPACES })).toEqual([]);
    expect(issues({ ...prod, ...SPACES, MEDIA_S3_ENDPOINT: 'http://127.0.0.1:3560', MEDIA_CDN_BASE: 'http://127.0.0.1:3561' })).toEqual(['MEDIA_S3_ENDPOINT', 'MEDIA_CDN_BASE']);
    expect(issues({ ...prod, WA_GRAPH_URL: 'http://127.0.0.1:3570' })).toEqual(['WA_GRAPH_URL']);
    expect(issues({ WA_GRAPH_URL: 'http://127.0.0.1:3570' })).toEqual([]); // the fake Graph in development / tests
    expect(issues({ WA_GRAPH_VERSION: '26' })).toEqual(['WA_GRAPH_VERSION']);
  });

  it('the private media root is never FILES_DIR, inside it, or around it', () => {
    expect(issues({ DATA_DIR: '/var/lib/ecms', FILES_DIR: '/var/lib/ecms/files' })).toEqual([]);
    expect(issues({ FILES_DIR: '/srv/files', PRIVATE_MEDIA_DIR: '/srv/files/private' })).toEqual(['PRIVATE_MEDIA_DIR']);
    expect(issues({ FILES_DIR: '/srv/files', PRIVATE_MEDIA_DIR: '/srv/files' })).toEqual(['PRIVATE_MEDIA_DIR']);
    expect(issues({ FILES_DIR: '/srv/private/files', PRIVATE_MEDIA_DIR: '/srv/private' })).toEqual(['PRIVATE_MEDIA_DIR']);
    expect(issues({ FILES_DIR: '/srv/files', PRIVATE_MEDIA_DIR: '/srv/files-private' })).toEqual([]);
    // the default private root and the default safety dumps (DATA_DIR/…) both land inside FILES_DIR
    expect(issues({ DATA_DIR: '/srv/files', FILES_DIR: '/srv/files' })).toEqual(['PRIVATE_MEDIA_DIR', 'WIPE_DUMP_DIR']);
  });

  it('the wiped centers\' safety dumps are never in FILES_DIR or the private media root (center-wipe.ts)', () => {
    const base = { DATA_DIR: '/var/lib/ecms', FILES_DIR: '/var/lib/ecms/files' };
    expect(issues({ ...base, WIPE_DUMP_DIR: '/var/lib/ecms/safety-dumps' })).toEqual([]);
    expect(issues({ ...base, WIPE_DUMP_DIR: '/var/lib/ecms/files/dumps' })).toEqual(['WIPE_DUMP_DIR']);
    expect(issues({ ...base, WIPE_DUMP_DIR: '/var/lib/ecms/files' })).toEqual(['WIPE_DUMP_DIR']);
    expect(issues({ ...base, WIPE_DUMP_DIR: '/var/lib/ecms/private-media/dumps' })).toEqual(['WIPE_DUMP_DIR']);
    expect(issues({ ...base, WIPE_DUMP_DIR: '/var/lib' })).toEqual(['WIPE_DUMP_DIR']);
    expect(issues({ WIPE_PG_BIN_DIR: 'bin' })).toEqual(['WIPE_PG_BIN_DIR']);
    expect(issues({ WIPE_PG_BIN_DIR: '/usr/lib/postgresql/18/bin' })).toEqual([]);
  });
});

describe('env: Phase 8 keys (the «ECMS Pro» app)', () => {
  it('boots with none of them: Google\'s FCM base, no dev origins, no review account', () => {
    const e = parseEnv(BASE);
    expect(e.FCM_API_BASE).toBe('https://fcm.googleapis.com');
    expect(e.GOOGLE_TOKEN_URL).toBeUndefined();
    expect(e.MOBILE_DEV_ORIGINS).toBeUndefined();
    expect(e.APP_REVIEW_TENANT).toBeUndefined();
  });

  it('MOBILE_DEV_ORIGINS: origins only, development only', () => {
    expect(issues({ MOBILE_DEV_ORIGINS: 'http://localhost:4377, http://127.0.0.1:4377' })).toEqual([]);
    expect(issues({ MOBILE_DEV_ORIGINS: 'http://localhost:4377/app' })).toEqual(['MOBILE_DEV_ORIGINS']);
    expect(issues({ MOBILE_DEV_ORIGINS: 'capacitor://localhost' })).toEqual(['MOBILE_DEV_ORIGINS']);
    expect(issues({ NODE_ENV: 'production', MOBILE_DEV_ORIGINS: 'http://localhost:4377' })).toEqual(['MOBILE_DEV_ORIGINS']);
  });

  it('FCM and the token endpoint: https in production (a fake over http in development)', () => {
    expect(issues({ FCM_API_BASE: 'http://127.0.0.1:3599', GOOGLE_TOKEN_URL: 'http://127.0.0.1:3599/token' })).toEqual([]);
    expect(issues({ NODE_ENV: 'production', FCM_API_BASE: 'http://127.0.0.1:3599' })).toEqual(['FCM_API_BASE']);
    expect(issues({ NODE_ENV: 'production', GOOGLE_TOKEN_URL: 'http://127.0.0.1:3599/token' })).toEqual(['GOOGLE_TOKEN_URL']);
  });

  it('the App Review account: all three or none; a slug, an Egyptian mobile in E.164, 6 digits that are not a run or a repeat', () => {
    const ok = { APP_REVIEW_TENANT: 'review-center', APP_REVIEW_PHONE: '+201000000123', APP_REVIEW_CODE: '480913' };
    expect(issues(ok)).toEqual([]);
    expect(issues({ NODE_ENV: 'production', ...ok })).toEqual([]);
    expect(issues({ APP_REVIEW_TENANT: 'review-center' }).sort()).toEqual(['APP_REVIEW_CODE', 'APP_REVIEW_PHONE']);
    expect(issues({ ...ok, APP_REVIEW_CODE: '111111' })).toEqual(['APP_REVIEW_CODE']);
    expect(issues({ ...ok, APP_REVIEW_CODE: '123456' })).toEqual(['APP_REVIEW_CODE']);
    expect(issues({ ...ok, APP_REVIEW_PHONE: '01000000123' })).toEqual(['APP_REVIEW_PHONE']);
    expect(issues({ ...ok, APP_REVIEW_TENANT: 'Review' })).toEqual(['APP_REVIEW_TENANT']);
  });
});
