/**
 * PORTAL_PLAY_VERIFIER (L-V1; portal/contracts.ts PortalPlayVerifier; docs/PHASE9-LMS-PLAN.md §4.5): PortalAuthGuard's
 * check of a `@PortalPlay()` request (a learner's playlists and keys) once the portal is found OPEN:
 *   - the session exists for THIS center (memory, else its mirror after a restart) and is a student's (never a staff
 *     preview's);
 *   - the ticket `t` is this session's for this URL (master / the rendition / the key group): a URL from another
 *     session, a forged or a missing ticket → false;
 *   - a bearer, WHEN SENT, is a portal token of this center for the session's identity (and its device family): a native
 *     HLS player (an iPhone without MSE) sends none, which is why the ticket and the session's liveness are the gate.
 * false = 404 learn_not_found (no oracle: the same answer for a missing session and a bad ticket). The session is left on
 * the request for the handler, which answers liveness (409 / 410) and the key rules (429).
 */
import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { ctx } from '../../core/tenancy/tenant-context.js';
import type { TenantConn } from '../../db/types.js';
import type { PortalPlayVerifier } from '../../portal/contracts.js';
import { PortalTokens } from '../../portal/portal-token.js';
import { bearerToken } from '../../auth/guards/jwt-auth.guard.js';
import { PlayService, type PlaySession } from './play.service.js';
import { verifyPlayTicket, type TicketKind } from './tickets.js';

const SESSION = Symbol('lrn-play-session');

/** The session PlayVerifier found for this request. */
export function verifiedSession(req: Request): PlaySession | undefined {
  return (req as unknown as Record<symbol, PlaySession | undefined>)[SESSION];
}

/** The ticket kind and group of a play URL's params (`rendition` / `group`). */
export function ticketOf(params: Record<string, string | undefined>): { kind: TicketKind; group: number } | null {
  if (params['group'] !== undefined) return /^\d{1,5}$/.test(params['group']) ? { kind: 'k', group: Number(params['group']) } : null;
  if (params['rendition'] !== undefined) return /^(?:1080p|720p|480p|360p)$/.test(params['rendition']) ? { kind: `r:${params['rendition']}`, group: -1 } : null;
  return { kind: 'm', group: -1 };
}

@Injectable()
export class PlayVerifier implements PortalPlayVerifier {
  constructor(private readonly play: PlayService, private readonly tokens: PortalTokens) {}

  async verify(req: Request): Promise<boolean> {
    const c = ctx();
    const db = (c.tx ?? c.db) as unknown as TenantConn | null;
    if (c.kind !== 'tenant' || !c.tenant || !db) return false;
    const sid = String(req.params['sid'] ?? '');
    const t = ticketOf(req.params as Record<string, string | undefined>);
    if (!t || !verifyPlayTicket(sid, t.kind, t.group, req.query['t'])) return false;
    const s = await this.play.sessionFor(db, c.tenant, sid);
    if (!s || s.studentId === null) return false;
    const token = bearerToken(req);
    if (token) {
      try {
        const claims = await this.tokens.verify(token, c.tenant.id);
        if (claims.identityId !== s.identityId || (s.familyId && claims.familyId !== s.familyId)) return false;
      } catch {
        return false;
      }
    }
    (req as unknown as Record<symbol, PlaySession>)[SESSION] = s;
    return true;
  }
}
