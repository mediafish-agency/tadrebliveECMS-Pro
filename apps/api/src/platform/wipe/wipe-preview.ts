/**
 * The console's «منطقة الخطر» preview of a center (GET API.platform.tenantWipePreview; center-wipe.ts TenantWipePreview):
 * what a reset or a delete would remove (the counts, read-only from the center's own database — null when it is not
 * reachable), whether its website is published and WhatsApp connected, the billing facts a delete acts on (the live
 * invoice / order it voids, a payment reference that refuses it, the invoices it keeps), which actions its status
 * allows, the live or resumable job, and an archived center's delete (date, reason). No personal data.
 */
import { Injectable } from '@nestjs/common';
import type { TenantWipePreview } from '@ecms/shared';
import { and, count, desc, eq } from 'drizzle-orm';
import { invoicePaymentPending } from '../../commerce/billing/issuer.js';
import { orderPaymentPending } from '../../commerce/billing/orders/order-issuer.js';
import { SubscriptionBilling } from '../../commerce/lifecycle/subscription-billing.js';
import { platformDb, withClient } from '../../db/platform-db.js';
import { env } from '../../config/env.js';
import { saasInvoices, saasSubscriptions, sitePublications, tenants, tenantWipes, waRoutes } from '../../db/platform.schema.js';
import { tableError } from '../../core/http/errors.js';
import { TENANT_WIPE_ERRORS } from '@ecms/shared';
import { tenantDatabaseExists } from './db-guard.js';
import { readWipeCounts } from './wipe-facts.js';
import { isResumable, wipeDto } from './wipe.service.js';

@Injectable()
export class WipePreviewService {
  constructor(private readonly billing: SubscriptionBilling) {}

  async preview(tenantId: number): Promise<TenantWipePreview> {
    const db = platformDb();
    const [t] = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    if (!t) throw tableError(TENANT_WIPE_ERRORS, 'wipe_not_found');
    const [jobs, [site], [wa], [sub], [inv]] = await Promise.all([
      db.select().from(tenantWipes).where(eq(tenantWipes.tenantId, t.id)).orderBy(desc(tenantWipes.id)).limit(1),
      db.select({ published: sitePublications.published }).from(sitePublications).where(eq(sitePublications.tenantId, t.id)),
      db.select({ status: waRoutes.status }).from(waRoutes).where(eq(waRoutes.tenantId, t.id)),
      db.select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, t.id)),
      db.select({ n: count() }).from(saasInvoices).where(eq(saasInvoices.tenantId, t.id)),
    ]);
    let counts: TenantWipePreview['counts'] = null;
    if (t.status === 'active' || t.status === 'suspended') {
      try {
        if (await withClient(env().PLATFORM_DB, 'ecms-wipe', (c) => tenantDatabaseExists(c, t))) counts = await readWipeCounts(t.dbName);
      } catch {
        counts = null;
      }
    }
    const [liveInvoice, liveOrder] = sub ? await Promise.all([this.billing.liveInvoice(db, sub.id), this.billing.liveOrder(db, sub.id)]) : [null, null];
    const newest = jobs[0] ?? null;
    const live = newest && (newest.state === 'queued' || newest.state === 'running' || isResumable(newest, t.status, newest.id)) ? newest : null;
    const archivedBy = t.status === 'archived'
      ? (await db.select().from(tenantWipes).where(and(eq(tenantWipes.tenantId, t.id), eq(tenantWipes.kind, 'delete'), eq(tenantWipes.state, 'done')))
        .orderBy(desc(tenantWipes.id)).limit(1))[0] ?? null
      : null;
    const busy = !!live || t.status === 'resetting';
    return {
      tenantId: t.id, slug: t.slug, status: t.status, counts, sitePublished: !!site?.published, whatsappConnected: wa?.status === 'active',
      billing: {
        subscriptionState: sub?.state ?? null, billingMode: sub?.billingMode ?? null,
        liveOffer: liveInvoice ? { kind: 'invoice', number: liveInvoice.number } : liveOrder ? { kind: 'order', number: liveOrder.number } : null,
        paymentPending: (!!liveInvoice && invoicePaymentPending(liveInvoice)) || (!!liveOrder && orderPaymentPending(liveOrder)),
        invoices: Number(inv?.n ?? 0),
      },
      canReset: !busy && (t.status === 'active' || t.status === 'suspended'),
      canDelete: !busy && (t.status === 'active' || t.status === 'suspended' || t.status === 'failed'),
      live: live ? wipeDto(live, isResumable(live, t.status, live.id)) : null,
      archived: archivedBy ? { at: (archivedBy.finishedAt ?? archivedBy.updatedAt).toISOString(), reason: archivedBy.reason } : t.status === 'archived' ? { at: t.updatedAt.toISOString(), reason: null } : null,
    };
  }
}
