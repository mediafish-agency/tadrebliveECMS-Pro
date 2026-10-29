import { resolve, sep } from 'node:path';
import { INDEXNOW_KEY_RE, RESERVED_SLUGS } from '@ecms/shared';
import { z } from 'zod';
import { normalizeHost } from '../core/tenancy/host.js';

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

/**
 * MEDIA_S3_PREFIX: the folder of the bucket the media live under (`ecms/media`) — lowercase letters, digits, `_`, `-`
 * and `/` between segments: no leading or trailing slash, no `//`, no `.` (so no `..`), at most 100 characters. The
 * same rule in scripts/ops/media-setup.sh, deploy/ecms-backup.sh (MEDIA_REMOTE) and deploy/local-caddy/run.sh.
 */
export const isMediaS3Prefix = (v: string): boolean => v.length <= 100 && /^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/.test(v);
/**
 * The wiped centers' safety dumps (WIPE_DUMP_DIR): the key, else /var/lib/ecms/safety-dumps in production (the API unit's
 * ReadWritePaths=/var/lib/ecms), else DATA_DIR/safety-dumps (development, tests).
 */
export const wipeDumpDirOf = (e: { WIPE_DUMP_DIR?: string; NODE_ENV: string; DATA_DIR: string }): string =>
  e.WIPE_DUMP_DIR ?? (e.NODE_ENV === 'production' ? '/var/lib/ecms/safety-dumps' : `${e.DATA_DIR}/safety-dumps`);

/** MEDIA_CDN_BASE: an http(s) origin, optionally followed by the prefix's path (`https://<cdn host>/ecms/media`). */
const CDN_BASE_RE = /^https?:\/\/[^\s/]+(?:\/[a-z0-9_-]+)*\/?$/;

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

  /* ---- Phase 5 (docs/PHASE5-PLAN.md §C, §A); every key optional: without them the deployment behaves as before ---- */
  /**
   * Where uploaded media live (core/storage/object-store.ts): `local` (FILES_DIR, served by Caddy — the default, today's
   * behaviour) or `spaces` (the DigitalOcean Spaces bucket behind its CDN; needs every MEDIA_S3_* key and MEDIA_CDN_BASE).
   */
  MEDIA_STORAGE: z.enum(['local', 'spaces']).default('local'),
  /** the Spaces endpoint, e.g. https://fra1.digitaloceanspaces.com (https in production) */
  MEDIA_S3_ENDPOINT: optionalText.refine((v) => v === undefined || /^https?:\/\/[^\s/]+\/?$/.test(v), 'MEDIA_S3_ENDPOINT must be an http(s) origin'),
  /** the bucket's region, e.g. fra1 */
  MEDIA_S3_REGION: optionalText.refine((v) => v === undefined || /^[a-z0-9-]{2,32}$/.test(v), 'MEDIA_S3_REGION: lowercase letters, digits and -'),
  /**
   * the media bucket: its own, or the backups' one with MEDIA_S3_PREFIX (the owner's choice, docs/OPS.md §12.4: the media
   * under `ecms/media/`, beside the backups' encrypted names)
   */
  MEDIA_S3_BUCKET: optionalText.refine((v) => v === undefined || /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(v), 'MEDIA_S3_BUCKET is not a bucket name'),
  /**
   * the folder of the bucket every media key lives under (`ecms/media` → `ecms/media/files/<rel>`, `ecms/media/private/<rel>`);
   * unset = the bucket's root (`files/…`, `private/…`). The stores never touch a key outside it (core/storage/spaces-store.ts).
   */
  MEDIA_S3_PREFIX: optionalText.refine((v) => v === undefined || isMediaS3Prefix(v), 'MEDIA_S3_PREFIX: lowercase letters, digits, _ - and / between them (no leading or trailing /, no //, no ., at most 100)'),
  /** a key with read / write / delete on that bucket (scripts/ops/media-setup.sh writes both) */
  MEDIA_S3_KEY: optionalText,
  MEDIA_S3_SECRET: optionalText,
  /**
   * where public media are linked (BootResponse.mediaBase, the renderer's mediaHref: `<base>/files/<rel>`): the CDN's
   * origin, e.g. https://<bucket>.<region>.cdn.digitaloceanspaces.com, followed by `/<MEDIA_S3_PREFIX>` when one is set
   * (the CDN serves every key at its own path). The CSPs allow its origin only (site-kit/csp.ts mediaOriginOf).
   */
  MEDIA_CDN_BASE: optionalText.refine((v) => v === undefined || CDN_BASE_RE.test(v), 'MEDIA_CDN_BASE must be an http(s) origin, optionally with the prefix path'),
  /** private media with local storage (the inbox's files; default DATA_DIR/private-media) — NEVER under FILES_DIR (Caddy serves that) */
  PRIVATE_MEDIA_DIR: optionalText,
  /** Meta's Graph API (the centers' WhatsApp Business). Fixed per deployment, never from tenant input; https in production */
  WA_GRAPH_URL: z.string().url().default('https://graph.facebook.com'),
  /** the pinned Graph API version (v26.0: released 2026-07-29, Meta's newest on 2026-10-15; a calendar entry before its end of life) */
  WA_GRAPH_VERSION: z.string().regex(/^v\d{2,3}\.0$/, 'WA_GRAPH_VERSION like v26.0').default('v26.0'),

  /* ---- Phase 7 P7-A (docs/PHASE7-PLAN.md §0.1, §A.1); every key optional: without them the deployment behaves as before ---- */
  /**
   * The platform console's own host (`admin.ecms.tadreb.live`; the local door `admin.ecms.localhost`): the console API
   * and SPA answer there, and the platform host keeps only the marketing site's endpoints (core/tenancy/host.ts
   * classifyRequest surfaces). Unset = today's behaviour (the console under PLATFORM_HOST/admin): the code-level
   * rollback. Must differ from PLATFORM_HOST; under TENANT_BASE_DOMAIN its label must be a reserved slug (never a center).
   */
  CONSOLE_HOST: optionalText.refine((v) => v === undefined || normalizeHost(v) === v.toLowerCase(), 'CONSOLE_HOST must be a host name (no scheme, port or path)')
    .transform((v) => (v === undefined ? undefined : v.toLowerCase())),
  /**
   * The console move's transition flag (docs/PHASE7-PLAN.md R2): while true, PLATFORM_HOST still serves the console API
   * as well (surface `both`), and ecms-site never emits a browser tag (consoleIsolated).
   */
  CONSOLE_ALSO_ON_PLATFORM: flag(false),
  /**
   * development only: a comma list of RESERVED_SLUGS the console may still provision (`alnour`: the showcase's
   * «مركز النور التعليمي», docs/PHASE7-PLAN.md §D). Ignored unless NODE_ENV=development; refused in production.
   */
  DEV_ALLOW_RESERVED_SLUGS: optionalText.refine(
    (v) => v === undefined || v.split(',').map((s) => s.trim()).filter(Boolean).every((s) => /^[a-z][a-z0-9-]{2,30}$/.test(s)),
    'DEV_ALLOW_RESERVED_SLUGS: comma-separated center slugs',
  ),

  /* ---- Phase 7 P7-B (tracking; docs/PHASE7-PLAN.md §B.1). Meta's Conversions API reuses WA_GRAPH_URL / WA_GRAPH_VERSION. */
  /** GA4 Measurement Protocol (https in production; a fake in tests) */
  GA4_MP_URL: z.string().url().default('https://www.google-analytics.com/mp/collect'),
  /** TikTok Events API v1.3 (https in production; a fake in tests) */
  TIKTOK_EVENTS_URL: z.string().url().default('https://business-api.tiktok.com/open_api/v1.3/event/track/'),

  /* ---- SEO-A (docs/SITE.md §12, docs/OPS.md §4.9) */
  /**
   * The IndexNow key (indexnow.org: 8–128 of [A-Za-z0-9-]; `openssl rand -hex 16`, generated once per server and kept
   * in api.env — public by design, never in git). ecms-site serves it as `/<key>.txt` on the platform and every center
   * host; the API pings the changed URLs after a publish (cms/indexnow.ts). Unset = IndexNow off (no file, no ping).
   */
  INDEXNOW_KEY: optionalText.refine((v) => v === undefined || INDEXNOW_KEY_RE.test(v), 'INDEXNOW_KEY: 8–128 characters of A–Z, a–z, 0–9 and -'),
  /**
   * Where the pings go (default https://api.indexnow.org/indexnow, which shares them with Bing, Yandex, Seznam and
   * Naver). Outside production a ping is sent ONLY when this is set (a fake in tests): development never pings the real one.
   */
  INDEXNOW_ENDPOINT: optionalText.refine((v) => v === undefined || /^https?:\/\/\S+$/.test(v), 'INDEXNOW_ENDPOINT must be an http(s) URL'),

  /* ---- Phase 7 P7-C (media platform) */
  /**
   * where the seed's media files are (cli/cms-sync's media step, `--media-dir`; scripts/media-ship.sh fills
   * /var/lib/ecms/seed-media on production). The fresh-DB seed (cms/seed/seed.ts) imports the manifest's media only when
   * it is set.
   */
  CMS_SEED_MEDIA_DIR: optionalText,

  /* ---- Phase 9 «التعلّم» (docs/PHASE9-LMS-PLAN.md §5.2, §4.6, D8, D13); every key optional: without them the
   * deployment behaves as before. P1 uses only the bucket for PDFs (locally MEDIA_STORAGE=local keeps them on disk);
   * the worker keys and LEARN_CDN_BASE are P2's (protected video), inert in P1. */
  /** the DEDICATED learning bucket (never the backups' / media bucket): the Spaces endpoint, e.g. https://fra1.digitaloceanspaces.com */
  LEARN_S3_ENDPOINT: optionalText.refine((v) => v === undefined || /^https?:\/\/[^\s/]+\/?$/.test(v), 'LEARN_S3_ENDPOINT must be an http(s) origin'),
  LEARN_S3_REGION: optionalText.refine((v) => v === undefined || /^[a-z0-9-]{2,32}$/.test(v), 'LEARN_S3_REGION: lowercase letters, digits and -'),
  LEARN_S3_BUCKET: optionalText.refine((v) => v === undefined || /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(v), 'LEARN_S3_BUCKET is not a bucket name'),
  /** a key with read / write / delete on that bucket only (scripts/ops/learning-bucket.mjs) */
  LEARN_S3_KEY: optionalText,
  LEARN_S3_SECRET: optionalText,
  /** the learning bucket's CDN origin (P2: encrypted segments and posters), e.g. https://<bucket>.fra1.cdn.digitaloceanspaces.com */
  LEARN_CDN_BASE: optionalText.refine((v) => v === undefined || /^https?:\/\/[^\s/]+\/?$/.test(v), 'LEARN_CDN_BASE must be an http(s) origin (no path)'),
  /** P2: the transcoding worker's token(s), as sha256 hex, comma-separated for rotation (the token itself lives only in transcode.env) */
  LEARN_WORKER_TOKEN_SHA256: optionalText.refine(
    (v) => v === undefined || v.split(',').map((s) => s.trim()).filter(Boolean).every((s) => /^[0-9a-f]{64}$/.test(s)),
    'LEARN_WORKER_TOKEN_SHA256: comma-separated sha256 hex digests',
  ),
  /** P2: the worker's allowed source addresses (comma-separated IPs; unset = any, the token still required) */
  LEARN_WORKER_ALLOWED_IPS: optionalText.refine(
    (v) => v === undefined || v.split(',').map((s) => s.trim()).filter(Boolean).every((s) => /^[0-9a-f:.]{2,45}$/i.test(s)),
    'LEARN_WORKER_ALLOWED_IPS: comma-separated IP addresses',
  ),
  /** P3: the lowest Phase 8 app version that may play app-only lessons (semver) */
  LEARN_APP_MIN_VERSION: optionalText.refine((v) => v === undefined || /^\d+\.\d+\.\d+$/.test(v), 'LEARN_APP_MIN_VERSION like 1.4.0'),
  /**
   * Phase 9b, the L-DRM seam (@ecms/shared learning/seams.ts): the hardware DRM systems the API may offer (comma list of
   * widevine, playready, fairplay). UNSET / EMPTY = OFF — the only production value until the agreements are signed:
   * no `repackage_drm` job is ever created and PlayStart never carries `drm`.
   */
  LEARN_DRM_SYSTEMS: optionalText.refine(
    (v) => v === undefined || v.split(',').map((s) => s.trim()).filter(Boolean).every((s) => ['widevine', 'playready', 'fairplay'].includes(s)),
    'LEARN_DRM_SYSTEMS: comma-separated widevine, playready, fairplay',
  ),

  /* ---- Phase 8 «ECMS Pro» app (docs/PHASE8-APPS-PLAN.md §2.6, §2.9, §6.6); every key optional: without them the
   * deployment behaves as before (the app ships OFF: the platform setting `apps` lists no center). */
  /**
   * DEVELOPMENT ONLY (refused in production): extra origins CORS allows next to MOBILE_APP_ORIGINS — the app's web build
   * in the browser e2e and the showcase (`http://localhost:4377`), comma-separated http(s) origins (P8-A1, core/http/cors.ts)
   */
  MOBILE_DEV_ORIGINS: optionalText.refine(
    (v) => v === undefined || v.split(',').map((s) => s.trim()).filter(Boolean).every((s) => /^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?$/.test(s)),
    'MOBILE_DEV_ORIGINS: comma-separated http(s) origins (no path)',
  ),
  /** FCM HTTP v1's base (P8-A3, modules/push/fcm-client.ts); a test points it at apps/api/test/fakes/fake-fcm.ts */
  FCM_API_BASE: z.string().url().default('https://fcm.googleapis.com'),
  /** the OAuth token endpoint; unset = the service account's own `token_uri` (a test points it at the fake) */
  GOOGLE_TOKEN_URL: optionalText.refine((v) => v === undefined || /^https?:\/\/[^\s]+$/.test(v), 'GOOGLE_TOKEN_URL must be an http(s) URL'),
  /**
   * App Review access (§6.6; the owner's decision): ONE fictitious review center (its slug) where ONE portal number signs
   * in with a FIXED code — honoured only on that center, logged, rate-limited and alerted (P8-A2). All three or none.
   */
  APP_REVIEW_TENANT: optionalText.refine((v) => v === undefined || /^[a-z][a-z0-9-]{2,30}$/.test(v), 'APP_REVIEW_TENANT: a center slug'),
  APP_REVIEW_PHONE: optionalText.refine((v) => v === undefined || /^\+201[0125]\d{8}$/.test(v), 'APP_REVIEW_PHONE: an Egyptian mobile in E.164 (+2010…)'),
  APP_REVIEW_CODE: optionalText.refine((v) => v === undefined || (/^\d{6}$/.test(v) && !/^(\d)\1{5}$/.test(v) && !['123456', '654321', '012345'].includes(v)), 'APP_REVIEW_CODE: 6 digits, not a run or a repeat'),

  /* ---- «إعادة تهيئة المركز وحذفه» (center-wipe.ts, platform/wipe; docs/OPS.md §18); every key optional ---- */
  /**
   * The wiped centers' safety dumps (platform/wipe/safety-dump.ts; 0700; kept WIPE_DUMP_KEEP_DAYS days). Default
   * /var/lib/ecms/safety-dumps in production (the unit's ReadWritePaths=/var/lib/ecms), DATA_DIR/safety-dumps elsewhere;
   * never FILES_DIR (Caddy serves it) nor the private media root, nor inside them.
   */
  WIPE_DUMP_DIR: optionalText,
  /** the directory of the pg_dump / pg_restore a safety dump runs (their major version = the server's); unset = PATH */
  WIPE_PG_BIN_DIR: optionalText.refine((v) => v === undefined || /^\/[A-Za-z0-9_./-]{1,200}$/.test(v), 'WIPE_PG_BIN_DIR: an absolute directory'),
}).superRefine((e, ctx) => {
  if (e.NODE_ENV === 'production' && e.INDEXNOW_ENDPOINT && !e.INDEXNOW_ENDPOINT.startsWith('https://')) {
    ctx.addIssue({ code: 'custom', path: ['INDEXNOW_ENDPOINT'], message: 'INDEXNOW_ENDPOINT must be https in production' });
  }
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
  // Phase 5: the media bucket and the CDN (all of them, or none, while the storage is local)
  if (e.MEDIA_STORAGE === 'spaces') {
    for (const key of ['MEDIA_S3_ENDPOINT', 'MEDIA_S3_REGION', 'MEDIA_S3_BUCKET', 'MEDIA_S3_KEY', 'MEDIA_S3_SECRET', 'MEDIA_CDN_BASE'] as const) {
      if (!e[key]) ctx.addIssue({ code: 'custom', path: [key], message: `MEDIA_STORAGE=spaces needs ${key}` });
    }
  }
  // the CDN serves a key at its own path: the base's path is the prefix (`/ecms/media`), and nothing without one
  if (e.MEDIA_CDN_BASE) {
    let path: string | null = null;
    try {
      path = new URL(e.MEDIA_CDN_BASE).pathname.replace(/\/+$/, '');
    } catch {
      /* not a URL: its own refinement names it */
    }
    const want = e.MEDIA_S3_PREFIX ? `/${e.MEDIA_S3_PREFIX}` : '';
    if (path !== null && path !== want) {
      ctx.addIssue({
        code: 'custom', path: ['MEDIA_CDN_BASE'],
        message: want ? `MEDIA_CDN_BASE must end with ${want} (MEDIA_S3_PREFIX), e.g. https://<cdn host>${want}` : 'MEDIA_CDN_BASE has a path but MEDIA_S3_PREFIX is not set: the path must be the prefix',
      });
    }
  }
  if (!!e.MEDIA_S3_KEY !== !!e.MEDIA_S3_SECRET) {
    ctx.addIssue({ code: 'custom', path: [e.MEDIA_S3_KEY ? 'MEDIA_S3_SECRET' : 'MEDIA_S3_KEY'], message: 'MEDIA_S3_KEY and MEDIA_S3_SECRET go together' });
  }
  // Phase 9: the learning bucket goes all together (endpoint, region, bucket, key, secret) or not at all
  const learnBucket = ['LEARN_S3_ENDPOINT', 'LEARN_S3_REGION', 'LEARN_S3_BUCKET', 'LEARN_S3_KEY', 'LEARN_S3_SECRET'] as const;
  if (learnBucket.some((k) => e[k]) && !learnBucket.every((k) => e[k])) {
    for (const key of learnBucket) if (!e[key]) ctx.addIssue({ code: 'custom', path: [key], message: `the learning bucket needs every LEARN_S3_* key (${key} is missing)` });
  }
  if (e.LEARN_S3_BUCKET && e.MEDIA_S3_BUCKET && e.LEARN_S3_BUCKET === e.MEDIA_S3_BUCKET) {
    ctx.addIssue({ code: 'custom', path: ['LEARN_S3_BUCKET'], message: 'LEARN_S3_BUCKET must be a dedicated bucket, not MEDIA_S3_BUCKET (D8)' });
  }
  if (e.NODE_ENV === 'production') {
    for (const key of ['MEDIA_S3_ENDPOINT', 'MEDIA_CDN_BASE', 'WA_GRAPH_URL', 'GA4_MP_URL', 'TIKTOK_EVENTS_URL', 'LEARN_S3_ENDPOINT', 'LEARN_CDN_BASE', 'FCM_API_BASE', 'GOOGLE_TOKEN_URL'] as const) {
      const v = e[key];
      if (v && !v.startsWith('https://')) ctx.addIssue({ code: 'custom', path: [key], message: `${key} must be https in production` });
    }
  }
  // Phase 8: the app's development origins never reach production; the App Review account goes all together or not at all
  if (e.NODE_ENV === 'production' && e.MOBILE_DEV_ORIGINS) {
    ctx.addIssue({ code: 'custom', path: ['MOBILE_DEV_ORIGINS'], message: 'MOBILE_DEV_ORIGINS is development only: refused in production' });
  }
  const review = ['APP_REVIEW_TENANT', 'APP_REVIEW_PHONE', 'APP_REVIEW_CODE'] as const;
  if (review.some((k) => e[k]) && !review.every((k) => e[k])) {
    for (const key of review) if (!e[key]) ctx.addIssue({ code: 'custom', path: [key], message: `the App Review account needs every APP_REVIEW_* key (${key} is missing)` });
  }
  // the console's own host (Phase 7 §A.1): never the platform host, never a center's address
  if (e.CONSOLE_HOST) {
    const consoleHost = e.CONSOLE_HOST;
    const base = e.TENANT_BASE_DOMAIN.toLowerCase();
    if (consoleHost === e.PLATFORM_HOST.toLowerCase()) {
      ctx.addIssue({ code: 'custom', path: ['CONSOLE_HOST'], message: 'CONSOLE_HOST must differ from PLATFORM_HOST' });
    } else if (consoleHost === base) {
      ctx.addIssue({ code: 'custom', path: ['CONSOLE_HOST'], message: 'CONSOLE_HOST must not be TENANT_BASE_DOMAIN itself' });
    } else if (consoleHost.endsWith(`.${base}`) && !RESERVED_SLUGS.includes(consoleHost.slice(0, -(base.length + 1)))) {
      ctx.addIssue({
        code: 'custom', path: ['CONSOLE_HOST'],
        message: `CONSOLE_HOST under ${base} must be <a reserved slug>.${base} (RESERVED_SLUGS: a center can never take it), e.g. admin.${base}`,
      });
    }
    const label = consoleHost.endsWith(`.${base}`) ? consoleHost.slice(0, -(base.length + 1)) : null;
    if (label && e.DEV_ALLOW_RESERVED_SLUGS?.split(',').map((s) => s.trim()).includes(label)) {
      ctx.addIssue({ code: 'custom', path: ['DEV_ALLOW_RESERVED_SLUGS'], message: `DEV_ALLOW_RESERVED_SLUGS must not list '${label}': CONSOLE_HOST's label` });
    }
  }
  // CONSOLE_ALSO_ON_PLATFORM without CONSOLE_HOST is accepted on purpose: unsetting CONSOLE_HOST alone is the rollback
  if (e.NODE_ENV === 'production' && e.DEV_ALLOW_RESERVED_SLUGS) {
    ctx.addIssue({ code: 'custom', path: ['DEV_ALLOW_RESERVED_SLUGS'], message: 'DEV_ALLOW_RESERVED_SLUGS is development only: refused in production' });
  }
  // the private media root is never served: never FILES_DIR itself, never inside it, and FILES_DIR never inside it
  const files = resolve(e.FILES_DIR);
  const priv = resolve(e.PRIVATE_MEDIA_DIR ?? `${e.DATA_DIR}/private-media`);
  if (priv === files || priv.startsWith(files + sep) || files.startsWith(priv + sep)) {
    ctx.addIssue({ code: 'custom', path: ['PRIVATE_MEDIA_DIR'], message: 'PRIVATE_MEDIA_DIR must be outside FILES_DIR (Caddy serves FILES_DIR)' });
  }
  // the safety dumps hold a whole center's database: never where Caddy serves files, nor in the private media root
  const dumps = resolve(wipeDumpDirOf(e));
  const clash = ([[files, 'FILES_DIR (Caddy serves it)'], [priv, 'the private media root']] as const)
    .find(([root]) => dumps === root || dumps.startsWith(root + sep) || root.startsWith(dumps + sep));
  if (clash) ctx.addIssue({ code: 'custom', path: ['WIPE_DUMP_DIR'], message: `WIPE_DUMP_DIR must be outside ${clash[1]}, and not around it` });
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
