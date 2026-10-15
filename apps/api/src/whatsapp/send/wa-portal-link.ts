/**
 * OWNER: M2 (sending). The portal login link sent through the center's own WhatsApp Business number
 * (PortalLoginLinkCreate.send; portal/auth/portal-staff.service.ts issueLink calls it after the link is created).
 *
 * Sent only while the `portal_link` kind is `api` now (WhatsApp active, the center not locked, the daily cap not reached,
 * the `portal_link` template of the current set approved) and the number has not stopped messages; otherwise null — the
 * panel uses the returned `message` with wa.me exactly as before. Window open → the same text as the wa.me message
 * (portalLinkMessage, the guardian's language) as free text with the template as altPayload; closed → the `portal_link`
 * template (Arabic; the link in the BODY so its `#t=` fragment survives). Queued through M1's outbox (source
 * `portal_link`, idem key `portal_link:<linkId>`); the worker sends it after the commit.
 *
 * The login token is a credential for 24 hours: the STORED text (wa_messages.body, the conversation's preview) carries
 * the link with its token masked (`#t=…`) — the inbox never shows a usable link; only the outbox payload Meta receives
 * holds it (no API reads it; purged with the outbox rows).
 */
import type { PortalLoginLinkResponse } from '@ecms/shared';
import { runInTx } from '../../core/tenancy/tenant-context.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { waOutbox, waReady } from '../core/index.js';
import { approvedKinds, chooseBody, optedOut, windowOpen } from './wa-body.js';
import { apiReady, capUsed } from './wa-send.service.js';

export interface PortalLinkSend {
  linkId: number;
  studentId: number;
  phoneE164: string;
  /** the absolute login URL (the token in its fragment) */
  url: string;
  /** the center's Arabic name (the template's {{center}}) */
  centerAr: string;
  /** the wa.me message (portalLinkMessage in the guardian's language): the free text of an open window */
  message: string;
  userId: number | null;
}

/** The stored form of a text carrying a login link: the token masked. */
export const maskLoginToken = (text: string): string => text.replace(/#t=[A-Za-z0-9_-]+/g, '#t=…');

/** Send the login link (see the file comment): the message and its status, or null (not sent: wa.me). */
export async function sendPortalLink(conn: TenantConn, tenant: TenantRecord, i: PortalLinkSend): Promise<NonNullable<PortalLoginLinkResponse['sent']> | null> {
  const [state, approved] = await Promise.all([waReady(conn, tenant), approvedKinds(conn)]);
  if (!apiReady(state, approved, 'portal_link') || state.capLeft <= 0) return null;
  if (await optedOut(conn, i.phoneE164)) return null;
  if ((await capUsed(conn, state)) >= state.dailyCap) return null;
  const body = chooseBody({
    templateKind: 'portal_link', vars: { center: i.centerAr, link: i.url }, freeText: i.message, windowOpen: await windowOpen(conn, i.phoneE164),
    redact: maskLoginToken,
  });
  const q = await runInTx((tx) => waOutbox.queueMessage(tx, {
    purpose: 'portal_link', idemKey: `portal_link:${i.linkId}`, phoneE164: i.phoneE164, kind: body.kind, body: body.body,
    templateKind: body.templateKind, templateName: body.templateName, templateLanguage: body.templateLanguage, payload: body.payload,
    altPayload: body.altPayload, alt: body.alt, studentId: i.studentId, ref: { kind: 'portal_link', linkId: i.linkId }, sentBy: i.userId, interactive: true,
  }, tenant));
  return { messageId: q.messageId, status: 'pending' };
}
