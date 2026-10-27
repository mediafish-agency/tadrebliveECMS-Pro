/** «الصورة الشخصية» storage paths (modules/users/avatar-storage.ts): this center's `t<id>/u/<aa>/<hex64>-{256,64}.webp` only. */
import { describe, expect, it } from 'vitest';
import { AVATAR_PATH_RE } from '@ecms/shared';
import { avatarPublicPath, avatarRel, avatarRelRe, avatarRelsOf, newAvatarName } from '../../src/modules/users/avatar-storage.js';

const HEX = 'ab'.repeat(32);

describe('avatar storage paths', () => {
  it('a fresh random 256-bit name per upload; both sizes beside each other; the public path the row keeps', () => {
    const a = newAvatarName();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(newAvatarName()).not.toBe(a);
    expect(avatarRel(7, HEX, 256)).toBe(`t7/u/ab/${HEX}-256.webp`);
    expect(avatarRel(7, HEX, 64)).toBe(`t7/u/ab/${HEX}-64.webp`);
    expect(avatarPublicPath(7, HEX)).toBe(`/files/t7/u/ab/${HEX}-256.webp`);
    expect(AVATAR_PATH_RE.test(avatarPublicPath(1234567890, HEX))).toBe(true);
    expect(() => avatarRel(0, HEX, 256)).toThrow();
    expect(() => avatarRel(7, 'AB'.repeat(32), 256)).toThrow();
    expect(() => avatarRel(7, HEX, 128 as 64)).toThrow();
  });

  it('avatarRelRe: this center only — never another center, another directory, size or type, `..` or a sub-path', () => {
    const re = avatarRelRe(7);
    for (const ok of [`t7/u/ab/${HEX}-256.webp`, `t7/u/00/${'0f'.repeat(32)}-64.webp`]) expect(re.test(ok), ok).toBe(true);
    for (const bad of [
      `t8/u/ab/${HEX}-256.webp`, `t77/u/ab/${HEX}-256.webp`, `t7/ab/${HEX}-256.webp`, `t7/lrn/ab/${HEX}-256.webp`, `t7/u/ab/${HEX}-128.webp`,
      `t7/u/ab/${HEX}-256.png`, `t7/u/../${HEX}-256.webp`, `t7/u/ab/../../t8/u/ab/${HEX}-256.webp`, `/t7/u/ab/${HEX}-256.webp`, `t7/u/ab/${HEX}-256.webp/x`,
      `p/ab/${HEX}-256.webp`, `t7/u/AB/${HEX}-256.webp`,
    ]) expect(re.test(bad), bad).toBe(false);
  });

  it('avatarRelsOf: both files of a stored path of this center, nothing for anything else', () => {
    expect(avatarRelsOf(7, `/files/t7/u/ab/${HEX}-256.webp`)).toEqual([`t7/u/ab/${HEX}-256.webp`, `t7/u/ab/${HEX}-64.webp`]);
    for (const bad of [null, undefined, '', `/files/t8/u/ab/${HEX}-256.webp`, `/files/t7/u/ab/${HEX}-64.webp`, `t7/u/ab/${HEX}-256.webp`, `/files/t7/u/../${HEX}-256.webp`]) {
      expect(avatarRelsOf(7, bad), String(bad)).toEqual([]);
    }
  });
});
