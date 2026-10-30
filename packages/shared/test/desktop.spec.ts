import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PLATFORM_SETTINGS, PC_CODE_ALPHABET, PC_CODE_RE, PC_TOKEN_RE, PcHeartbeatSchema, PcRedeemSchema, SEEDED_ROLES, canManagePcs, desktopVersionStatus, formatPcCode,
  normalizePcCode, parsePlatformSetting, type PermUser,
} from '../src/index.js';

describe('the approval code as a person types it', () => {
  it('reads upper or lower case, spaces, hyphens, Arabic digits, and the look-alike letters', () => {
    expect(normalizePcCode('ABCD1234')).toBe('ABCD1234');
    expect(normalizePcCode('abcd-1234')).toBe('ABCD1234');
    expect(normalizePcCode('  abcd 1234 ')).toBe('ABCD1234');
    expect(normalizePcCode('abcd-١٢٣٤')).toBe('ABCD1234');
    expect(normalizePcCode('‏ABCD-1234‎')).toBe('ABCD1234');
    // I, L → 1; O → 0 (Crockford): a person can't tell them apart on paper
    expect(normalizePcCode('ILO0-ABCD')).toBe('1100ABCD');
  });

  it('refuses everything else', () => {
    for (const bad of ['', 'ABC', 'ABCD12345', 'ABCD-123U', 'ABCD 12!4', 'كود', 'x'.repeat(40), null, 12345678, undefined]) {
      expect(normalizePcCode(bad), String(bad)).toBeNull();
    }
  });

  it('the alphabet has what the pattern takes, and nothing a person misreads', () => {
    expect(PC_CODE_ALPHABET).toHaveLength(32);
    expect(new Set(PC_CODE_ALPHABET).size).toBe(32);
    expect(PC_CODE_ALPHABET).not.toMatch(/[ILOU]/);
    expect(`${PC_CODE_ALPHABET.slice(0, 8)}`).toMatch(PC_CODE_RE);
    expect(formatPcCode('ABCD1234')).toBe('ABCD-1234');
  });
});

describe('the app\'s requests', () => {
  it('a redeem takes the code in any typed form and a real version; nothing else', () => {
    expect(PcRedeemSchema.parse({ code: 'abcd-1234', appVersion: '0.3.0' })).toEqual({ code: 'ABCD1234', appVersion: '0.3.0' });
    for (const body of [{ code: 'abc', appVersion: '0.3.0' }, { code: 'ABCD1234', appVersion: 'x' }, { code: 'ABCD1234' }, { code: 'ABCD1234', appVersion: '0.3.0', extra: 1 }]) {
      expect(PcRedeemSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
    expect(PcHeartbeatSchema.safeParse({ appVersion: '0.3.0' }).success).toBe(true);
    expect(PcHeartbeatSchema.safeParse({ appVersion: '0.3' }).success).toBe(false);
  });

  it('the device token has one shape', () => {
    expect(`pcd_${'A'.repeat(43)}`).toMatch(PC_TOKEN_RE);
    expect(`pcd_${'A'.repeat(42)}`).not.toMatch(PC_TOKEN_RE);
    expect(`xxx_${'A'.repeat(43)}`).not.toMatch(PC_TOKEN_RE);
  });
});

describe('who approves PCs', () => {
  const user = (roles: string[], perms: string[], isOwner = false): PermUser => ({ roles, perms, isOwner });
  const seeded = (key: string) => SEEDED_ROLES.find((r) => r.key === key)!;

  it('the owner and the seeded admin; no other seeded role', () => {
    expect(canManagePcs(user(['owner'], ['*'], true))).toBe(true);
    expect(seeded('admin').permissions).toContain('pc:manage');
    expect(canManagePcs(user(['admin'], seeded('admin').permissions))).toBe(true);
    for (const r of SEEDED_ROLES.filter((x) => !['owner', 'admin'].includes(x.key))) {
      expect(r.permissions, r.key).not.toContain('pc:manage');
      expect(canManagePcs(user([r.key], r.permissions)), r.key).toBe(false);
    }
  });

  it('never a teacher-limited user, whatever a role grants', () => {
    expect(canManagePcs(user(['teacher'], ['pc:manage']))).toBe(false);
    expect(canManagePcs(user(['teacher'], ['*']))).toBe(false);
    expect(canManagePcs(null)).toBe(false);
  });
});

describe('the minimum desktop version', () => {
  it('force below a valid minimum, ok at or above it', () => {
    expect(desktopVersionStatus('0.3.0', '0.2.9')).toBe('force');
    expect(desktopVersionStatus('0.3.0', '0.3.0')).toBe('ok');
    expect(desktopVersionStatus('0.3.0', '0.10.0')).toBe('ok');
  });

  it('anything missing or malformed is ok: an outage or a typo must never lock a center out', () => {
    for (const [min, version] of [[null, '0.2.0'], ['0.3.0', null], ['x', '0.2.0'], ['0.3.0', 'x'], [undefined, undefined]] as const) {
      expect(desktopVersionStatus(min, version)).toBe('ok');
    }
  });

  it('the setting starts with no minimum and the links off, and refuses a bad version', () => {
    expect(DEFAULT_PLATFORM_SETTINGS.desktop_release).toEqual({ min: null, downloads: false });
    expect(parsePlatformSetting('desktop_release', { min: '0.3.0', downloads: true })).toEqual({ min: '0.3.0', downloads: true });
    expect(parsePlatformSetting('desktop_release', { min: 'soon', downloads: true })).toBeNull();
  });
});
