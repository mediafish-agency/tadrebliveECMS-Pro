import { z } from 'zod';

/** An empty value in an env file (`KEY=`) counts as not set. */
const optionalText = z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().trim().optional());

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
}).superRefine((e, ctx) => {
  if (e.NODE_ENV === 'production' && !e.LMS_API_URL.startsWith('https://')) {
    ctx.addIssue({ code: 'custom', path: ['LMS_API_URL'], message: 'LMS_API_URL must be https in production' });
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
export const isProd = () => env().NODE_ENV === 'production';
