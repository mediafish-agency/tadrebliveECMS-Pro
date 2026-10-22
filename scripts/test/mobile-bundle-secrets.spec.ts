/**
 * «ECMS Pro» carries no shared secret (docs/PHASE8-APPS-PLAN.md §7 «No shared secret in the bundle» — the moodleapp
 * lesson: an LMS key in its bundle). Every call of the app is per user; the Firebase configs are public identifiers kept
 * out of git (CI writes them from secrets); the FCM server credential lives sealed on the VPS only. This spec greps:
 *  1. every git-tracked file of apps/mobile (sources, native projects, fastlane): no signing material or Firebase
 *     config file at all, and none of the patterns below in any text file;
 *  2. the app's web build (apps/mobile/dist/mobile/browser) and the copies `cap sync` makes into the native projects
 *     (android/app/src/main/assets/public, ios/App/App/public), when they exist (the CI workflows build first and run it
 *     on the result; locally it checks whatever was built last), for the same patterns.
 * Patterns: a PEM private key, a Google service account's fields, a sealed platform secret (`v1.<kid>.<iv>.<tag>.<ct>`,
 * apps/api/src/core/crypto/secret-box.ts), an `Authorization:` header with a literal credential, a secret-named key with
 * a literal value, a Google API key (Firebase's are public but stay out of git and out of the web bundle: the native
 * SDKs read them from the files CI writes), an FCM server key, a JWT literal, a keystore password property.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const APP = join(ROOT, 'apps/mobile');

/** [what, pattern] — each a credential written out, never a name or a placeholder. */
export const SECRET_PATTERNS: Array<[string, RegExp]> = [
  ['a PEM private key', /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/],
  ['a service account', /"type"\s*:\s*"service_account"|"private_key_id"\s*:\s*"[0-9a-f]{20,}"|[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com/],
  ['a sealed platform secret', /\bv1\.[0-9a-f]{8}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{8,}/],
  ['an Authorization header with a credential', /Authorization:\s*(?:Bearer|Basic|key=)\s*[A-Za-z0-9._~+/=-]{12,}/i],
  ['a secret-named key with a literal value', /["']?\b(?:client_secret|api_secret|secret_key|jwt_secret|app_secret|ECMS_SECRET_KEY|JWT_SECRET)\b["']?\s*[:=]\s*["'][^"'\s]{8,}["']/i],
  ['a Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['an FCM legacy server key', /\bAAAA[A-Za-z0-9_-]{7}:APA91b[A-Za-z0-9_-]{100,}/],
  ['a JWT', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ['a keystore password', /\b(?:storePassword|keyPassword)\s*=\s*(?![$"'])[^\s$]{4,}/],
];

/** Files whose mere presence in git is the leak (CI decodes them from secrets; plan §6.4). */
export const FORBIDDEN_FILES = /(?:^|\/)(?:google-services\.json|GoogleService-Info\.plist|keystore\.properties|[^/]+\.(?:jks|keystore|p12|p8|mobileprovision|pem))$/i;

const TEXT = /\.(?:ts|js|mjs|cjs|json|html|css|scss|xml|plist|gradle|properties|kts|java|kt|swift|m|h|rb|pbxproj|strings|txt|md|yml|yaml|entitlements|storyboard|map)$|(?:^|\/)(?:Podfile|Fastfile|Appfile|Gemfile|Pluginfile|gradlew)$/;

export function findSecrets(name: string, text: string): string[] {
  return SECRET_PATTERNS.filter(([, re]) => re.test(text)).map(([what]) => `${name}: ${what}`);
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

describe('the patterns', () => {
  it('find what they must', () => {
    const hits = (t: string) => findSecrets('x', t).length;
    expect(hits('-----BEGIN PRIVATE KEY-----\nMIIE')).toBe(1);
    expect(hits('{"type": "service_account", "project_id": "ecms-pro"}')).toBe(1);
    expect(hits('"client_email": "fcm-sender@ecms-pro.iam.gserviceaccount.com"')).toBe(1);
    expect(hits('v1.0a1b2c3d.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB.CCCCCCCCCC')).toBe(1);
    expect(hits('fetch(u, {headers: {"x": 1}}); // Authorization: Bearer abcdefghijklmnop')).toBe(1);
    expect(hits('const client_secret = "s3cr3t-value-123";')).toBe(1);
    expect(hits('apiKey: "AIzaSyA1234567890abcdefghijklmnopqrstuv"')).toBe(1);
    expect(hits('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop')).toBe(1);
    expect(hits('storePassword=hunter22')).toBe(1);
    expect(FORBIDDEN_FILES.test('apps/mobile/android/app/google-services.json')).toBe(true);
    expect(FORBIDDEN_FILES.test('apps/mobile/ios/App/App/GoogleService-Info.plist')).toBe(true);
    expect(FORBIDDEN_FILES.test('upload.jks')).toBe(true);
    expect(FORBIDDEN_FILES.test('apps/mobile/ios/fastlane/AuthKey_ABC123.p8')).toBe(true);
  });

  it('pass what the app legitimately says', () => {
    for (const ok of [
      "req.clone({ setHeaders: { Authorization: `Bearer ${token}` } })",
      "headers.set('Authorization', 'Bearer ' + access)",
      '"refreshToken": "never logged"',
      'MOBILE_REFRESH_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/',
      'storePassword=${ANDROID_UPLOAD_KEYSTORE_PASSWORD}',
      'key_id: ENV["ASC_KEY_ID"]',
      '"secret": "",',
    ]) {
      expect(findSecrets('x', ok), ok).toEqual([]);
    }
  });
});

describe('apps/mobile in git', () => {
  const tracked = (() => {
    const r = spawnSync('git', ['-c', 'safe.directory=*', 'ls-files', '-z', '--', 'apps/mobile'], { cwd: ROOT, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr);
    return r.stdout.split('\0').filter(Boolean);
  })();

  it('holds no signing material and no Firebase config file', () => {
    expect(tracked.filter((f) => FORBIDDEN_FILES.test(f))).toEqual([]);
  });

  it('holds no credential in any text file', () => {
    const found = tracked.filter((f) => TEXT.test(f) && existsSync(join(ROOT, f))).flatMap((f) => findSecrets(f, readFileSync(join(ROOT, f), 'utf8')));
    expect(found).toEqual([]);
  });
});

describe('the built app (when built)', () => {
  const builds = [
    join(APP, 'dist/mobile/browser'),
    join(APP, 'android/app/src/main/assets/public'),
    join(APP, 'ios/App/App/public'),
  ].filter((d) => existsSync(d));

  it.skipIf(!builds.length)('carries no credential in the web bundle or its native copies', () => {
    const files = builds.flatMap(walk).filter((f) => TEXT.test(f));
    expect(files.length).toBeGreaterThan(0);
    const found = files.flatMap((f) => findSecrets(relative(ROOT, f), readFileSync(f, 'utf8')));
    expect(found).toEqual([]);
  });

  it.skipIf(!builds.length)('ships no source map (the bundle stays the bundle)', () => {
    expect(builds.flatMap(walk).filter((f) => f.endsWith('.map')).map((f) => relative(ROOT, f))).toEqual([]);
  });
});
