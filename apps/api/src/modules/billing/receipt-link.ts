/**
 * The public link of a receipt (the QR on the paper): `https://<slug>.<TENANT_BASE_DOMAIN>/r/<token>`. Always the
 * center's own subdomain, never a custom domain, so a printed QR keeps working when a custom domain lapses.
 */
import { randomBytes } from 'node:crypto';
import { RECEIPT_TOKEN_RE } from '@ecms/shared';
import { env, isProd } from '../../config/env.js';
import { primaryDomainFor, publicUrl } from '../../core/tenancy/host.js';
import type { TenantRecord } from '../../db/types.js';

export { RECEIPT_TOKEN_RE };

/** 128 random bits as 22 base64url characters. */
export function newReceiptToken(): string {
  return randomBytes(16).toString('base64url');
}

/** Origin of the center's web app: https in production; the dev web server (DEV_WEB_PORT, 4300) otherwise. */
export function receiptLinkBase(tenant: Pick<TenantRecord, 'slug'>): string {
  const e = env();
  return publicUrl(primaryDomainFor(tenant.slug, e.TENANT_BASE_DOMAIN), isProd(), e.DEV_WEB_PORT);
}

export function receiptPublicUrl(tenant: Pick<TenantRecord, 'slug'>, token: string): string {
  return `${receiptLinkBase(tenant)}/r/${token}`;
}
