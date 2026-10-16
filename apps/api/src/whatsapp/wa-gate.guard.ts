/**
 * The WhatsApp gate (wa-0, the lead's; global, registered in AuthModule right after PortalAuthGuard). It acts only on
 * routes carrying WA_GATE (auth/decorators.ts) and leaves every other route exactly as before:
 *   manage (@WaManage, /api/whatsapp/*)  the platform made WhatsApp Business AVAILABLE to the center, else 404
 *          `wa_unavailable`;
 *   chat   (@ChatApi, /api/chat/*)       the inbox is ON (wa-state.ts `chat`), else 404 `chat_disabled`;
 *   disconnect (@WaDisconnect, DELETE /api/whatsapp/settings)  available, or un-listed while the center still holds a
 *          connection (its wa_routes row / saved credentials: it frees its number), else 404 `wa_unavailable`;
 *   erase  (@ChatErase, DELETE /api/chat/conversations/:id)    available (the inbox on or off), else 404 `chat_disabled`.
 * The staff token (JwtAuthGuard, before it), the center's access mode (SubscriptionAccessGuard) and @Can
 * (PermissionsGuard, after it) apply as on every staff route; the work packages' handlers add canManageWhatsApp /
 * canReadChat / canReplyChat (never a teacher-limited user) and the owner-only notice.
 */
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { WA_GATE, type WaGate } from '../auth/decorators.js';
import { ctx } from '../core/tenancy/tenant-context.js';
import { platformDb } from '../db/platform-db.js';
import type { TenantConn } from '../db/types.js';
import { waError } from './wa-http.js';
import { waAvailable, waState } from './wa-state.js';

/** Does the center still hold a connection (its platform route, or credentials saved in wa_settings)? Never throws. */
async function stillConnected(db: TenantConn, tenantId: number): Promise<boolean> {
  try {
    const route = await platformDb().execute(sql`select 1 from wa_routes where tenant_id = ${tenantId} limit 1`);
    if (route.rows.length) return true;
    const own = await db.execute(sql`select 1 from wa_settings where id = 1 and (phone_number_id is not null or token_enc is not null)`);
    return own.rows.length > 0;
  } catch {
    return false;
  }
}

@Injectable()
export class WaGateGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const gate = this.reflector.getAllAndOverride<WaGate | undefined>(WA_GATE, [context.getHandler(), context.getClass()]);
    if (!gate) return true;
    const c = ctx();
    const db = c.tx ?? c.db;
    const closed = gate === 'manage' || gate === 'disconnect' ? 'wa_unavailable' : 'chat_disabled';
    if (c.kind !== 'tenant' || !c.tenant || !db) throw waError(closed);
    if (gate === 'manage' || gate === 'erase') {
      if (!(await waAvailable(c.tenant.id))) throw waError(closed);
      return true;
    }
    if (gate === 'disconnect') {
      if (await waAvailable(c.tenant.id)) return true;
      // un-listed: «إلغاء الربط» only while the center still holds a connection (it frees its number)
      if (await stillConnected(db, c.tenant.id)) return true;
      throw waError(closed);
    }
    if (!(await waState(db, c.tenant, { withKinds: false })).chat) throw waError(closed);
    return true;
  }
}
