import { describe, expect, it } from 'vitest';
import { firstNameAr } from '../src/eg/arabic.js';
import { normalizeScanText, scanKeyChar } from '../src/eg/keyboard.js';
import { SEEDED_ROLES, type PermUser } from '../src/perms.js';
import { KIOSK_PERM, POS_PERMS, canCollectAtPos, canKioskCheckIn, canUsePos, isKioskOnly } from '../src/pos.js';
import { canSeeBalances } from '../src/reminders.js';

describe('normalizeScanText (a scan typed through the Arabic (101) layout)', () => {
  it('maps the unshifted Arabic letters back to their keys: «سف00001» → ST00001', () => {
    expect(normalizeScanText('سف00001')).toBe('ST00001');
  });

  it('maps the shifted layer, tashkeel and the lam-alef ligatures (never strips tashkeel first): «ٍلإ00001» → ST00001', () => {
    expect(normalizeScanText('ٍلإ00001')).toBe('ST00001');
    // Shift+G = لأ, B = لا, Shift+B = لآ; the presentation forms too
    expect(normalizeScanText('لألالآ')).toBe('GBB');
    expect(normalizeScanText('ﻹﻷﻻ')).toBe('TGB');
    // ل alone is G, ا alone is H (only the pair is a ligature)
    expect(normalizeScanText('ل1ا')).toBe('G1H');
  });

  it('turns Arabic-Indic and Persian digits into Latin ones', () => {
    expect(normalizeScanText('ST٠٠٠٠١')).toBe('ST00001');
    expect(normalizeScanText('سف۰۰۰۰۱')).toBe('ST00001');
    expect(normalizeScanText('٠١٠١٢٣٤٥٦٧٨')).toBe('01012345678');
  });

  it('leaves text without Arabic letters as it is: «2024/15», Latin codes, their case', () => {
    expect(normalizeScanText('2024/15')).toBe('2024/15');
    expect(normalizeScanText('st00001')).toBe('st00001');
    expect(normalizeScanText('A-1.2(3)')).toBe('A-1.2(3)');
  });

  it('maps the Arabic layout\'s punctuation only when the text has Arabic letters (mirrored parentheses, Shift+L = /)', () => {
    expect(normalizeScanText('س/')).toBe('SL');
    expect(normalizeScanText('س)(')).toBe('S()');
    expect(normalizeScanText('س][')).toBe('SDF');
    // a single pass: «,» (Shift+,) → «<», never chained on to «{»
    expect(normalizeScanText('س,<')).toBe('S<{');
  });

  it('drops bidi marks and zero-width characters, and trims', () => {
    expect(normalizeScanText('  ‏ST00001‎⁦ ')).toBe('ST00001');
    expect(normalizeScanText('‫سف00001‬\r\n')).toBe('ST00001');
    expect(normalizeScanText(null)).toBe('');
    expect(normalizeScanText('')).toBe('');
  });
});

describe('scanKeyChar (KeyboardEvent.code on the US layout, whatever layout is active)', () => {
  it('letters follow Shift; digits and the numpad', () => {
    expect(scanKeyChar('KeyS', true)).toBe('S');
    expect(scanKeyChar('KeyS', false)).toBe('s');
    expect(scanKeyChar('Digit0', false)).toBe('0');
    expect(scanKeyChar('Digit9', true)).toBe('(');
    expect(scanKeyChar('Digit1', true)).toBe('!');
    expect(scanKeyChar('Numpad7', false)).toBe('7');
    expect(scanKeyChar('Numpad7', true)).toBe('7');
    expect(scanKeyChar('NumpadSubtract', false)).toBe('-');
  });

  it('punctuation keys, unshifted and shifted', () => {
    expect(scanKeyChar('Minus', false)).toBe('-');
    expect(scanKeyChar('Minus', true)).toBe('_');
    expect(scanKeyChar('Slash', false)).toBe('/');
    expect(scanKeyChar('Period', true)).toBe('>');
    expect(scanKeyChar('Space', false)).toBe(' ');
  });

  it('keys that type nothing a code holds give null (Enter / Tab end the scan)', () => {
    for (const code of ['Enter', 'NumpadEnter', 'Tab', 'ShiftLeft', 'ArrowLeft', 'F5', 'Escape', 'Backspace', '']) expect(scanKeyChar(code, false), code).toBeNull();
  });

  it('a scan of «ST00001» key by key gives the code', () => {
    const keys: [string, boolean][] = [['KeyS', true], ['KeyT', true], ...'00001'.split('').map((d): [string, boolean] => [`Digit${d}`, false])];
    expect(keys.map(([c, s]) => scanKeyChar(c, s)).join('')).toBe('ST00001');
  });
});

describe('firstNameAr', () => {
  it('the first word of the name', () => {
    expect(firstNameAr('يوسف محمد أحمد')).toBe('يوسف');
    expect(firstNameAr('  مريم   علي ')).toBe('مريم');
    expect(firstNameAr('أحمد')).toBe('أحمد');
  });

  it('keeps compound given names whole', () => {
    expect(firstNameAr('عبد الرحمن خالد محمود')).toBe('عبد الرحمن');
    expect(firstNameAr('عبد الله محمد')).toBe('عبد الله');
    expect(firstNameAr('أبو بكر سامي')).toBe('أبو بكر');
    expect(firstNameAr('ابو بكر سامي')).toBe('ابو بكر');
    expect(firstNameAr('نور الدين حسن')).toBe('نور الدين');
    expect(firstNameAr('زين العابدين علي')).toBe('زين العابدين');
    expect(firstNameAr('عبدالرحمن خالد')).toBe('عبدالرحمن');
  });

  it('a following «ال…» word that is a father\'s name stays out; tatweel removed; empty → \'\'', () => {
    expect(firstNameAr('محمد السيد علي')).toBe('محمد');
    expect(firstNameAr('محمـــد علي')).toBe('محمد');
    expect(firstNameAr('')).toBe('');
    expect(firstNameAr(null)).toBe('');
  });
});

const user = (perms: string[], roles: string[] = ['x'], isOwner = false): PermUser => ({ isOwner, roles, perms });
const seeded = (key: string): PermUser => ({ isOwner: key === 'owner', roles: [key], perms: SEEDED_ROLES.find((r) => r.key === key)!.permissions });

describe('POS / kiosk access rules', () => {
  it('isKioskOnly: every permission is kiosk:checkin, never the owner, never an empty list', () => {
    expect(isKioskOnly(seeded('kiosk'))).toBe(true);
    expect(isKioskOnly(user([KIOSK_PERM]))).toBe(true);
    expect(isKioskOnly({ isOwner: false, roles: ['kiosk'], perms: new Set([KIOSK_PERM]) })).toBe(true);
    expect(isKioskOnly(user([KIOSK_PERM, 'student:read']))).toBe(false);
    expect(isKioskOnly(user([]))).toBe(false);
    expect(isKioskOnly(user([KIOSK_PERM], ['owner'], true))).toBe(false);
    expect(isKioskOnly(seeded('owner'))).toBe(false);
    expect(isKioskOnly(null)).toBe(false);
    for (const key of ['admin', 'secretary', 'accountant', 'teacher', 'assistant']) expect(isKioskOnly(seeded(key)), key).toBe(false);
  });

  it('canUsePos: any of attendance:mark / payment:collect / exam:mark / book:sell', () => {
    expect(POS_PERMS).toEqual(['attendance:mark', 'payment:collect', 'exam:mark', 'book:sell']);
    for (const key of ['owner', 'admin', 'secretary', 'accountant', 'teacher', 'assistant']) expect(canUsePos(seeded(key)), key).toBe(true);
    expect(canUsePos(seeded('kiosk'))).toBe(false);
    expect(canUsePos(user(['student:read']))).toBe(false);
    expect(canUsePos(user(['exam:mark']))).toBe(true);
    expect(canUsePos(undefined)).toBe(false);
  });

  it('canCollectAtPos: payment:collect and never a teacher-limited user', () => {
    for (const key of ['owner', 'admin', 'secretary', 'accountant']) expect(canCollectAtPos(seeded(key)), key).toBe(true);
    for (const key of ['teacher', 'assistant', 'kiosk']) expect(canCollectAtPos(seeded(key)), key).toBe(false);
    expect(canCollectAtPos(user(['payment:collect'], ['teacher']))).toBe(false);
    expect(canCollectAtPos(user(['payment:collect'], ['teacher', 'accountant']))).toBe(false);
    expect(canCollectAtPos(user(['payment:collect'], ['custom']))).toBe(true);
    // whoever may collect at the desk may see the dues it prefills
    for (const key of ['owner', 'admin', 'secretary', 'accountant']) expect(canSeeBalances(seeded(key)), key).toBe(true);
  });

  it('canKioskCheckIn: the kiosk role, the owner and the administrator; no other staff role', () => {
    expect(canKioskCheckIn(seeded('kiosk'))).toBe(true);
    expect(canKioskCheckIn(seeded('owner'))).toBe(true);
    expect(canKioskCheckIn(seeded('admin'))).toBe(true);
    expect(isKioskOnly(seeded('admin'))).toBe(false);
    for (const key of ['secretary', 'accountant', 'teacher', 'assistant']) expect(canKioskCheckIn(seeded(key)), key).toBe(false);
  });
});
