import { appDeviceLabel, type Lang, type StaffDeviceDto } from '@ecms/shared';

/**
 * OWNER: P8-W (Phase 8). «الأجهزة» — what a devices panel shows (pure; unit-tested in devices.model.spec.ts). The API
 * (DEVICE_PATHS, A1) answers one row per live web session family and per live «ECMS Pro» app device. The web shows the
 * app's rows only while the app exists for the center (AppContext.app(): the platform setting `apps` lists it); while it
 * does not, a panel lists the web sessions alone — the OFF invariant of docs/CONTRACTS.md «Phase 8 — step 0».
 */

/** The rows to show: web sessions always, app devices only while `appOn`; this device first, then the latest use. */
export function visibleDevices(list: readonly StaffDeviceDto[], appOn: boolean): StaffDeviceDto[] {
  const seen = (d: StaffDeviceDto) => Date.parse(d.lastSeenAt ?? d.createdAt) || 0;
  return list
    .filter((d) => d.kind === 'web' || appOn)
    .sort((a, b) => Number(b.current) - Number(a.current) || seen(b) - seen(a));
}

/** The Lucide icon of a row: a browser, a phone, or a self check-in tablet. */
export function deviceIcon(d: Pick<StaffDeviceDto, 'kind' | 'mode'>): string {
  if (d.kind === 'web') return 'monitor';
  return d.mode === 'kiosk' ? 'tablet' : 'smartphone';
}

/**
 * A row's name: the app's device label (manufacturer and model), else «تطبيق ECMS Pro على Android»; a web session has no
 * name of its own (`browser`: «متصفح»).
 */
export function deviceName(d: Pick<StaffDeviceDto, 'kind' | 'label' | 'platform'>, lang: Lang, browser: string): string {
  if (d.kind === 'web') return browser;
  return d.label?.trim() || (d.platform ? appDeviceLabel(d.platform, lang) : browser);
}

/** The platform's name as the stores write it (an LTR brand name). */
export const platformName = (p: StaffDeviceDto['platform']): string | null => (p === 'ios' ? 'iOS' : p === 'android' ? 'Android' : null);

/**
 * The kiosk pairing dialog's «تم ربط الجهاز»: a self check-in device that was not in the list when the code was made
 * (`before`: the ids then) — the tablet scanned the QR and paired (§2.5 step 4).
 */
export function pairedDevice(list: readonly StaffDeviceDto[], before: ReadonlySet<string>): StaffDeviceDto | null {
  return list.find((d) => d.kind === 'app' && d.mode === 'kiosk' && !before.has(d.id)) ?? null;
}

/** Seconds left until `expiresAt` (ISO), never below 0. */
export function secondsLeft(expiresAt: string, now: number): number {
  const at = Date.parse(expiresAt);
  return Number.isFinite(at) ? Math.max(0, Math.ceil((at - now) / 1000)) : 0;
}

/** `m:ss` for the pairing code's countdown (Latin digits: it sits in a <bdi dir="ltr">). */
export function mmss(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
