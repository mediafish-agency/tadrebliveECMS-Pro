/**
 * Rotating refresh tokens with reuse detection per family (pure logic over a RefreshStore; unit-tested).
 * - A token is 32 random bytes (base64url); only its sha256 is stored. 30 days.
 * - Every refresh revokes the presented token and issues a successor in the same family.
 * - Presenting an already-rotated token revokes the whole family (theft signal) — except within a short
 *   grace window while the family still has a live successor (two tabs refreshing at the same moment).
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';

export const REFRESH_TTL_MS = 30 * 24 * 3600_000;
export const REUSE_GRACE_MS = 10_000;

export interface RefreshSession {
  id: number;
  subjectId: number;
  familyId: string;
  expiresAt: Date;
  revokedAt: Date | null;
}

export interface SessionMeta {
  ip?: string | null;
  userAgent?: string | null;
}

export interface RefreshStore {
  find(tokenHash: string): Promise<RefreshSession | null>;
  insert(row: { subjectId: number; familyId: string; tokenHash: string; expiresAt: Date } & SessionMeta): Promise<void>;
  /** Revoke if still active; true when THIS call revoked it (atomic compare-and-set). */
  revoke(id: number, at: Date): Promise<boolean>;
  revokeFamily(familyId: string, at: Date): Promise<void>;
  revokeSubject(subjectId: number, at: Date): Promise<void>;
  familyHasLiveSession(familyId: string, now: Date): Promise<boolean>;
}

export interface IssuedToken {
  token: string;
  expiresAt: Date;
  familyId: string;
}

export type RotateResult =
  | ({ ok: true; subjectId: number } & IssuedToken)
  | { ok: false; reason: 'invalid' | 'expired' | 'reused' };

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');
export const newRefreshToken = (): string => randomBytes(32).toString('base64url');

export class RefreshTokens {
  constructor(private readonly store: RefreshStore, private readonly now: () => Date = () => new Date()) {}

  async issue(subjectId: number, meta: SessionMeta = {}, familyId: string = randomUUID()): Promise<IssuedToken> {
    const token = newRefreshToken();
    const expiresAt = new Date(this.now().getTime() + REFRESH_TTL_MS);
    await this.store.insert({ subjectId, familyId, tokenHash: hashToken(token), expiresAt, ...meta });
    return { token, expiresAt, familyId };
  }

  async rotate(token: string, meta: SessionMeta = {}): Promise<RotateResult> {
    const now = this.now();
    const s = await this.store.find(hashToken(token));
    if (!s) return { ok: false, reason: 'invalid' };
    if (s.revokedAt) return this.onRevokedPresented(s, now, meta);
    if (s.expiresAt.getTime() <= now.getTime()) {
      await this.store.revoke(s.id, now);
      return { ok: false, reason: 'expired' };
    }
    if (!(await this.store.revoke(s.id, now))) {
      // lost a race with a concurrent rotation of the same token
      return this.onRevokedPresented({ ...s, revokedAt: now }, now, meta);
    }
    return { ok: true, subjectId: s.subjectId, ...(await this.issue(s.subjectId, meta, s.familyId)) };
  }

  /** Logout: kill the family this token belongs to (that device's login). */
  async revoke(token: string): Promise<void> {
    const s = await this.store.find(hashToken(token));
    if (s) await this.store.revokeFamily(s.familyId, this.now());
  }

  /** Password change / deactivation: kill every session of the subject. */
  revokeAll(subjectId: number): Promise<void> {
    return this.store.revokeSubject(subjectId, this.now());
  }

  private async onRevokedPresented(s: RefreshSession, now: Date, meta: SessionMeta): Promise<RotateResult> {
    const age = now.getTime() - (s.revokedAt?.getTime() ?? 0);
    const benignRace = age <= REUSE_GRACE_MS && s.expiresAt.getTime() > now.getTime() && (await this.store.familyHasLiveSession(s.familyId, now));
    if (benignRace) return { ok: true, subjectId: s.subjectId, ...(await this.issue(s.subjectId, meta, s.familyId)) };
    await this.store.revokeFamily(s.familyId, now);
    return { ok: false, reason: 'reused' };
  }
}
