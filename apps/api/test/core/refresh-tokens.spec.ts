import { describe, expect, it } from 'vitest';
import { hashToken, RefreshTokens, REFRESH_TTL_MS, REUSE_GRACE_MS, type RefreshSession, type RefreshStore } from '../../src/auth/refresh-tokens.js';

class MemoryStore implements RefreshStore {
  rows: (RefreshSession & { tokenHash: string })[] = [];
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
  async revokeFamily(familyId: string, at: Date) {
    for (const r of this.rows) if (r.familyId === familyId && !r.revokedAt) r.revokedAt = at;
  }
  async revokeSubject(subjectId: number, at: Date) {
    for (const r of this.rows) if (r.subjectId === subjectId && !r.revokedAt) r.revokedAt = at;
  }
  async familyHasLiveSession(familyId: string, now: Date) {
    return this.rows.some((r) => r.familyId === familyId && !r.revokedAt && r.expiresAt > now);
  }
  live() {
    return this.rows.filter((r) => !r.revokedAt);
  }
}

function setup() {
  let now = new Date('2026-10-03T10:00:00Z');
  const store = new MemoryStore();
  const tokens = new RefreshTokens(store, () => now);
  return { store, tokens, advance: (ms: number) => (now = new Date(now.getTime() + ms)) };
}

describe('refresh token rotation', () => {
  it('stores only the hash and rotates within the family', async () => {
    const { store, tokens } = setup();
    const first = await tokens.issue(7);
    expect(store.rows[0]!.tokenHash).toBe(hashToken(first.token));
    expect(JSON.stringify(store.rows)).not.toContain(first.token);
    const r = await tokens.rotate(first.token);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.subjectId).toBe(7);
    expect(r.token).not.toBe(first.token);
    expect(r.familyId).toBe(first.familyId);
    expect(store.live()).toHaveLength(1);
    expect(store.live()[0]!.tokenHash).toBe(hashToken(r.token));
  });

  it('detects reuse of a rotated token and revokes the whole family', async () => {
    const { store, tokens, advance } = setup();
    const first = await tokens.issue(7);
    const second = await tokens.rotate(first.token);
    advance(REUSE_GRACE_MS + 1);
    expect(await tokens.rotate(first.token)).toEqual({ ok: false, reason: 'reused' });
    expect(store.live()).toHaveLength(0);
    if (second.ok) expect((await tokens.rotate(second.token)).ok).toBe(false);
  });

  it('tolerates two tabs refreshing at the same moment (grace window)', async () => {
    const { store, tokens, advance } = setup();
    const first = await tokens.issue(7);
    const a = await tokens.rotate(first.token);
    advance(2000);
    const b = await tokens.rotate(first.token);
    expect(a.ok && b.ok).toBe(true);
    expect(store.live()).toHaveLength(2);
  });

  it('does not resurrect a logged-out family inside the grace window', async () => {
    const { tokens } = setup();
    const first = await tokens.issue(7);
    await tokens.revoke(first.token);
    expect(await tokens.rotate(first.token)).toEqual({ ok: false, reason: 'reused' });
  });

  it('rejects unknown and expired tokens', async () => {
    const { tokens, advance } = setup();
    expect(await tokens.rotate('nope')).toEqual({ ok: false, reason: 'invalid' });
    const t = await tokens.issue(7);
    advance(REFRESH_TTL_MS + 1);
    expect(await tokens.rotate(t.token)).toEqual({ ok: false, reason: 'expired' });
  });

  it('keeps families independent and revokeAll ends every session of the user', async () => {
    const { store, tokens, advance } = setup();
    const laptop = await tokens.issue(7);
    const phone = await tokens.issue(7);
    const other = await tokens.issue(8);
    await tokens.rotate(laptop.token);
    advance(REUSE_GRACE_MS + 1);
    await tokens.rotate(laptop.token); // theft on the laptop family only
    expect((await tokens.rotate(phone.token)).ok).toBe(true);
    await tokens.revokeAll(7);
    expect(store.live().map((r) => r.subjectId)).toEqual([8]);
    expect((await tokens.rotate(other.token)).ok).toBe(true);
  });
});
