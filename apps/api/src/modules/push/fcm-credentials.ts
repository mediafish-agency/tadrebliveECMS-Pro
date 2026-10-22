/**
 * The FCM sender of this process (P8-A3): the Firebase service account sealed in `platform_secrets`
 * (`fcm.service_account`, written ONLY by `cli/push-credentials.ts set` over stdin — never from the UI), opened in
 * memory only. Re-read every FCM_CREDENTIALS_CACHE_MS (5 minutes): a `set` on the VPS reaches the API within that (the
 * client — and its OAuth token — is kept while the stored JSON is unchanged). Missing or unusable: null (the drain keeps
 * its rows queued until their TTL; one warning per change, the reason only — never a value).
 */
import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { readPlatformSecret } from '../../commerce/settings/secrets.js';
import { env } from '../../config/env.js';
import { platformDb } from '../../db/platform-db.js';
import { FcmClient, FcmServiceAccountError, parseServiceAccount } from './fcm-client.js';

const log = new Logger('Push');

export const FCM_CREDENTIALS_CACHE_MS = 5 * 60_000;

let cached: { at: number; digest: string | null; client: FcmClient | null } | null = null;
/** tests: FCM_API_BASE / GOOGLE_TOKEN_URL of the fake (env() is read once per process) */
let override: { apiBase: string; tokenUrl: string | null } | null = null;
let reading: Promise<FcmClient | null> | null = null;
let lastWarned: string | null = null;

/** The process's FCM client, or null when no usable service account is stored. Never throws. */
export async function fcmClient(): Promise<FcmClient | null> {
  if (cached && Date.now() - cached.at < FCM_CREDENTIALS_CACHE_MS) return cached.client;
  reading ??= load().finally(() => {
    reading = null;
  });
  return reading;
}

async function load(): Promise<FcmClient | null> {
  let text: string | null;
  try {
    text = await readPlatformSecret('fcm.service_account', platformDb());
  } catch (e) {
    // unreadable (the database, the sealing key): not cached, the next pass asks again
    warnOnce(`read:${e instanceof Error ? e.constructor.name : 'error'}`, 'push credentials could not be read');
    return cached?.client ?? null;
  }
  const digest = text ? createHash('sha256').update(text).digest('hex') : null;
  if (cached && cached.digest === digest) {
    cached.at = Date.now();
    return cached.client;
  }
  let client: FcmClient | null = null;
  if (text) {
    try {
      const e = override ?? { apiBase: env().FCM_API_BASE, tokenUrl: env().GOOGLE_TOKEN_URL ?? null };
      client = new FcmClient(parseServiceAccount(text), e);
    } catch (err) {
      warnOnce(`parse:${digest}`, `the stored push credentials are not usable (${err instanceof FcmServiceAccountError ? err.message : 'invalid'})`);
    }
  } else {
    warnOnce('missing', 'no push credentials stored (cli/push-credentials.js set): pushes wait in the outbox until their TTL');
  }
  cached = { at: Date.now(), digest, client };
  return client;
}

function warnOnce(key: string, msg: string): void {
  if (lastWarned === key) return;
  lastWarned = key;
  log.warn(msg);
}

/** Forget the cached client (tests; the CLI's process never shares it). */
export function invalidateFcmClient(): void {
  cached = null;
  lastWarned = null;
}

/** Tests: where the client sends (the fake), null = env's FCM_API_BASE / GOOGLE_TOKEN_URL. Drops the cached client. */
export function setFcmEndpointsForTests(o: { apiBase: string; tokenUrl: string | null } | null): void {
  override = o;
  invalidateFcmClient();
}
