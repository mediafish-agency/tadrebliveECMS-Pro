/**
 * Initial data of a new center database, in ONE transaction (all or nothing), idempotent:
 * an existing center_settings row means the seed already ran.
 */
import { SEEDED_ROLES, e164ToLocal, type Lang } from '@ecms/shared';
import { eq } from 'drizzle-orm';
import { SEED_GRADES, SEED_PLANS, SEED_SEQUENCES } from '../db/seed-data.js';
import { centerSettings, grades, paymentPlans, roles, sequences, userRoles, userSettings, users } from '../db/tenant.schema.js';
import type { TenantDb } from '../db/types.js';

export interface OwnerSeed {
  name: string;
  /** E.164 (+201XXXXXXXXX); the login is the local form 01XXXXXXXXX */
  phone: string;
  passwordHash: string;
  /**
   * The owner's language (user_settings.lang): a self-serve owner's signup language (signups.lang, migration 0004).
   * Absent = the column default `ar` (console centers, signups from before 0004).
   */
  lang?: Lang;
  /**
   * The owner's users.token_version (center-wipe.ts: a reset rebuilds the owner above the old database's highest one, so no
   * access token of the old center verifies). Absent = the column default 0 (a new center).
   */
  tokenVersion?: number;
}

export interface SeedInput {
  nameAr: string;
  nameEn: string | null;
  owner: OwnerSeed;
}

export async function seedTenant(db: TenantDb, input: SeedInput): Promise<{ seeded: boolean }> {
  return db.transaction(async (tx) => {
    const existing = await tx.select({ id: centerSettings.id }).from(centerSettings).where(eq(centerSettings.id, 1)).limit(1);
    if (existing.length) return { seeded: false };

    await tx.insert(roles).values(SEEDED_ROLES.map((r) => ({ key: r.key, nameAr: r.nameAr, nameEn: r.nameEn, permissions: r.permissions, isSystem: true }))).onConflictDoNothing();
    const [ownerRole] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.key, 'owner')).limit(1);

    const login = e164ToLocal(input.owner.phone);
    await tx.insert(users).values({
      name: input.owner.name, login, phone: input.owner.phone, passwordHash: input.owner.passwordHash, isOwner: true,
      ...(input.owner.tokenVersion ? { tokenVersion: input.owner.tokenVersion } : {}),
    }).onConflictDoNothing();
    const [owner] = await tx.select({ id: users.id }).from(users).where(eq(users.login, login)).limit(1);
    if (!owner || !ownerRole) throw new Error('seed: owner user/role missing');
    await tx.insert(userRoles).values({ userId: owner.id, roleId: ownerRole.id }).onConflictDoNothing();
    await tx.insert(userSettings).values({ userId: owner.id, ...(input.owner.lang === 'en' || input.owner.lang === 'ar' ? { lang: input.owner.lang } : {}) }).onConflictDoNothing();

    await tx.insert(grades).values(SEED_GRADES);
    const plans = await tx.insert(paymentPlans).values(SEED_PLANS).returning({ id: paymentPlans.id });
    await tx.insert(sequences).values(SEED_SEQUENCES).onConflictDoNothing();
    await tx.insert(centerSettings).values({ id: 1, nameAr: input.nameAr, nameEn: input.nameEn, phone: input.owner.phone, defaultPlanId: plans[0]?.id ?? null });
    return { seeded: true };
  });
}
