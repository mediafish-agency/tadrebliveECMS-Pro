/**
 * Forget a wiped center everywhere in this process (center-wipe.ts): when a reset's database is rebuilt and when a delete
 * archives the center — and once when the job starts (its status is `resetting`: the gate answers 503 at once). The
 * caches the engine can name: the host resolver (every host of the center, and the hosts given), the principals of its
 * users (an old access token's user is gone), the limits, the WhatsApp routes and configuration listeners (the
 * center-route OTP readiness among them), the menu badges, the LMS catalog, the live notification streams (closed with
 * `bye suspended`: no reconnect), the activity sweep's memory, the TLS «no» answers of its hosts. The others — learning
 * embeds' domains, the video worker's records and opened keys, the push and WhatsApp wake-ups, the site refresher's
 * maps, today's sessions — are the onTenantWiped hooks (core/tenancy/tenant-wiped.ts). Never throws.
 */
import { Logger } from '@nestjs/common';
import { invalidateUserCache } from '../../auth/user-cache.js';
import { bumpTenantLimits } from '../../core/limits/limits.js';
import { forgetTenantActivity } from '../../core/tenancy/tenant-activity.js';
import type { TenantResolver } from '../../core/tenancy/tenant-resolver.service.js';
import { tenantWiped, type WipedTenant } from '../../core/tenancy/tenant-wiped.js';
import { invalidateCatalog } from '../../modules/lms/lms-catalog.js';
import { invalidateBadgeCache } from '../../modules/notifications/badge-cache.js';
import { notificationHub } from '../../modules/notifications/hub.js';
import { waConfigChanged } from '../../whatsapp/core/wa-listeners.js';
import { invalidateWaRoutes } from '../../whatsapp/core/wa-routes.js';
import { forgetTlsDenial } from '../tls-ask.controller.js';

const log = new Logger('Wipe');

export function forgetTenantEverywhere(resolver: Pick<TenantResolver, 'invalidateTenant' | 'invalidateHost'>, t: WipedTenant, hosts: readonly string[] = []): void {
  const steps: [string, () => unknown][] = [
    ['resolver', () => {
      resolver.invalidateTenant(t.id);
      for (const h of hosts) resolver.invalidateHost(h);
    }],
    ['tls', () => hosts.forEach((h) => forgetTlsDenial(h))],
    ['users', () => invalidateUserCache(t.id)],
    ['limits', () => bumpTenantLimits(t.id)],
    ['whatsapp', () => {
      invalidateWaRoutes(t.id);
      waConfigChanged(t.id);
    }],
    ['badges', () => invalidateBadgeCache(t.id)],
    ['lms', () => invalidateCatalog(t.id)],
    ['streams', () => notificationHub().closeTenant(t.id, 'suspended')],
    ['activity', () => forgetTenantActivity(t.id)],
    ['hooks', () => tenantWiped(t)],
  ];
  for (const [name, fn] of steps) {
    try {
      fn();
    } catch (e) {
      log.warn({ msg: 'forgetting a wiped center failed', step: name, tenantId: t.id, err: e instanceof Error ? e.message : String(e) });
    }
  }
}
