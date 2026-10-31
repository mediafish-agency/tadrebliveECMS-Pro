/**
 * Engine hooks of `lead` and `lead-activity` (the /admin lead list, board and activities; run inside the engine's
 * runInPlatformTx):
 *  - lead: a phone is stored in E.164 and belongs to one lead (409 lead_phone_exists names it); `closed_at` follows the status (won / lost / spam close a lead, reopening clears
 *    it); every status change appends a `status` activity by the admin who made it;
 *  - lead-activity: `inbound` is the server's (recordLead), never logged by hand; stamped with the signed-in admin; a `due_at` becomes the lead's next follow-up when it is later
 *    than the current one (or the lead has none).
 */
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { LEAD_CLOSED_STATUSES, normalizeEgMobile, type LeadStatus } from '@ecms/shared';
import { and, eq, isNull, lt, ne, or } from 'drizzle-orm';
import { apiError } from '../../core/http/errors.js';
import { maybeUser } from '../../core/tenancy/tenant-context.js';
import { leadActivities, leads } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { registerHooks, type Values } from '../../registry/hooks.js';

const isClosed = (s: unknown): boolean => (LEAD_CLOSED_STATUSES as readonly unknown[]).includes(s);
const adminId = (): number | null => {
  const u = maybeUser();
  return u?.kind === 'platform' ? u.id : null;
};

function normalizePhone(values: Values): Values {
  const out = { ...values };
  if (typeof out['phoneE164'] === 'string' && out['phoneE164']) out['phoneE164'] = normalizeEgMobile(out['phoneE164']) ?? out['phoneE164'];
  return out;
}

async function assertPhoneFree(tx: PlatformConn, values: Values, id: number | null): Promise<void> {
  const phone = values['phoneE164'];
  if (typeof phone !== 'string' || !phone) return;
  const [other] = await tx.select({ number: leads.number }).from(leads)
    .where(id === null ? eq(leads.phoneE164, phone) : and(eq(leads.phoneE164, phone), ne(leads.id, id))).limit(1);
  if (other) {
    throw apiError(409, 'lead_phone_exists', {
      ar: `رقم المحمول مسجل بالفعل في العميل المحتمل ${other.number}`,
      en: `This mobile number already belongs to lead ${other.number}`,
    });
  }
}

export function registerLeadHooks(): void {
  registerHooks<PlatformConn>('lead', {
    async beforeCreate(values, tx) {
      const out = normalizePhone(values);
      await assertPhoneFree(tx, out, null);
      if (isClosed(out['status'])) out['closedAt'] = new Date();
      return out;
    },
    async beforeUpdate(id, values, tx) {
      const out = normalizePhone(values);
      await assertPhoneFree(tx, out, id);
      if ('status' in out) {
        const [cur] = await tx.select({ status: leads.status, closedAt: leads.closedAt }).from(leads).where(eq(leads.id, id)).limit(1);
        if (cur && cur.status !== out['status']) out['closedAt'] = isClosed(out['status']) ? (cur.closedAt ?? new Date()) : null;
      }
      return out;
    },
    async afterUpdate(row, changed, tx) {
      if (!('status' in changed)) return;
      await tx.insert(leadActivities).values({ leadId: row.id, adminId: adminId(), kind: 'status', body: String(changed['status'] as LeadStatus) });
    },
  });

  registerHooks<PlatformConn>('lead-activity', {
    async beforeCreate(values, tx) {
      if (values['kind'] === 'inbound') throw apiError(422, 'lead_activity_kind', { ar: 'لا يمكن تسجيل هذا النوع يدويًا', en: 'This kind cannot be logged by hand' });
      const out: Values = { ...values, adminId: adminId(), at: new Date() };
      const due = out['dueAt'];
      if (due instanceof Date || typeof due === 'string') {
        const at = new Date(due);
        if (!Number.isNaN(at.getTime()) && typeof out['leadId'] === 'number') {
          await tx.update(leads).set({ nextFollowUpAt: at, updatedAt: new Date() })
            .where(and(eq(leads.id, out['leadId']), or(isNull(leads.nextFollowUpAt), lt(leads.nextFollowUpAt, at))));
        }
      }
      return out;
    },
    beforeUpdate(_id, values) {
      const out = { ...values };
      delete out['adminId'];
      delete out['at'];
      return out;
    },
  });
}

/** Registers the hooks at boot (CommerceModule). */
@Injectable()
export class LeadHooks implements OnModuleInit {
  onModuleInit(): void {
    registerLeadHooks();
  }
}
