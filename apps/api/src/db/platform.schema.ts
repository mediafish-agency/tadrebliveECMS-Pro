/**
 * Control-plane database (ecms_platform). Single file on purpose (drizzle-kit loads it standalone).
 * TS property names are camelCase; columns are snake_case via `casing: 'snake_case'`.
 */
import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, bigint } from 'drizzle-orm/pg-core';

const ts = () => timestamp({ withTimezone: true });

export const tenants = pgTable('tenants', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  slug: text().notNull().unique(),
  nameAr: text().notNull(),
  nameEn: text(),
  status: text().$type<'provisioning' | 'active' | 'suspended' | 'failed' | 'archived'>().notNull().default('provisioning'),
  dbName: text().notNull().unique(),
  plan: text().$type<'trial' | 'basic' | 'pro'>().notNull().default('trial'),
  ownerName: text(),
  ownerPhone: text(),
  limits: jsonb().$type<Record<string, number>>().notNull().default({}),
  settings: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  provisionSteps: jsonb().$type<{ step: string; state: string }[]>().notNull().default([]),
  schemaVersion: bigint({ mode: 'number' }).notNull().default(0),
  migratedAt: ts(),
  migrationError: text(),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
});

/**
 * A host a center answers on. Custom domains start as a pending claim (verified_at null) with a random
 * verify_token; the claim is verified once DNS proves that the domain's owner backs THIS center
 * (TXT `_ecms-verify.<domain>` = `ecms-verify=<token>`, see platform/dns-check.ts). Several centers may hold a
 * pending claim on the same domain (one each); only one verified row per domain can exist. verify_token is null
 * for primary subdomains (auto-verified) and for rows created before tokens existed (assigned on first use).
 */
export const tenantDomains = pgTable('tenant_domains', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  tenantId: integer().notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  domain: text().notNull(),
  kind: text().$type<'subdomain' | 'custom'>().notNull().default('subdomain'),
  isPrimary: boolean().notNull().default(false),
  verifiedAt: ts(),
  verifyToken: text(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  uniqueIndex('tenant_domains_verified_domain_uq').on(t.domain).where(sql`${t.verifiedAt} is not null`),
  uniqueIndex('tenant_domains_domain_tenant_uq').on(t.domain, t.tenantId),
  index('tenant_domains_tenant_idx').on(t.tenantId),
]);

export const platformAdmins = pgTable('platform_admins', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  name: text().notNull(),
  email: text().notNull().unique(),
  passwordHash: text().notNull(),
  tokenVersion: integer().notNull().default(0),
  failedLogins: integer().notNull().default(0),
  lockedUntil: ts(),
  lastLoginAt: ts(),
  settings: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  active: boolean().notNull().default(true),
  createdAt: ts().notNull().defaultNow(),
});

export const platformSessions = pgTable('platform_sessions', {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  adminId: integer().notNull().references(() => platformAdmins.id, { onDelete: 'cascade' }),
  tokenHash: text().notNull().unique(),
  familyId: text().notNull(),
  expiresAt: ts().notNull(),
  revokedAt: ts(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [index('platform_sessions_family_idx').on(t.familyId)]);

export const platformAudit = pgTable('platform_audit', {
  id: bigint({ mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  at: ts().notNull().defaultNow(),
  adminId: integer(),
  tenantId: integer(),
  action: text().notNull(),
  details: jsonb().$type<Record<string, unknown>>(),
  ip: text(),
}, (t) => [index('platform_audit_at_idx').on(sql`${t.at} desc`)]);
