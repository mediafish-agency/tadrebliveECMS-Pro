import { z } from 'zod';

/** An empty value in an env file (`KEY=`) counts as not set. */
const optionalText = z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().trim().optional());
/** true / false, 1 / 0, yes / no (any case); empty = the default. */
const flag = (fallback: boolean) => z.preprocess((v) => {
  if (typeof v !== 'string' || v.trim() === '') return undefined;
  const t = v.trim().toLowerCase();
  return t === 'true' || t === '1' || t === 'yes' ? true : t === 'false' || t === '0' || t === 'no' ? false : v;
}, z.boolean().default(fallback));

/** base64 of exactly 32 bytes (`openssl rand -base64 32`). */
export const isSecretKey = (v: string): boolean => /^[A-Za-z0-9+/_-]+={0,2}$/.test(v) && Buffer.from(v, 'base64').length === 32;

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3000),
  BIND: z.string().default('127.0.0.1'),
  PLATFORM_HOST: z.string().default('ecms.localhost'),
  TENANT_BASE_DOMAIN: z.string().default('ecms.localhost'),
  PUBLIC_IP: z.string().default('127.0.0.1'),
  /** development only: the port of the web dev server in links the API builds (receipt QR links, center URLs) */
  DEV_WEB_PORT: z.coerce.number().int().min(1).max(65535).default(4300),
  DB_HOST: z.string().default('localhost'),
  DB_PORT: z.coerce.number().default(5433),
  DB_USER: z.string().default('ecms_app'),
  DB_PASSWORD: z.string().default('ecms_dev_pw'),
  /** require = TLS (with DB_SSL_CA verification of the CA, hostname not checked) */
  DB_SSL: z.enum(['disable', 'require']).default('disable'),
  DB_SSL_CA: z.string().optional(),
  PLATFORM_DB: z.string().default('ecms_platform'),
  TENANT_DB_PREFIX: z.string().default('ecms_t_'),
  JWT_SECRET: z.string().min(32),
  TENANT_POOL_MAX: z.coerce.number().default(3),
  TENANT_POOLS_MAX: z.coerce.number().default(30),
  DATA_DIR: z.string().default('./.data'),
  IMPORT_DIR: z.string().default('./.data/imports'),
  /**
   * LMS integration (docs/LMS.md). ECMS_SECRET_KEY = base64 of 32 random bytes, the key that seals the centers' LMS
   * secrets (core/crypto/secret-box.ts). Optional: without it LMS settings cannot be saved (503
   * lms_server_key_missing) and the LMS worker skips every center; the rest of the app is unaffected.
   */
  ECMS_SECRET_KEY: optionalText.refine((v) => v === undefined || isSecretKey(v), 'ECMS_SECRET_KEY must be base64 of 32 bytes'),
  /** comma-separated previous keys, still accepted for decryption during a rotation (then `lms-reseal --all`) */
  ECMS_SECRET_KEYS_OLD: optionalText.refine(
    (v) => v === undefined || v.split(',').map((k) => k.trim()).filter(Boolean).every(isSecretKey),
    'ECMS_SECRET_KEYS_OLD must be comma-separated base64 keys of 32 bytes',
  ),
  /** The LMS developer API endpoint. Fixed per deployment (never taken from tenant input: no SSRF); https in production. */
  LMS_API_URL: z.string().url().default('https://api.tadreb.live/lms/api/developer'),
  /** tests / e2e only: the grace before LMS actions on a month that became unpaid (default LMS_TIMING.offGraceSec) */
  LMS_OFF_GRACE_SEC: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(0).max(86_400).optional()),
  /** tests / e2e only: the LMS sweep interval (default 30 s) */
  LMS_SWEEP_MS: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(200).max(3_600_000).optional()),

  /* ---- sales & marketing (docs/SAAS-DESIGN.md §8.5); every key optional so existing deployments boot unchanged ---- */
  /** ecms-site (the public-site renderer, dist/site/main.js): its port on loopback */
  SITE_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  /**
   * ecms-site's database URL, with the SELECT-only role ecms_site_ro (postgres://ecms_site_ro:…@host/ecms_platform). Set =
   * the site process is enabled (both processes read the same env file), which also makes ECMS_SECRET_KEY required:
   * the purge key between the API and ecms-site is derived from it.
   */
  SITE_DATABASE_URL: optionalText.refine((v) => v === undefined || /^postgres(ql)?:\/\//.test(v), 'SITE_DATABASE_URL must be a postgres:// URL'),
  /** the Angular build ecms-site serves the SPA index.html and the site assets from (default: the release's web dir) */
  WEB_DIST_DIR: optionalText,
  /** uploaded media (/files/*), content-addressed; production: /var/lib/ecms/files */
  FILES_DIR: z.string().default('./.data/files'),
  /** ecms-site's HTML cache (MB; the payload cache is fixed at 48 MB) */
  SITE_CACHE_MB: z.coerce.number().int().min(8).max(512).default(64),
  /** the Odoo billing / OTP endpoint (…/ecms/api/v1). Never from tenant input; https in production. Unset = no Odoo. */
  ODOO_API_URL: optionalText.refine((v) => v === undefined || /^https?:\/\/[^\s]+$/.test(v), 'ODOO_API_URL must be an http(s) URL'),
  /** the Odoo environment ECMS invoices in: `test` (sandbox company, or a dry run) or `production` */
  ODOO_ENV: z.enum(['test', 'production']).default('test'),
  /** this deployment's id inside Odoo's `ecms_ref` (`ecms:<instance>:<env>:<tenantId>`), e.g. `prod` or `dev-mohamed` */
  ECMS_INSTANCE_ID: optionalText.refine((v) => v === undefined || /^[a-z0-9][a-z0-9-]{0,39}$/.test(v), 'ECMS_INSTANCE_ID: lowercase letters, digits and -'),
  /** OTP delivery: off (signup falls back to assisted), log (the code in the log: never in production), odoo (send_otp) */
  OTP_DELIVERY: z.enum(['off', 'log', 'odoo']).default('off'),
  /** emergency stop: no invoice is issued and no checkout starts, whatever platform_settings.billing says */
  BILLING_KILL_SWITCH: flag(false),
}).superRefine((e, ctx) => {
  if (e.NODE_ENV === 'production' && !e.LMS_API_URL.startsWith('https://')) {
    ctx.addIssue({ code: 'custom', path: ['LMS_API_URL'], message: 'LMS_API_URL must be https in production' });
  }
  if (e.NODE_ENV === 'production' && e.OTP_DELIVERY === 'log') {
    ctx.addIssue({ code: 'custom', path: ['OTP_DELIVERY'], message: 'OTP_DELIVERY=log writes codes to the log: refused in production' });
  }
  if (e.NODE_ENV === 'production' && e.ODOO_API_URL && !e.ODOO_API_URL.startsWith('https://')) {
    ctx.addIssue({ code: 'custom', path: ['ODOO_API_URL'], message: 'ODOO_API_URL must be https in production' });
  }
  if (e.OTP_DELIVERY === 'odoo' && !e.ODOO_API_URL) {
    ctx.addIssue({ code: 'custom', path: ['ODOO_API_URL'], message: 'OTP_DELIVERY=odoo needs ODOO_API_URL' });
  }
  if (e.ODOO_API_URL && !e.ECMS_INSTANCE_ID) {
    ctx.addIssue({ code: 'custom', path: ['ECMS_INSTANCE_ID'], message: 'ODOO_API_URL needs ECMS_INSTANCE_ID (part of every ecms_ref sent to Odoo)' });
  }
  // OTP codes, Odoo secrets and the site purge / preview keys are all derived from ECMS_SECRET_KEY (HKDF)
  const needsKey = e.OTP_DELIVERY !== 'off' ? 'OTP_DELIVERY' : e.ODOO_API_URL ? 'ODOO_API_URL' : e.SITE_DATABASE_URL ? 'SITE_DATABASE_URL' : null;
  if (needsKey && !e.ECMS_SECRET_KEY) {
    ctx.addIssue({ code: 'custom', path: ['ECMS_SECRET_KEY'], message: `ECMS_SECRET_KEY is required when ${needsKey} is set` });
  }
});

export type Env = z.infer<typeof EnvSchema>;
/** Every key the schema reads; deploy/api.env.example lists them all (scripts/test/ops.spec.ts). */
export const ENV_KEYS = Object.keys(EnvSchema.shape) as (keyof Env)[];

let cached: Env | null = null;
/** Parsed, validated process.env (fail fast on first access). */
export function env(): Env {
  if (!cached) cached = EnvSchema.parse(process.env);
  return cached;
}

/** Validate an env object without caching it (unit tests of the cross-checks). */
export const parseEnv = (source: Record<string, string | undefined>): Env => EnvSchema.parse(source);
export const isProd = () => env().NODE_ENV === 'production';
