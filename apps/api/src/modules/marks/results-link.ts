/**
 * A student's private results link (marks «الدرجات»): `https://<slug>.<TENANT_BASE_DOMAIN>/s/<token>`, on the center's
 * own subdomain like a receipt's QR (receipt-link.ts), so a link sent on WhatsApp keeps working when a custom domain
 * lapses. The token is students.results_token (22 base64url characters, RESULTS_TOKEN_RE).
 */
import { randomBytes } from 'node:crypto';
import type { TenantRecord } from '../../db/types.js';
import { receiptLinkBase } from '../billing/receipt-link.js';

/** 128 random bits as 22 base64url characters. */
export function newResultsToken(): string {
  return randomBytes(16).toString('base64url');
}

export function resultsPublicUrl(tenant: Pick<TenantRecord, 'slug'>, token: string): string {
  return `${receiptLinkBase(tenant)}/s/${token}`;
}
