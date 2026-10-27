/** «الصورة الشخصية» (people.ts): the avatar's letters, the staff name's rules, the photo's URLs. */
import { describe, expect, it } from 'vitest';
import { AVATAR_PATH_RE, avatarSrc, initialsOf, normalizeStaffName } from '../src/people.js';

const ch = (code: number) => String.fromCharCode(code);
const HEX = 'ab'.repeat(32);
const PATH = `/files/t7/u/ab/${HEX}-256.webp`;

describe('initialsOf', () => {
  it('one letter for an Arabic name, two for a Latin one (one for a single word)', () => {
    expect(initialsOf('أحمد محمد')).toBe('أ');
    expect(initialsOf('منى')).toBe('م');
    expect(initialsOf('Mona Adel')).toBe('MA');
    expect(initialsOf('  sara  ')).toBe('S');
    expect(initialsOf('mona adel ali')).toBe('MA');
  });

  it('skips a title in front: «أ.», «د.», «م.», «الأستاذ», «Mr.», «Dr», «Eng.»', () => {
    expect(initialsOf('أ. سمير علي')).toBe('س');
    expect(initialsOf('د. منى')).toBe('م');
    expect(initialsOf('أ.د. خالد')).toBe('خ');
    expect(initialsOf('د/ هالة')).toBe('ه');
    expect(initialsOf('الأستاذ محمود')).toBe('م');
    expect(initialsOf('Mr. John Smith')).toBe('JS');
    expect(initialsOf('Dr Ahmed Ali')).toBe('AA');
    expect(initialsOf('Eng. Omar')).toBe('O');
    // a title alone is still a name
    expect(initialsOf('أ.')).toBe('أ');
  });

  it('Unicode-aware: words without a letter are skipped; null for nothing', () => {
    expect(initialsOf('🙂 mona')).toBe('M');
    expect(initialsOf('2026 Omar')).toBe('O');
    expect(initialsOf('')).toBeNull();
    expect(initialsOf('   ')).toBeNull();
    expect(initialsOf(null)).toBeNull();
    expect(initialsOf('123 🙂')).toBeNull();
  });
});

describe('normalizeStaffName', () => {
  it('NFC, one space per run of spaces (tabs, new lines, no-break spaces), trimmed', () => {
    expect(normalizeStaffName('  أحمد   محمد ')).toBe('أحمد محمد');
    expect(normalizeStaffName('أحمد\tعلي\nحسن')).toBe('أحمد علي حسن');
    expect(normalizeStaffName(`Mona${ch(0xa0)}Adel`)).toBe('Mona Adel');
    expect(normalizeStaffName(`Jose${ch(0x301)}`)).toBe(`Jos${ch(0xe9)}`);
  });

  it('2 to 120 characters, at least one letter', () => {
    expect(normalizeStaffName('')).toBeNull();
    expect(normalizeStaffName('أ')).toBeNull();
    expect(normalizeStaffName(' م ')).toBeNull();
    expect(normalizeStaffName('مى')).toBe('مى');
    expect(normalizeStaffName('ب'.repeat(120))).toHaveLength(120);
    expect(normalizeStaffName('ب'.repeat(121))).toBeNull();
    expect(normalizeStaffName('12')).toBeNull();
    expect(normalizeStaffName(undefined)).toBeNull();
  });

  it('refuses control, bidi and zero-width characters (one name must not look like another)', () => {
    for (const code of [0x0, 0x7, 0x7f, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x202a, 0x202b, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069, 0x061c, 0x2060, 0xfeff, 0xad, 0x2028, 0x2029, 0xe000]) {
      expect(normalizeStaffName(`أحمد${ch(code)} محمد`), code.toString(16)).toBeNull();
    }
  });
});

describe('avatarSrc', () => {
  it('the 256 or 64 px file of a stored path, on the CDN when there is one', () => {
    expect(AVATAR_PATH_RE.test(PATH)).toBe(true);
    expect(avatarSrc(PATH, 256, null)).toBe(PATH);
    expect(avatarSrc(PATH, 64, null)).toBe(`/files/t7/u/ab/${HEX}-64.webp`);
    expect(avatarSrc(PATH, 64, 'https://cdn.example/')).toBe(`https://cdn.example/files/t7/u/ab/${HEX}-64.webp`);
    expect(avatarSrc(PATH, 256, 'https://cdn.example')).toBe(`https://cdn.example${PATH}`);
  });

  it('null without a photo, or for anything that is not an avatar\'s path', () => {
    expect(avatarSrc(null, 64, null)).toBeNull();
    expect(avatarSrc('', 256, null)).toBeNull();
    for (const bad of [`/files/t7/ab/${HEX}-256.webp`, `/files/t7/u/ab/${HEX}-64.webp`, `/files/t7/u/../${HEX}-256.webp`, 'javascript:alert(1)', `https://evil.example${PATH}`]) {
      expect(avatarSrc(bad, 64, 'https://cdn.example'), bad).toBeNull();
    }
  });
});
