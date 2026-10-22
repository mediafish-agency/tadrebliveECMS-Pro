/**
 * Rotating refresh tokens with reuse detection per family (pure logic over a RefreshStore; unit-tested).
 * - A token is 32 random bytes (base64url); only its sha256 is stored. 30 days for staff (REFRESH_TTL_MS); the portal
 *   passes its own 60 days (portal/contracts.ts PORTAL_REFRESH_TTL_MS) — every rotation restarts it (sliding).
 * - Every refresh revokes the presented token and issues a successor in the same family.
 * - Presenting an already-rotated token revokes the whole family (theft signal) — except within a short
 *   grace window while the family still has a live successor (two tabs refreshing at the same moment).
 * - A family id records the subject's token_version at sign-in (`<uuid>.v<n>`, see newFamilyId), so a
 *   later credential reset (token_version bump) ends every older family even if a row was not revoked.
 * - Phase 8 (P8-A1, the «ECMS Pro» app's body refresh): `{reuseGraceMs, singleLive}` — a phone is ONE client per family,
 *   so the grace is longer (MOBILE_LIMITS.reuseGraceMs, 120 s: a lost answer and its retry never end the session) and a
 *   benign-race reissue revokes the family's other live rows (one live row per family). The revocations name a reason
 *   (`DeviceRevokeReason`): a store that binds devices to families (staff_devices / portal_devices) ends them with it.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DeviceRevokeReason } from '@ecms/shared';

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
  /**
   * Phase 8 (P8-A2): the portal session's label of an «ECMS Pro» app sign-in («تطبيق ECMS Pro على Android»); `null` keeps
   * the family's label (the app's refresh); absent = derived from the user agent (the web). Other stores ignore it.
   */
  deviceLabel?: string | null;
}

export interface RefreshStore {
  find(tokenHash: string): Promise<RefreshSession | null>;
  insert(row: { subjectId: number; familyId: string; tokenHash: string; expiresAt: Date } & SessionMeta): Promise<void>;
  /** Revoke if still active; true when THIS call revoked it (atomic compare-and-set). */
  revoke(id: number, at: Date): Promise<boolean>;
  /** `reason` (Phase 8): a store with app devices ends the family's device with it (default: the store's own) */
  revokeFamily(familyId: string, at: Date, reason?: DeviceRevokeReason): Promise<void>;
  revokeSubject(subjectId: number, at: Date, reason?: DeviceRevokeReason): Promise<void>;
  familyHasLiveSession(familyId: string, now: Date): Promise<boolean>;
  /** `singleLive` (Phase 8): revoke the family's live rows except the one with this token hash */
  revokeFamilyExcept?(familyId: string, keepTokenHash: string, at: Date): Promise<void>;
}

/** Phase 8 (the app's body refresh): a longer reuse grace, and one live row per family. */
export interface RefreshOptions {
  /** default REUSE_GRACE_MS (10 s, the web's two tabs) */
  reuseGraceMs?: number;
  /** a benign-race reissue revokes the family's other live rows (the store must implement revokeFamilyExcept) */
  singleLive?: boolean;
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

const FAMILY_VERSION_RE = /\.v(\d{1,10})$/;

/** New family id stamped with the subject's token_version at sign-in (kept by every rotation of the family). */
export function newFamilyId(tokenVersion: number): string {
  return `${randomUUID()}.v${tokenVersion}`;
}

/** token_version a family was issued for; null for legacy (unstamped) families. */
export function familyTokenVersion(familyId: string): number | null {
  const m = FAMILY_VERSION_RE.exec(familyId);
  return m ? Number(m[1]) : null;
}

/**
 * True when the family was issued before the subject's current token_version (password reset, CLI reset…):
 * such a refresh token must not mint new access tokens. Legacy families are judged by revocation alone.
 */
export function isStaleFamily(familyId: string, currentTokenVersion: number): boolean {
  const v = familyTokenVersion(familyId);
  return v !== null && v !== currentTokenVersion;
}

export class RefreshTokens {
  constructor(
    private readonly store: RefreshStore,
    private readonly now: () => Date = () => new Date(),
    private readonly ttlMs: number = REFRESH_TTL_MS,
    private readonly opts: RefreshOptions = {},
  ) {}

  async issue(subjectId: number, meta: SessionMeta = {}, familyId: string = randomUUID()): Promise<IssuedToken> {
    const token = newRefreshToken();
    const expiresAt = new Date(this.now().getTime() + this.ttlMs);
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
    if (s) await this.store.revokeFamily(s.familyId, this.now(), 'logout');
  }

  /** Password change / deactivation: kill every session of the subject (`reason`: its app devices', Phase 8). */
  revokeAll(subjectId: number, reason?: DeviceRevokeReason): Promise<void> {
    return this.store.revokeSubject(subjectId, this.now(), reason);
  }

  /** End one family (e.g. a family issued before the subject's current token_version). */
  revokeFamily(familyId: string, reason: DeviceRevokeReason = 'token_version'): Promise<void> {
    return this.store.revokeFamily(familyId, this.now(), reason);
  }

  private async onRevokedPresented(s: RefreshSession, now: Date, meta: SessionMeta): Promise<RotateResult> {
    const age = now.getTime() - (s.revokedAt?.getTime() ?? 0);
    const grace = this.opts.reuseGraceMs ?? REUSE_GRACE_MS;
    const benignRace = age <= grace && s.expiresAt.getTime() > now.getTime() && (await this.store.familyHasLiveSession(s.familyId, now));
    if (benignRace) {
      const issued = await this.issue(s.subjectId, meta, s.familyId);
      // one client per family (the app): the retry's token is the only live one — the lost answer's successor dies
      if (this.opts.singleLive && this.store.revokeFamilyExcept) await this.store.revokeFamilyExcept(s.familyId, hashToken(issued.token), now);
      return { ok: true, subjectId: s.subjectId, ...issued };
    }
    await this.store.revokeFamily(s.familyId, now, 'reuse');
    return { ok: false, reason: 'reused' };
  }
}
