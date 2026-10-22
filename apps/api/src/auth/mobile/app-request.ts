/**
 * What makes a request an «ECMS Pro» app request (docs/PHASE8-APPS-PLAN.md §2.1, §2.6, §2.11): a VALID X-ECMS-Client
 * header (parseMobileClient) and, for the per-device counters, a valid X-ECMS-Device (DEVICE_ID_RE, only its sha256 is
 * kept). The origins the app's WebView sends (MOBILE_APP_ORIGINS) plus MOBILE_DEV_ORIGINS outside production (the
 * browser e2e and the showcase) — never a security decision on its own (D6): the bearer tokens are.
 */
import { DEVICE_HEADER, DEVICE_ID_RE, MOBILE_APP_ORIGINS, MOBILE_CLIENT_HEADER, parseMobileClient, type MobileClient } from '@ecms/shared';
import { env, isProd } from '../../config/env.js';
import { deviceHashOf } from './staff-devices.js';

interface HeaderReader {
  header(name: string): string | undefined;
}

export interface AppRequest {
  client: MobileClient;
  /** sha256 of a valid X-ECMS-Device; null when absent or malformed */
  deviceHash: string | null;
}

/** The request's app headers, or null when X-ECMS-Client is absent or malformed. */
export function appRequestOf(req: HeaderReader): AppRequest | null {
  const client = parseMobileClient(req.header(MOBILE_CLIENT_HEADER));
  if (!client) return null;
  const dev = req.header(DEVICE_HEADER);
  return { client, deviceHash: typeof dev === 'string' && DEVICE_ID_RE.test(dev) ? deviceHashOf(dev) : null };
}

let devCache: { raw: string | undefined; list: string[] } | null = null;

/** MOBILE_DEV_ORIGINS (comma-separated; never in production: env.ts refuses it there). */
export function mobileDevOrigins(): string[] {
  if (isProd()) return [];
  const raw = env().MOBILE_DEV_ORIGINS;
  if (!devCache || devCache.raw !== raw) devCache = { raw, list: (raw ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) };
  return devCache.list;
}

/** An origin the app may call from: the two Capacitor origins, + MOBILE_DEV_ORIGINS outside production. */
export function isAppOrigin(origin: string): boolean {
  const o = origin.toLowerCase();
  return (MOBILE_APP_ORIGINS as readonly string[]).includes(o) || mobileDevOrigins().includes(o);
}
