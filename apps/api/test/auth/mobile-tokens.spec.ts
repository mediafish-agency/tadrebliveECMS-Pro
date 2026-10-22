/**
 * P8-A1 — the app's tokens, unit level: TokenService (`m:t:` audience with fam + dev; several audiences; a web token
 * unchanged; a portal / other center's token refused) and RefreshTokens' app options (the 120 s grace with ONE live row;
 * the web's 10 s and two live rows unchanged; the reasons handed to the store).
 */
import { describe, expect, it } from 'vitest';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import type { DeviceRevokeReason } from '@ecms/shared';
import { RefreshTokens, REUSE_GRACE_MS, hashToken, newFamilyId, type RefreshSession, type RefreshStore } from '../../src/auth/refresh-tokens.js';
import { TokenService } from '../../src/auth/token.service.js';

const jwt = new JwtService({ secret: 'unit-secret-unit-secret-unit-secret-01' });
const tokens = new TokenService(jwt);

describe('TokenService: the app\'s m:t: tokens', () => {
  it('signMobileAccess: audience m:t:<id>, fam + dev; verifyAccess names the audience used', async () => {
    const fam = newFamilyId(3);
    const dev = randomUUID();
    const t = await tokens.signMobileAccess(7, 3, 12, fam, dev);
    expect(await tokens.verifyAccess(t, ['t:12', 'm:t:12'])).toEqual({ userId: 7, tokenVersion: 3, aud: 'm:t:12', fam, dev });
    // a web token through the same call: its audience, no fam / dev
    const web = await tokens.signAccess(7, 3, 't:12');
    expect(await tokens.verifyAccess(web, ['t:12', 'm:t:12'])).toEqual({ userId: 7, tokenVersion: 3, aud: 't:12' });
    expect(await tokens.verifyAccess(web, 't:12')).toEqual({ userId: 7, tokenVersion: 3, aud: 't:12' });
  });

  it('refused: another center, the web audience only, a portal audience, an m: token without fam or dev', async () => {
    const t = await tokens.signMobileAccess(7, 3, 12, newFamilyId(3), randomUUID());
    await expect(tokens.verifyAccess(t, ['t:13', 'm:t:13'])).rejects.toMatchObject({ response: { code: 'token_invalid' } });
    await expect(tokens.verifyAccess(t, 't:12')).rejects.toMatchObject({ response: { code: 'token_invalid' } });
    await expect(tokens.verifyAccess(t, ['p:12', 'm:p:12'])).rejects.toMatchObject({ response: { code: 'token_invalid' } });
    const bare = await jwt.signAsync({ ver: 3 }, { subject: '7', audience: 'm:t:12', expiresIn: 900, algorithm: 'HS256' });
    await expect(tokens.verifyAccess(bare, ['t:12', 'm:t:12'])).rejects.toMatchObject({ response: { code: 'token_invalid' } });
    const badDev = await jwt.signAsync({ ver: 3, fam: newFamilyId(3), dev: 'x' }, { subject: '7', audience: 'm:t:12', expiresIn: 900, algorithm: 'HS256' });
    await expect(tokens.verifyAccess(badDev, ['t:12', 'm:t:12'])).rejects.toMatchObject({ response: { code: 'token_invalid' } });
    await expect(tokens.verifyAccess(t, [])).rejects.toMatchObject({ response: { code: 'token_invalid' } });
  });
});

class MemoryStore implements RefreshStore {
  rows: (RefreshSession & { tokenHash: string })[] = [];
  reasons: { family?: string; subject?: number; reason: DeviceRevokeReason | undefined }[] = [];
  private seq = 0;
  async find(tokenHash: string) {
    return this.rows.find((r) => r.tokenHash === tokenHash) ?? null;
  }
  async insert(row: { subjectId: number; familyId: string; tokenHash: string; expiresAt: Date }) {
    this.rows.push({ id: ++this.seq, subjectId: row.subjectId, familyId: row.familyId, tokenHash: row.tokenHash, expiresAt: row.expiresAt, revokedAt: null });
  }
  async revoke(id: number, at: Date) {
    const r = this.rows.find((x) => x.id === id);
    if (!r || r.revokedAt) return false;
    r.revokedAt = at;
    return true;
  }
  async revokeFamily(familyId: string, at: Date, reason?: DeviceRevokeReason) {
    this.reasons.push({ family: familyId, reason });
    for (const r of this.rows) if (r.familyId === familyId && !r.revokedAt) r.revokedAt = at;
  }
  async revokeSubject(subjectId: number, at: Date, reason?: DeviceRevokeReason) {
    this.reasons.push({ subject: subjectId, reason });
    for (const r of this.rows) if (r.subjectId === subjectId && !r.revokedAt) r.revokedAt = at;
  }
  async familyHasLiveSession(familyId: string, now: Date) {
    return this.rows.some((r) => r.familyId === familyId && !r.revokedAt && r.expiresAt > now);
  }
  async revokeFamilyExcept(familyId: string, keep: string, at: Date) {
    for (const r of this.rows) if (r.familyId === familyId && !r.revokedAt && r.tokenHash !== keep) r.revokedAt = at;
  }
  live() {
    return this.rows.filter((r) => !r.revokedAt);
  }
}

function setup(app: boolean) {
  let now = new Date('2026-10-21T10:00:00Z');
  const store = new MemoryStore();
  const rt = new RefreshTokens(store, () => now, 30 * 24 * 3600_000, app ? { reuseGraceMs: 120_000, singleLive: true } : {});
  return { store, rt, advance: (ms: number) => (now = new Date(now.getTime() + ms)) };
}

describe('RefreshTokens: the app\'s 120 s grace with one live row', () => {
  it('a retry inside 120 s gets a new token and the lost answer\'s successor dies (one live row)', async () => {
    const { store, rt, advance } = setup(true);
    const first = await rt.issue(7, {}, newFamilyId(0));
    const lost = await rt.rotate(first.token);
    advance(90_000);
    const retry = await rt.rotate(first.token);
    expect(lost.ok && retry.ok).toBe(true);
    expect(store.live().map((r) => r.tokenHash)).toEqual([hashToken((retry as { token: string }).token)]);
  });

  it('after 120 s the old token is reuse: the family ends with reason `reuse`', async () => {
    const { store, rt, advance } = setup(true);
    const first = await rt.issue(7, {}, newFamilyId(0));
    await rt.rotate(first.token);
    advance(120_001);
    expect(await rt.rotate(first.token)).toEqual({ ok: false, reason: 'reused' });
    expect(store.live()).toHaveLength(0);
    expect(store.reasons.at(-1)).toMatchObject({ reason: 'reuse' });
  });

  it('the web is unchanged: 10 s grace, two live rows after a benign race', async () => {
    const { store, rt, advance } = setup(false);
    const first = await rt.issue(7);
    await rt.rotate(first.token);
    advance(REUSE_GRACE_MS - 1);
    expect((await rt.rotate(first.token)).ok).toBe(true);
    expect(store.live()).toHaveLength(2);
    advance(REUSE_GRACE_MS + 2);
    expect(await rt.rotate(first.token)).toEqual({ ok: false, reason: 'reused' });
  });

  it('the reasons reach the store: logout `logout`, revokeAll its own, revokeFamily `token_version` by default', async () => {
    const { store, rt } = setup(true);
    const a = await rt.issue(7, {}, newFamilyId(0));
    await rt.revoke(a.token);
    expect(store.reasons.at(-1)).toEqual({ family: a.familyId, reason: 'logout' });
    await rt.revokeAll(7, 'password');
    expect(store.reasons.at(-1)).toEqual({ subject: 7, reason: 'password' });
    await rt.revokeFamily('f');
    expect(store.reasons.at(-1)).toEqual({ family: 'f', reason: 'token_version' });
  });
});
