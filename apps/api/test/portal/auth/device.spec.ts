/** A6 pure helpers: the device label of «الأجهزة», the HMACs of a device, and Odoo's channel order for a portal code. */
import '../../core/test-env.js';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, PORTAL_LIMITS } from '@ecms/shared';
import { deviceLabel, uaHash } from '../../../src/portal/auth/device.js';
import { portalOtpPrefer } from '../../../src/portal/auth/portal-auth.service.js';

const UA = {
  androidChrome: 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36',
  iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/128.0.6613.98 Mobile/15E148 Safari/604.1',
  samsung: 'Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36',
  windowsEdge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36 Edg/128.0.0.0',
  macFirefox: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.6; rv:130.0) Gecko/20100101 Firefox/130.0',
  ipadSafari: 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
};

describe('deviceLabel', () => {
  it('names a browser family and a system, in the sign-in language (no versions, no model)', () => {
    expect(deviceLabel(UA.androidChrome, 'ar')).toBe('Chrome على Android');
    expect(deviceLabel(UA.androidChrome, 'en')).toBe('Chrome on Android');
    expect(deviceLabel(UA.iphoneSafari, 'ar')).toBe('Safari على iPhone');
    expect(deviceLabel(UA.iphoneChrome, 'ar')).toBe('Chrome على iPhone');
    expect(deviceLabel(UA.samsung, 'ar')).toBe('Samsung Internet على Android');
    expect(deviceLabel(UA.windowsEdge, 'en')).toBe('Edge on Windows');
    expect(deviceLabel(UA.macFirefox, 'en')).toBe('Firefox on macOS');
    expect(deviceLabel(UA.ipadSafari, 'ar')).toBe('Safari على iPad');
    for (const ua of Object.values(UA)) {
      const label = deviceLabel(ua, 'ar')!;
      expect(label).not.toMatch(/\d/);
      expect(label).not.toContain('SM-A546E');
      expect(label.length).toBeLessThanOrEqual(PORTAL_LIMITS.deviceLabelMax);
    }
  });

  it('null for no agent or an unknown one; one part when only one is known', () => {
    expect(deviceLabel(null, 'ar')).toBeNull();
    expect(deviceLabel('', 'ar')).toBeNull();
    expect(deviceLabel('curl/8.5.0', 'ar')).toBeNull();
    expect(deviceLabel('SomeBot (Linux)', 'ar')).toBe('Linux');
  });

  it('the agent is stored as an HMAC only', () => {
    expect(uaHash(UA.androidChrome)).toMatch(/^[0-9a-f]{64}$/);
    expect(uaHash(UA.androidChrome)).toBe(uaHash(UA.androidChrome));
    expect(uaHash(UA.iphoneSafari)).not.toBe(uaHash(UA.androidChrome));
    expect(uaHash(null)).toBeNull();
  });
});

describe('portalOtpPrefer (Odoo send_otp.prefer)', () => {
  const otp = DEFAULT_PLATFORM_SETTINGS.otp;
  it('WhatsApp only unless the center allows SMS and the platform\'s portal channels include it', () => {
    expect(portalOtpPrefer({ smsFallback: false }, otp)).toBe('whatsapp_only');
    expect(portalOtpPrefer({ smsFallback: true }, otp)).toBe('whatsapp_first');
    expect(portalOtpPrefer({ smsFallback: true }, { portalChannels: ['whatsapp'] })).toBe('whatsapp_only');
    expect(portalOtpPrefer({ smsFallback: true }, { portalChannels: ['sms', 'whatsapp'] })).toBe('sms_first');
    expect(portalOtpPrefer({ smsFallback: false }, { portalChannels: ['sms', 'whatsapp'] })).toBe('whatsapp_only');
  });
});
