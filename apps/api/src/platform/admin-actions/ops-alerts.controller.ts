/**
 * «تحتاج متابعة»: acknowledging an open ops alert (ops-alert:ack). The engine model `ops-alert` is read-only, so this
 * is the only write: it closes the alert (the next occurrence opens a new one, platform/ops-alerts.ts) and is audited.
 * Acknowledging an alert that is already closed answers it unchanged.
 */
import { Controller, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import type { PlatformAlertItem } from '@ecms/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { Can, PlatformApi } from '../../auth/decorators.js';
import { apiError } from '../../core/http/errors.js';
import { currentUser, runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { opsAlerts } from '../../db/platform.schema.js';
import { consoleAudit } from './console-audit.js';

export const OPS_ALERT_ACK = 'ops-alert:ack';

/** The acknowledged alert (PlatformAlertItem + who / when). */
export interface PlatformAlertAckResponse extends PlatformAlertItem {
  ackedAt: string;
  ackedBy: number | null;
}

const notFound = () => apiError(404, 'alert_not_found', { ar: 'هذا التنبيه غير موجود', en: 'Alert not found' });

@PlatformApi()
@Controller('api/platform/ops-alerts')
export class OpsAlertsController {
  /** POST /api/platform/ops-alerts/:id/ack */
  @Post(':id/ack')
  @HttpCode(200)
  @Can(OPS_ALERT_ACK)
  ack(@Param('id', new ParseIntPipe({ errorHttpStatusCode: 404 })) id: number): Promise<PlatformAlertAckResponse> {
    const user = currentUser();
    return runInPlatformTx(async (tx) => {
      const [closed] = await tx.update(opsAlerts).set({ ackedAt: sql`now()`, ackedBy: user.id })
        .where(and(eq(opsAlerts.id, id), isNull(opsAlerts.ackedAt))).returning();
      const row = closed ?? (await tx.select().from(opsAlerts).where(eq(opsAlerts.id, id)))[0];
      if (!row) throw notFound();
      if (closed) await consoleAudit(tx, 'ops_alert.acked', { alertId: id, kind: row.kind, subject: row.subject });
      return {
        id: row.id, kind: row.kind, severity: row.severity, subject: row.subject, firstAt: row.firstAt.toISOString(), lastAt: row.lastAt.toISOString(),
        count: row.count, details: row.details, ackedAt: row.ackedAt!.toISOString(), ackedBy: row.ackedBy,
      };
    });
  }
}
