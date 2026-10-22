/**
 * The portal's gate (p4-0, the lead's; global, registered in AuthModule right after JwtAuthGuard). It acts only on
 * routes carrying PORTAL_GATE (auth/decorators.ts) and leaves every other route exactly as before:
 *   public  (@PortalPublic, /api/portal/auth/*)  the portal must be OPEN for this center (portal-state.ts), else 404
 *           `portal_disabled`;
 *   session (@PortalApi, the rest of /api/portal) OPEN, then a PORTAL Bearer token (PortalTokens.verify, audience
 *           `p:<tenantId>`: a staff token is 401 token_invalid), an identity that exists, is active (401 portal_revoked)
 *           and is at the token's token_version (401 token_revoked), whose refresh FAMILY (the token's `fam`, its
 *           device's sign-in) is still live — a portal_sessions row of that family and identity, not revoked, not
 *           expired — else 401 token_revoked: logout, «تسجيل الخروج من الأجهزة الأخرى», ending one device, the 5-session
 *           cap and refresh-token reuse end the device's access AT ONCE, not when its ≤ 15-minute token expires;
 *           then the students it sees NOW through PORTAL_ACCESS_RESOLVER (none → 401 portal_no_access), then — unless
 *           @PortalApi({notice: false}) — the current privacy notice accepted (403 portal_notice_required).
 *           → ctx().portal (PortalPrincipal);
 *           ctx().user stays unset, so no staff check ever passes on a portal request;
 *   staff   (@PortalStaff, /api/portal-admin/*)   the platform made the portal AVAILABLE to the center, else 404
 *           `portal_disabled` (the staff token and @Can are checked as on every staff route);
 *   play    (@PortalPlay, Phase 9 P2: /api/portal/learn/play/:sid/{*.m3u8,k/:g})  OPEN, then L-V1's PORTAL_PLAY_VERIFIER
 *           (the ticket and the live session; a bearer is optional) — none (P1) or false → 404 learn_not_found.
 * Phase 9 (p9-0 + L-A2's scope hunk): the identity's two scopes (data/access.service.ts identityReach): `studentIds` =
 * the follow scope (a code identity follows nobody), `learnerIds` = the study scope while «التعلّم» is open for the
 * center; the guard answers portal_no_access only when both scopes are empty.
 * The resolver is A7's provider, found lazily (ModuleRef, not strict); without one, nobody sees anything.
 * Phase 8 (P8-A2): the «ECMS Pro» app's portal token (audience `m:p:<tenantId>`, claims fam + dev) is accepted too: the
 * SAME round trip also reads its device — portal_devices of the family, the identity and the claimed public id, not
 * revoked, before its absolute cap — and the platform setting `apps.mobile` must still list the center (cached 60 s):
 * either missing → 401 token_revoked. Then ctx().device (kind `portal`) and ctx().app (the app's headers when they
 * parse). A `p:` token reads null there; its checks are exactly as before.
 */
import { type CanActivate, type ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ModuleRef, Reflector } from '@nestjs/core';
import { PORTAL_PRIVACY_NOTICE } from '@ecms/shared';
import { eq, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { PORTAL_GATE, PORTAL_NOTICE, type PortalGate } from '../auth/decorators.js';
import { bearerToken } from '../auth/guards/jwt-auth.guard.js';
import { ctx } from '../core/tenancy/tenant-context.js';
import { portalIdentities } from '../db/tenant.schema.js';
import { learnError } from '../learning/learning-http.js';
import { appsMobileListed } from '../auth/apps-state.js';
import { appRequestOf } from '../auth/mobile/app-request.js';
import { PORTAL_ACCESS_RESOLVER, PORTAL_PLAY_VERIFIER, type PortalAccessResolver, type PortalPlayVerifier } from './contracts.js';
import { identityReach } from './data/access.service.js';
import { portalError } from './portal-http.js';
import { portalState } from './portal-state.js';
import { PortalTokens } from './portal-token.js';

@Injectable()
export class PortalAuthGuard implements CanActivate {
  private resolver: PortalAccessResolver | null | undefined;
  private playVerifier: PortalPlayVerifier | null | undefined;

  constructor(private readonly reflector: Reflector, private readonly tokens: PortalTokens, private readonly moduleRef: ModuleRef) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const targets = [context.getHandler(), context.getClass()];
    const gate = this.reflector.getAllAndOverride<PortalGate | undefined>(PORTAL_GATE, targets);
    if (!gate) return true;
    const c = ctx();
    const db = c.tx ?? c.db;
    if (c.kind !== 'tenant' || !c.tenant || !db) throw portalError('portal_disabled');
    const state = await portalState(db, c.tenant);
    if (gate === 'staff') {
      if (!state.available) throw portalError('portal_disabled');
      return true;
    }
    if (!state.open || !state.settings) throw portalError('portal_disabled');
    if (gate === 'public') return true;
    if (gate === 'play') {
      // Phase 9, P2 (@PortalPlay: playlists and keys): L-V1's verifier decides; none (P1) = nothing is served
      const verifier = this.portalPlayVerifier();
      if (!verifier || !(await verifier.verify(context.switchToHttp().getRequest<Request>()))) throw learnError('learn_not_found');
      return true;
    }

    const req = context.switchToHttp().getRequest<Request>();
    const token = bearerToken(req);
    if (!token) throw new UnauthorizedException({ code: 'unauthenticated' });
    const claims = await this.tokens.verify(token, c.tenant.id);
    const now = new Date();
    // Phase 8: an app token's device, in the same round trip (portal_devices.family_id unique); a web token reads null
    const dev = claims.devicePublicId;
    const deviceId = dev
      ? sql<number | null>`(select pd.id from portal_devices pd where pd.family_id = ${claims.familyId} and pd.identity_id = ${claims.identityId}
          and pd.public_id = ${dev}::uuid and pd.revoked_at is null and pd.hard_expires_at > ${now.toISOString()}::timestamptz)`
      : sql<number | null>`null`;
    // one round trip: the identity and whether the token's device family still has a live refresh row
    // (portal_sessions_family_idx; the same rule as RefreshStore.familyHasLiveSession, bound to this identity)
    const [identity] = await db.select({
      id: portalIdentities.id, phoneE164: portalIdentities.phoneE164, kind: portalIdentities.kind, studentId: portalIdentities.studentId, status: portalIdentities.status, tokenVersion: portalIdentities.tokenVersion,
      acceptedNoticeVersion: portalIdentities.acceptedNoticeVersion, learningNoticeVersion: portalIdentities.learningNoticeVersion,
      // (spelled out: drizzle leaves the columns of a one-table select unqualified, which a subquery would misread)
      familyLive: sql<boolean>`exists (select 1 from portal_sessions ps where ps.family_id = ${claims.familyId}
        and ps.identity_id = ${claims.identityId} and ps.revoked_at is null and ps.expires_at > ${now.toISOString()}::timestamptz)`,
      deviceId,
    }).from(portalIdentities).where(eq(portalIdentities.id, claims.identityId)).limit(1);
    if (!identity) throw new UnauthorizedException({ code: 'token_invalid' });
    if (identity.status !== 'active') throw portalError('portal_revoked');
    if (identity.tokenVersion !== claims.tokenVersion || !identity.familyLive) throw new UnauthorizedException({ code: 'token_revoked' });
    if (dev) {
      if (!identity.deviceId || !(await appsMobileListed(c.tenant.id))) throw new UnauthorizedException({ code: 'token_revoked' });
      c.device = { kind: 'portal', id: Number(identity.deviceId), publicId: dev, mode: null, familyId: claims.familyId };
      c.app ??= appRequestOf(req) ?? undefined;
    }
    // Phase 9 (L-A2): both scopes — the follow scope (studentIds: every existing route, exactly the rule before Phase 9)
    // and, while «التعلّم» is open for the center, the study scope (learnerIds); a code identity follows nobody
    const { follow: studentIds, study: learnerIds } = await identityReach(db, this.accessResolver(), identity, state.settings, c.tenant.id);
    if (!studentIds.length && !learnerIds.length) throw portalError('portal_no_access');
    const noticeExempt = this.reflector.getAllAndOverride<boolean | undefined>(PORTAL_NOTICE, targets) === false;
    if (!noticeExempt && identity.acceptedNoticeVersion !== PORTAL_PRIVACY_NOTICE.version) throw portalError('portal_notice_required');
    c.portal = {
      identityId: identity.id, phoneE164: identity.phoneE164, identityKind: identity.kind, tokenVersion: identity.tokenVersion, familyId: claims.familyId,
      acceptedNoticeVersion: identity.acceptedNoticeVersion, learningNoticeVersion: identity.learningNoticeVersion, studentIds, learnerIds,
      settings: state.settings,
    };
    return true;
  }

  private portalPlayVerifier(): PortalPlayVerifier | null {
    if (this.playVerifier === undefined) {
      try {
        this.playVerifier = this.moduleRef.get<PortalPlayVerifier>(PORTAL_PLAY_VERIFIER, { strict: false });
      } catch {
        this.playVerifier = null;
      }
    }
    return this.playVerifier;
  }

  private accessResolver(): PortalAccessResolver | null {
    if (this.resolver === undefined) {
      try {
        this.resolver = this.moduleRef.get<PortalAccessResolver>(PORTAL_ACCESS_RESOLVER, { strict: false });
      } catch {
        this.resolver = null;
      }
    }
    return this.resolver;
  }
}
