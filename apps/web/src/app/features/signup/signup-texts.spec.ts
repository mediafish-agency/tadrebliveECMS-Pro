import { describe, expect, it } from 'vitest';
import type { L, SignupTextsGlobal } from '@ecms/shared';
import { consentParts, fillPlaceholders, nowrap, signupText } from './signup-texts';

const l = (ar: string, en = ''): L => ({ ar, en });
const TEXTS: SignupTextsGlobal = {
  headline: l('  ابدأ تجربتك  ', 'Start'),
  subheadline: l('', ''),
  termsLabel: l('أوافق على {{terms}}.', 'I agree to the {{terms}}.'),
  privacyLabel: l('أوافق على {{privacy}}.'),
  marketingLabel: l('أرغب في تلقي الأخبار'),
  successTitle: l('مركزك جاهز'),
  successText: l('بدأت الفترة التجريبية'),
  assistedSuccessText: l('سيتصل بك فريقنا على {{phone}} لتفعيل مركزك.', 'We will call you on {{ phone }}.'),
};
const ar = (v: L) => v.ar;
const en = (v: L) => v.en;

describe('signupText: the published CMS text, else null (the i18n text applies)', () => {
  it('trims, and picks the language', () => {
    expect(signupText(TEXTS, 'headline', ar)).toBe('ابدأ تجربتك');
    expect(signupText(TEXTS, 'headline', en)).toBe('Start');
  });

  it('blank, missing in this language, or never published → null', () => {
    expect(signupText(TEXTS, 'subheadline', ar)).toBeNull();
    expect(signupText(TEXTS, 'privacyLabel', en)).toBeNull();
    expect(signupText(null, 'headline', ar)).toBeNull();
    expect(signupText(undefined, 'headline', ar)).toBeNull();
  });

  it('fills the placeholders it is given (the assisted text names the phone) and keeps the others', () => {
    expect(signupText(TEXTS, 'assistedSuccessText', ar, { phone: '010 1234 5678' })).toBe('سيتصل بك فريقنا على 010 1234 5678 لتفعيل مركزك.');
    expect(signupText(TEXTS, 'assistedSuccessText', en, { phone: '010 1234 5678' })).toBe('We will call you on 010 1234 5678.');
    expect(signupText(TEXTS, 'termsLabel', ar, { phone: 'x' })).toBe('أوافق على {{terms}}.');
  });
});

describe('fillPlaceholders', () => {
  it('replaces known names, with or without spaces, and leaves unknown ones', () => {
    expect(fillPlaceholders('{{a}} و{{ b }} و{{c}}', { a: 1, b: 'ب' })).toBe('1 وب و{{c}}');
  });
  it('a null value prints nothing; a name from the prototype is not a parameter', () => {
    expect(fillPlaceholders('[{{a}}]', { a: null })).toBe('[]');
    expect(fillPlaceholders('{{toString}}', {})).toBe('{{toString}}');
  });
});

describe('nowrap', () => {
  it('keeps the mobile on one line (no-break spaces), the bidi marks untouched', () => {
    expect(nowrap('010 1234 5678')).toBe('010\u00a01234\u00a05678');
    expect(nowrap('\u2066010\u200e 1234\u2069')).toBe('\u2066010\u200e\u00a01234\u2069');
  });
});

describe('consentParts: a consent label around its legal link', () => {
  const NAMES = { terms: 'الشروط والأحكام', privacy: 'سياسة الخصوصية', link: '' };
  it('splits at the marker; without one the link follows the text', () => {
    expect(consentParts('أوافق على {{terms}}.', '{{terms}}', NAMES)).toEqual(['أوافق على ', '.']);
    expect(consentParts('أوافق على الشروط', '{{terms}}', NAMES)).toEqual(['أوافق على الشروط ', '']);
  });
  it('the other page named in the same CMS label reads as plain text, never as a placeholder', () => {
    expect(consentParts('أوافق على {{terms}} و{{privacy}}.', '{{terms}}', NAMES)).toEqual(['أوافق على ', ' وسياسة الخصوصية.']);
    expect(consentParts('{{link}} {{terms}}', '{{terms}}', NAMES)).toEqual([' ', '']);
  });
});
