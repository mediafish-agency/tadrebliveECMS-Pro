/**
 * What the portal keeps about a device (A6): a readable label for «الأجهزة» («Chrome على Android»), and HMACs of the
 * user agent and the address (portal_sessions.ua_hash / ip_hash) — never the raw strings. The label names a browser
 * family and an operating system only (no versions, no model), stored in the language of the sign-in; every reader gets
 * it in their own (Q1: @ecms/shared localizeDeviceLabel, in the DTOs and again on the web).
 */
import { PORTAL_LIMITS, formatDeviceLabel, type DeviceBrowser, type DeviceSystem, type Lang } from '@ecms/shared';
import { derivedKey, hmacHex, ipHash } from '../../commerce/common/keys.js';

const BROWSERS: [RegExp, DeviceBrowser][] = [
  [/SamsungBrowser\//i, 'Samsung Internet'],
  [/\bEdg(?:e|A|iOS)?\//i, 'Edge'],
  [/\bOPR\/|\bOpera\b/i, 'Opera'],
  [/\bFxiOS\/|\bFirefox\//i, 'Firefox'],
  [/\bCriOS\/|\bChrome\//i, 'Chrome'],
  [/\bVersion\/[\d.]+.*\bSafari\//i, 'Safari'],
];

const SYSTEMS: [RegExp, DeviceSystem][] = [
  [/\biPhone\b/i, 'iPhone'],
  [/\biPad\b/i, 'iPad'],
  [/\bAndroid\b/i, 'Android'],
  [/\bWindows\b/i, 'Windows'],
  [/\bCrOS\b/i, 'ChromeOS'],
  [/\bMac OS X\b|\bMacintosh\b/i, 'macOS'],
  [/\bLinux\b/i, 'Linux'],
];

const first = <T extends string>(ua: string, list: [RegExp, T][]): T | null => list.find(([re]) => re.test(ua))?.[1] ?? null;

/** «Chrome على Android» / "Chrome on Android", one of the two alone, or null for an unknown agent. */
export function deviceLabel(userAgent: string | null | undefined, lang: Lang): string | null {
  const ua = (userAgent ?? '').slice(0, 512);
  if (!ua) return null;
  const label = formatDeviceLabel({ client: first(ua, BROWSERS), system: first(ua, SYSTEMS) }, lang);
  return label ? label.slice(0, PORTAL_LIMITS.deviceLabelMax) : null;
}

const UA_KEY_INFO = 'ecms:portal-ua:v1';

/** HMAC of the user agent (null without one). */
export const uaHash = (userAgent: string | null | undefined): string | null =>
  userAgent ? hmacHex(derivedKey(UA_KEY_INFO), userAgent.slice(0, 512)) : null;

/** The daily-salted ip hash (commerce keys.ts). */
export const deviceIpHash = (ip: string | null | undefined, now: Date): string | null => ipHash(ip, now);
