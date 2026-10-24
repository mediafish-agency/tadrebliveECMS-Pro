/**
 * A device's label in the reader's language (Q1): the portal stores «Chrome على Windows» / "Chrome on Windows" ONCE, in
 * the language of the sign-in — a staff member on the English UI saw Arabic (the student's «الأجهزة»). The stored text is
 * read back into its parts (no column, no migration: every row of every release) and said in the reader's language.
 */
import { describe, expect, it } from 'vitest';
import { DEVICE_BROWSERS, DEVICE_SYSTEMS, PORTAL_LIMITS, appDeviceLabel, deviceLabelParts, formatDeviceLabel, localizeDeviceLabel } from '../src/index.js';

describe('device labels in the reader\'s language', () => {
  it('a portal label in either language reads in the other: «X على Y» ⇄ "X on Y"', () => {
    expect(localizeDeviceLabel('Chrome على Windows', 'en')).toBe('Chrome on Windows');
    expect(localizeDeviceLabel('Chrome on Windows', 'ar')).toBe('Chrome على Windows');
    expect(localizeDeviceLabel('Samsung Internet على Android', 'en')).toBe('Samsung Internet on Android');
    expect(localizeDeviceLabel('Safari on iPhone', 'ar')).toBe('Safari على iPhone');
    expect(localizeDeviceLabel('Chrome on ChromeOS', 'ar')).toBe('Chrome على ChromeOS');
    // the same language: unchanged
    expect(localizeDeviceLabel('Edge على Windows', 'ar')).toBe('Edge على Windows');
    expect(localizeDeviceLabel('Firefox on macOS', 'en')).toBe('Firefox on macOS');
    // every browser × system the API writes, both ways
    for (const b of DEVICE_BROWSERS) {
      for (const s of DEVICE_SYSTEMS) {
        expect(localizeDeviceLabel(`${b} على ${s}`, 'en')).toBe(`${b} on ${s}`);
        expect(localizeDeviceLabel(`${b} on ${s}`, 'ar')).toBe(`${b} على ${s}`);
        expect(deviceLabelParts(`${b} on ${s}`)).toEqual({ client: b, system: s });
      }
    }
  });

  it('one part alone, the app («تطبيق ECMS Pro على Android»), and «متصفح» (a learning device without a known agent)', () => {
    expect(localizeDeviceLabel('Linux', 'en')).toBe('Linux');
    expect(localizeDeviceLabel('Chrome', 'ar')).toBe('Chrome');
    expect(deviceLabelParts('Linux')).toEqual({ client: null, system: 'Linux' });
    for (const os of ['Android', 'iOS'] as const) {
      const platform = os === 'iOS' ? 'ios' : 'android';
      expect(localizeDeviceLabel(appDeviceLabel(platform, 'ar'), 'en')).toBe(appDeviceLabel(platform, 'en'));
      expect(localizeDeviceLabel(appDeviceLabel(platform, 'en'), 'ar')).toBe(appDeviceLabel(platform, 'ar'));
      expect(deviceLabelParts(appDeviceLabel(platform, 'ar'))).toEqual({ client: 'app', system: os });
    }
    expect(localizeDeviceLabel('متصفح', 'en')).toBe('Browser');
    expect(localizeDeviceLabel('Browser', 'ar')).toBe('متصفح');
  });

  it('anything else is shown as stored: an app device\'s model, the app\'s «ECMS Pro · iOS», an unknown browser or system, null', () => {
    for (const label of ['Samsung SM-A546E', 'ECMS Pro · iOS', 'Brave on Windows', 'Chrome على BeOS', 'Pixel 8 Pro', 'on', '  ']) {
      expect(localizeDeviceLabel(label, 'en')).toBe(label);
      expect(localizeDeviceLabel(label, 'ar')).toBe(label);
    }
    expect(localizeDeviceLabel(null, 'en')).toBeNull();
    expect(localizeDeviceLabel(undefined, 'ar')).toBeNull();
    expect(deviceLabelParts('Samsung SM-A546E')).toBeNull();
  });

  it('formatDeviceLabel writes what deviceLabelParts reads (the API\'s writer and the readers share it), within the column\'s length', () => {
    for (const lang of ['ar', 'en'] as const) {
      for (const parts of [{ client: 'Chrome', system: 'Android' }, { client: 'app', system: 'iOS' }, { client: 'browser', system: null }, { client: null, system: 'Windows' }] as const) {
        const text = formatDeviceLabel(parts, lang)!;
        expect(deviceLabelParts(text)).toEqual(parts);
        expect(text.length).toBeLessThanOrEqual(PORTAL_LIMITS.deviceLabelMax);
      }
    }
    expect(formatDeviceLabel({ client: null, system: null }, 'ar')).toBeNull();
  });
});
