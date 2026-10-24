/**
 * A device's label in the READER's language (Q1). The portal stores the label of a sign-in ONCE, in the language of the
 * sign-in (`portal_sessions.device_label`: «Chrome على Android» / "Chrome on Android", the API's portal/auth/device.ts;
 * the app's «تطبيق ECMS Pro على Android» / "ECMS Pro app on Android", appDeviceLabel; `lrn_devices.label`: the portal's
 * Arabic one, or «متصفح» without a known agent) — so staff on the English UI saw Arabic. Every reader now gets it in
 * their own language: the API's DTOs in the request's (Accept-Language), the web again at render time (a language
 * switch without a reload). The parts are read back from the stored text — no column, no migration, every row of every
 * release: a browser family and a system of the known lists joined by «على» / "on", one of them alone, the app, or
 * «متصفح» / "Browser". Anything else (an app device's manufacturer and model, «ECMS Pro · iOS») is shown as stored.
 */
import type { Lang } from './i18n.js';

/** The browser families the API names (portal/auth/device.ts BROWSERS; brand names, the same in both languages). */
export const DEVICE_BROWSERS = ['Samsung Internet', 'Edge', 'Opera', 'Firefox', 'Chrome', 'Safari'] as const;
export type DeviceBrowser = (typeof DEVICE_BROWSERS)[number];
/** The systems the API names (portal/auth/device.ts SYSTEMS, + the app's «iOS»). */
export const DEVICE_SYSTEMS = ['iPhone', 'iPad', 'Android', 'Windows', 'ChromeOS', 'macOS', 'Linux', 'iOS'] as const;
export type DeviceSystem = (typeof DEVICE_SYSTEMS)[number];

export interface DeviceLabelParts {
  /** a browser family, the «ECMS Pro» app, a browser not recognized («متصفح»), or none */
  client: DeviceBrowser | 'app' | 'browser' | null;
  system: DeviceSystem | null;
}

const WORDS = {
  app: { ar: 'تطبيق ECMS Pro', en: 'ECMS Pro app' },
  browser: { ar: 'متصفح', en: 'Browser' },
  on: { ar: 'على', en: 'on' },
} as const;

const clientOf = (s: string): DeviceLabelParts['client'] | undefined => {
  if ((DEVICE_BROWSERS as readonly string[]).includes(s)) return s as DeviceBrowser;
  if (s === WORDS.app.ar || s === WORDS.app.en) return 'app';
  if (s === WORDS.browser.ar || s === WORDS.browser.en) return 'browser';
  return undefined;
};
const systemOf = (s: string): DeviceSystem | undefined => (DEVICE_SYSTEMS as readonly string[]).includes(s) ? s as DeviceSystem : undefined;

/** The parts of a stored label in either language; null for a label of any other shape (shown as stored). */
export function deviceLabelParts(label: string | null | undefined): DeviceLabelParts | null {
  const s = (label ?? '').trim();
  if (!s) return null;
  const m = /^(.+?) (?:على|on) (.+)$/u.exec(s);
  if (m) {
    const client = clientOf(m[1]!);
    const system = systemOf(m[2]!);
    return client !== undefined && system !== undefined ? { client, system } : null;
  }
  const client = clientOf(s);
  if (client !== undefined) return { client, system: null };
  const system = systemOf(s);
  return system !== undefined ? { client: null, system } : null;
}

/** «Chrome على Android» / "Chrome on Android", one part alone, or null without either. */
export function formatDeviceLabel(p: DeviceLabelParts, lang: Lang): string | null {
  const client = p.client === 'app' || p.client === 'browser' ? WORDS[p.client][lang] : p.client;
  if (client && p.system) return `${client} ${WORDS.on[lang]} ${p.system}`;
  return client ?? p.system ?? null;
}

/** A stored device label in `lang` (any other text as stored; null stays null). */
export function localizeDeviceLabel(label: string | null | undefined, lang: Lang): string | null {
  if (label === null || label === undefined) return null;
  const p = deviceLabelParts(label);
  return p ? formatDeviceLabel(p, lang) : label;
}
