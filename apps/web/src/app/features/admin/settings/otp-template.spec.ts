import { describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, OtpSettingsSchema } from '@ecms/shared';
import { PORTAL_CHANNEL_CHOICES, channelChoiceKey, smsPreview, smsSize, smsTemplateIssue } from './otp-template';

describe('the OTP SMS template (platform_settings.otp.smsTemplate)', () => {
  it('must hold {{code}}, 10–300 characters — the shared schema\'s rule', () => {
    expect(smsTemplateIssue('')).toBe('required');
    expect(smsTemplateIssue('   ')).toBe('required');
    expect(smsTemplateIssue('{{code}}')).toBe('short');
    expect(smsTemplateIssue('رمز التحقق هو 123456')).toBe('code');
    expect(smsTemplateIssue(`${'x'.repeat(295)} {{code}}`)).toBe('long');
    expect(smsTemplateIssue('رمز التحقق هو {{code}}')).toBeNull();
    for (const t of Object.values(DEFAULT_PLATFORM_SETTINGS.otp.smsTemplate)) expect(smsTemplateIssue(t)).toBeNull();
  });

  it('what the screen accepts, the shared schema accepts', () => {
    const ok = (ar: string) => OtpSettingsSchema.safeParse({ ...DEFAULT_PLATFORM_SETTINGS.otp, smsTemplate: { ar, en: DEFAULT_PLATFORM_SETTINGS.otp.smsTemplate.en } }).success;
    for (const t of ['رمز التحقق هو {{code}}', '{{code}} رمزك', 'x'.repeat(292) + '{{code}}']) expect([t, smsTemplateIssue(t) === null]).toEqual([t, ok(t)]);
    for (const t of ['رمز التحقق', '{{code}}', 'x'.repeat(300) + '{{code}}']) expect([t, smsTemplateIssue(t) === null]).toEqual([t, ok(t)]);
  });

  it('the preview puts a sample code in every placeholder', () => {
    expect(smsPreview('Code {{code}}; again {{code}}')).toBe('Code 482913; again 482913');
  });

  it('SMS parts: Arabic is UCS-2 (70 / 67 a part), Latin GSM-7 (160 / 153), extension characters count twice', () => {
    expect(smsSize('a'.repeat(160))).toEqual({ length: 160, unicode: false, parts: 1 });
    expect(smsSize('a'.repeat(161))).toEqual({ length: 161, unicode: false, parts: 2 });
    expect(smsSize('€'.repeat(80)).length).toBe(160);
    expect(smsSize('ر'.repeat(70))).toEqual({ length: 70, unicode: true, parts: 1 });
    expect(smsSize('ر'.repeat(71)).parts).toBe(2);
    expect(smsSize('').parts).toBe(0);
    expect(smsSize(smsPreview(DEFAULT_PLATFORM_SETTINGS.otp.smsTemplate.ar)).unicode).toBe(true);
  });

  it('the portal channel orders round-trip through their keys and all satisfy the schema', () => {
    for (const c of PORTAL_CHANNEL_CHOICES) {
      expect(channelChoiceKey(c).split('_')).toEqual([...c]);
      expect(OtpSettingsSchema.shape.portalChannels.safeParse([...c]).success).toBe(true);
    }
  });
});
