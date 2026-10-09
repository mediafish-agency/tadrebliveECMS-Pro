/**
 * The OTP SMS template «نص رسالة رمز التحقق» (platform_settings.otp.smsTemplate, the shared schema's rule: 10–300
 * characters and it must contain {{code}}): its validation, a preview with a sample code, and how many SMS parts the
 * text costs (Arabic is UCS-2: 70 characters in one part, 67 per part beyond; Latin GSM-7: 160 / 153). Pure;
 * unit-tested in otp-template.spec.ts.
 */
import { OTP_CODE_PLACEHOLDER, OTP_LIMITS } from '@ecms/shared';

export const SMS_TEMPLATE_LIMITS = { min: 10, max: 300 } as const;

export type SmsTemplateIssue = 'required' | 'code' | 'short' | 'long';

export function smsTemplateIssue(text: string | null | undefined): SmsTemplateIssue | null {
  const t = text ?? '';
  if (!t.trim()) return 'required';
  if (t.length < SMS_TEMPLATE_LIMITS.min) return 'short';
  if (t.length > SMS_TEMPLATE_LIMITS.max) return 'long';
  if (!t.includes(OTP_CODE_PLACEHOLDER)) return 'code';
  return null;
}

/** The message as the owner's phone shows it, with a sample code of the configured length. */
export function smsPreview(text: string, code = '482913'.slice(0, OTP_LIMITS.codeLength)): string {
  return text.split(OTP_CODE_PLACEHOLDER).join(code);
}

/** GSM-7 basic set (+ the extension table, counted double), enough to tell Latin texts from UCS-2 ones. */
const GSM7 = /^[@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà^{}\\[~\]|€]*$/;
const GSM7_EXT = /[\^{}\\[~\]|€]/g;

export interface SmsSize {
  /** characters as the network counts them (GSM-7 extension characters count 2) */
  length: number;
  unicode: boolean;
  parts: number;
}

export function smsSize(message: string): SmsSize {
  const unicode = !GSM7.test(message);
  const length = unicode ? [...message].length : message.length + (message.match(GSM7_EXT)?.length ?? 0);
  const [single, multi] = unicode ? [70, 67] : [160, 153];
  const parts = length === 0 ? 0 : length <= single ? 1 : Math.ceil(length / multi);
  return { length, unicode, parts };
}

/** The portal's channel orders an admin can pick (platform_settings.otp.portalChannels). */
export const PORTAL_CHANNEL_CHOICES = [['whatsapp', 'sms'], ['sms', 'whatsapp'], ['whatsapp'], ['sms']] as const;
export type PortalChannelChoice = (typeof PORTAL_CHANNEL_CHOICES)[number];

export const channelChoiceKey = (c: readonly string[]): string => c.join('_');
