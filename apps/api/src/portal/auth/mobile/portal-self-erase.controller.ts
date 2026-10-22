/**
 * «حذف حسابي في البوابة» (P8-A2; docs/PHASE8-APPS-PLAN.md §2.3; Apple 5.1.1(v): a portal identity is created at the first
 * sign-in, so the app offers its deletion) — POST PORTAL_APP_PATHS.erase `{confirm: true}` → 204, @PortalApi({notice:
 * false}) (callable before the privacy notice), a `p:` or `m:p:` token, 404 mobile_disabled while the center is not
 * listed in `apps.mobile` (P8-Q). The caller's OWN identity only, through the staff's erase (portal/data/
 * portal-erase.ts): a phone identity — its sessions, devices, notifications, access log and login links at this center
 * (no block, the center's extra-number records kept; its attempts and codes KEPT: they count its limits); a code identity —
 * eraseCodeIdentity(). The center's student records are never touched. The token dies at its next call (its identity is
 * gone: 401 token_invalid); the number may sign in again while a student is linked to it (a new identity, the notice again).
 */
import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Throttle } from '@nestjs/throttler';
import { MOBILE_ERRORS, PortalSelfEraseSchema } from '@ecms/shared';
import { appsMobileListed } from '../../../auth/apps-state.js';
import { PortalApi } from '../../../auth/decorators.js';
import { tableError } from '../../../core/http/errors.js';
import { ZodPipe } from '../../../core/http/zod.pipe.js';
import { currentTenant } from '../../../core/tenancy/tenant-context.js';
import { PORTAL_ACCESS_RESOLVER, currentPortal, type PortalAccessResolver } from '../../contracts.js';
import { eraseCodeIdentity, erasePortalPhone } from '../../data/portal-erase.js';

/** The audit's reason of a self-erase (never shown to the guardian; the staff's audit list reads it). */
export const SELF_ERASE_REASON = 'حذف صاحب الرقم حسابه من تطبيق ECMS Pro';

const NOBODY: PortalAccessResolver = { studentIdsFor: async () => [], linksFor: async () => [] };

@PortalApi({ notice: false })
@Controller('api/portal/me')
export class PortalSelfEraseController {
  private resolver: PortalAccessResolver | undefined;

  constructor(private readonly moduleRef: ModuleRef) {}

  @Post('erase')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(204)
  async erase(@Body(new ZodPipe(PortalSelfEraseSchema)) _body: unknown): Promise<void> {
    // the app's route: closed with the app (D12) — 404 mobile_disabled while `apps.mobile` does not list the center (P8-Q)
    if (!(await appsMobileListed(currentTenant().id))) throw tableError(MOBILE_ERRORS, 'mobile_disabled');
    const p = currentPortal();
    if (p.phoneE164) {
      await erasePortalPhone(currentTenant().id, { phone: p.phoneE164, reason: SELF_ERASE_REASON, block: false, contacts: false }, { userId: null, self: true }, this.accessResolver());
    } else {
      await eraseCodeIdentity(p.identityId);
    }
  }

  private accessResolver(): PortalAccessResolver {
    if (!this.resolver) {
      try {
        this.resolver = this.moduleRef.get<PortalAccessResolver>(PORTAL_ACCESS_RESOLVER, { strict: false }) ?? NOBODY;
      } catch {
        this.resolver = NOBODY;
      }
    }
    return this.resolver;
  }
}
