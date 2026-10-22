import { describe, expect, it } from 'vitest';
import type { StaffDeviceDto } from '@ecms/shared';
import { deviceIcon, deviceName, mmss, pairedDevice, platformName, secondsLeft, visibleDevices } from './devices.model';

const row = (over: Partial<StaffDeviceDto>): StaffDeviceDto => ({
  id: 'web:1', kind: 'web', label: null, platform: null, appVersion: null, mode: null, push: false,
  createdAt: '2026-10-01T08:00:00Z', lastSeenAt: null, current: false, ...over,
});

describe('«الأجهزة» (P8-W)', () => {
  const list = [
    row({ id: 'web:1', lastSeenAt: '2026-10-20T08:00:00Z' }),
    row({ id: 'a-phone', kind: 'app', platform: 'android', mode: 'staff', lastSeenAt: '2026-10-21T08:00:00Z', label: 'Samsung SM-A546E' }),
    row({ id: 'web:2', current: true, lastSeenAt: '2026-10-19T08:00:00Z' }),
    row({ id: 'k-tab', kind: 'app', platform: 'ios', mode: 'kiosk', createdAt: '2026-10-22T08:00:00Z' }),
  ];

  it('while the app is OFF for the center: the web sessions only, this one first, then the latest use', () => {
    expect(visibleDevices(list, false).map((d) => d.id)).toEqual(['web:2', 'web:1']);
  });

  it('while it is ON: the app devices too (a device never seen counts from its sign-in)', () => {
    expect(visibleDevices(list, true).map((d) => d.id)).toEqual(['web:2', 'k-tab', 'a-phone', 'web:1']);
    expect(list.map((d) => d.id)).toEqual(['web:1', 'a-phone', 'web:2', 'k-tab']); // the input is not sorted in place
  });

  it('names and icons: a browser, a phone with its label or the app\'s label, a self check-in tablet', () => {
    expect(deviceName(list[0]!, 'ar', 'متصفح')).toBe('متصفح');
    expect(deviceName(list[1]!, 'ar', 'متصفح')).toBe('Samsung SM-A546E');
    expect(deviceName(list[3]!, 'ar', 'متصفح')).toBe('تطبيق ECMS Pro على iOS');
    expect(deviceName(list[3]!, 'en', 'Browser')).toBe('ECMS Pro app on iOS');
    expect(deviceName(row({ kind: 'app', label: '  ', platform: 'android' }), 'ar', 'متصفح')).toBe('تطبيق ECMS Pro على Android');
    expect(list.map(deviceIcon)).toEqual(['monitor', 'smartphone', 'monitor', 'tablet']);
    expect([platformName('ios'), platformName('android'), platformName(null)]).toEqual(['iOS', 'Android', null]);
  });

  it('the pairing dialog sees the new self check-in device only (not an earlier one, not a phone)', () => {
    expect(pairedDevice(list, new Set(['web:1', 'a-phone', 'web:2', 'k-tab']))).toBeNull();
    expect(pairedDevice(list, new Set(['web:1', 'web:2']))?.id).toBe('k-tab');
    expect(pairedDevice(list.slice(0, 3), new Set())).toBeNull();
  });

  it('the code\'s countdown', () => {
    const now = Date.parse('2026-10-22T08:00:00Z');
    expect(secondsLeft('2026-10-22T08:10:00Z', now)).toBe(600);
    expect(secondsLeft('2026-10-22T08:00:00.400Z', now)).toBe(1);
    expect(secondsLeft('2026-10-22T07:59:00Z', now)).toBe(0);
    expect(secondsLeft('not a date', now)).toBe(0);
    expect([mmss(600), mmss(65), mmss(9), mmss(-3)]).toEqual(['10:00', '1:05', '0:09', '0:00']);
  });
});
