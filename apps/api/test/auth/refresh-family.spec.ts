/** Review finding 2 (no-migration part): refresh families remember the token_version they were issued for. */
import { describe, expect, it } from 'vitest';
import { familyTokenVersion, isStaleFamily, newFamilyId } from '../../src/auth/refresh-tokens.js';

describe('refresh token families carry the token_version of the sign-in', () => {
  it('stamps and reads the version', () => {
    const f = newFamilyId(7);
    expect(f).toMatch(/^[0-9a-f-]{36}\.v7$/);
    expect(familyTokenVersion(f)).toBe(7);
    expect(newFamilyId(7)).not.toBe(f);
    expect(familyTokenVersion(newFamilyId(0))).toBe(0);
    expect(familyTokenVersion(newFamilyId(2_147_483_647))).toBe(2_147_483_647);
  });

  it('a family issued before a token_version bump is stale', () => {
    expect(isStaleFamily(newFamilyId(3), 3)).toBe(false);
    expect(isStaleFamily(newFamilyId(3), 4)).toBe(true);
  });

  it('legacy (unstamped) families are judged by revocation alone', () => {
    expect(familyTokenVersion('0b6b8c55-4f43-4a4e-9a51-1a4b7c7a2f10')).toBeNull();
    expect(isStaleFamily('0b6b8c55-4f43-4a4e-9a51-1a4b7c7a2f10', 9)).toBe(false);
  });
});
