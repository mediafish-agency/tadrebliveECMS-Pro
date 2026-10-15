/**
 * The WhatsApp gate (wa-0, the lead's; global, registered in AuthModule right after PortalAuthGuard). It acts only on
 * routes carrying WA_GATE (auth/decorators.ts) and leaves every other route exactly as before:
 *   manage (@WaManage, /api/whatsapp/*)  the platform made WhatsApp Business AVAILABLE to the center, else 404
 *          `wa_unavailable`;
 *   chat   (@ChatApi, /api/chat/*)       the inbox is ON (wa-state.ts `chat`), else 404 `chat_disabled`.
 * The staff token (JwtAuthGuard, before it), the center's access mode (SubscriptionAccessGuard) and @Can
 * (PermissionsGuard, after it) apply as on every staff route; the work packages' handlers add canManageWhatsApp /
 * canReadChat / canReplyChat (never a teacher-limited user) and the owner-only notice.
 */
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { WA_GATE, type WaGate } from '../auth/decorators.js';
import { ctx } from '../core/tenancy/tenant-context.js';
import { waError } from './wa-http.js';
import { waAvailable, waState } from './wa-state.js';

@Injectable()
export class WaGateGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const gate = this.reflector.getAllAndOverride<WaGate | undefined>(WA_GATE, [context.getHandler(), context.getClass()]);
    if (!gate) return true;
    const c = ctx();
    const db = c.tx ?? c.db;
    const closed = gate === 'manage' ? 'wa_unavailable' : 'chat_disabled';
    if (c.kind !== 'tenant' || !c.tenant || !db) throw waError(closed);
    if (gate === 'manage') {
      if (!(await waAvailable(c.tenant.id))) throw waError(closed);
      return true;
    }
    if (!(await waState(db, c.tenant, { withKinds: false })).chat) throw waError(closed);
    return true;
  }
}
