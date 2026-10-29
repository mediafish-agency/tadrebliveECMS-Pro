import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { eq, inArray, sql } from 'drizzle-orm';
import type { CenterSettings, UserSettings } from '@ecms/shared';
import { API, POS_LIMITS, isTourId, mergeUserSettings as mergeShared, normalizeTourState, normalizeUserSettings } from '@ecms/shared';
import { apiError } from '../../core/http/errors.js';
import { ctx, currentTenant, currentUser, pdb, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { invalidateUserCache } from '../../auth/user-cache.js';
import { platformAdmins, tenants } from '../../db/platform.schema.js';
import { auditLog, centerLogo, centerSettings, paymentPlans, sequences, userSettings } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import type { SniffedImage } from './logo-image.js';
import type { CenterSettingsPatch, UserSettingsPatch } from './settings.schemas.js';

type CenterRow = typeof centerSettings.$inferSelect;
type UserSettingsRow = typeof userSettings.$inferSelect;
export type CenterLogoRow = typeof centerLogo.$inferSelect;

/** Content hash of the logo bytes: its ETag and the `?v=` of center_settings.logo_url (a new logo = a new URL). */
export const logoEtag = (data: Uint8Array): string => createHash('sha256').update(data).digest('base64url').slice(0, 22);
export const logoUrlFor = (etag: string): string => `${API.publicLogo}?v=${etag}`;

const CENTER_KEYS = [
  'nameAr', 'nameEn', 'logoUrl', 'brand', 'phone', 'whatsapp', 'address', 'governorate', 'weekStart', 'workingDays',
  'academicYearStart', 'academicYearEnd', 'defaultSessionMinutes', 'lateAfterMin', 'sessionHorizonDays', 'graceDays',
  'studentCodePrefix', 'receiptPrefix', 'receiptFooter', 'receiptPaper', 'paymentMethods', 'showPiasters', 'defaultPlanId',
  'waAbsenceTemplate', 'waDueTemplate', 'waResultTemplate', 'waResultStudentTemplate', 'waExamTemplate', 'waExamStudentTemplate',
  'marksRecitationEnabled', 'marksHomeworkEnabled', 'marksRecitationMax', 'marksHomeworkMax', 'selfCheckinBeforeMin',
] as const satisfies readonly (keyof CenterSettings & keyof CenterRow)[];

export function toCenterSettings(r: CenterRow): CenterSettings {
  return {
    nameAr: r.nameAr, nameEn: r.nameEn, logoUrl: r.logoUrl, brand: r.brand, phone: r.phone, whatsapp: r.whatsapp,
    address: r.address, governorate: r.governorate, currency: 'EGP', timezone: 'Africa/Cairo', weekStart: r.weekStart,
    workingDays: r.workingDays, academicYearStart: r.academicYearStart, academicYearEnd: r.academicYearEnd,
    defaultSessionMinutes: r.defaultSessionMinutes, lateAfterMin: r.lateAfterMin, sessionHorizonDays: r.sessionHorizonDays,
    graceDays: r.graceDays, studentCodePrefix: r.studentCodePrefix, receiptPrefix: r.receiptPrefix, receiptFooter: r.receiptFooter,
    receiptPaper: r.receiptPaper, paymentMethods: r.paymentMethods, showPiasters: r.showPiasters, defaultPlanId: r.defaultPlanId,
    waAbsenceTemplate: r.waAbsenceTemplate, waDueTemplate: r.waDueTemplate, waResultTemplate: r.waResultTemplate,
    waResultStudentTemplate: r.waResultStudentTemplate, waExamTemplate: r.waExamTemplate, waExamStudentTemplate: r.waExamStudentTemplate,
    marksRecitationEnabled: r.marksRecitationEnabled, marksHomeworkEnabled: r.marksHomeworkEnabled,
    marksRecitationMax: r.marksRecitationMax, marksHomeworkMax: r.marksHomeworkMax, selfCheckinBeforeMin: r.selfCheckinBeforeMin,
  };
}

/** Missing / null fields (older rows, platform JSON, `nav` stored as '{}') take the defaults. */
function fromRow(r: UserSettingsRow | undefined): UserSettings {
  if (!r) return normalizeUserSettings(null);
  const { userId: _u, updatedAt: _t, ...rest } = r;
  return normalizeUserSettings(rest);
}

/**
 * Apply a PATCH: plain fields replace, listPrefs merges per model (null deletes), notificationPrefs per field,
 * nav.open per key (null deletes; the oldest keys past NOTIF_LIMITS.navOpenKeysMax are dropped), nav.pins replaces;
 * tours: auto / invite replace, seen per tour id (null forgets one) — only real tours (isTourId), at most 300.
 * Each key is a user_settings column of the same name (patchMine writes them all).
 */
export function mergeUserSettings(current: UserSettings, patch: UserSettingsPatch): UserSettings {
  const next = mergeShared(current, patch);
  return { ...next, tours: normalizeTourState(next.tours, isTourId) };
}

const diff = (before: Record<string, unknown>, after: Record<string, unknown>, keys: readonly string[]) => {
  const out: Record<string, [unknown, unknown]> = {};
  for (const k of keys) if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) out[k] = [before[k] ?? null, after[k] ?? null];
  return out;
};

@Injectable()
export class SettingsService {
  private readonly log = new Logger('Settings');

  /* ---------------------------------------------------------------- user preferences (both hosts) */

  async getMine(): Promise<UserSettings> {
    const user = currentUser();
    if (ctx().kind === 'platform') {
      const [row] = await pdb().select({ settings: platformAdmins.settings }).from(platformAdmins).where(eq(platformAdmins.id, user.id));
      return normalizeUserSettings(row?.settings as Partial<UserSettings> | undefined);
    }
    const [row] = await tdb().select().from(userSettings).where(eq(userSettings.userId, user.id));
    return fromRow(row);
  }

  async patchMine(patch: UserSettingsPatch): Promise<UserSettings> {
    const user = currentUser();
    if (ctx().kind === 'platform') {
      const db = pdb();
      return db.transaction(async (tx) => {
        const [row] = await tx.select({ settings: platformAdmins.settings }).from(platformAdmins).where(eq(platformAdmins.id, user.id)).for('update');
        if (!row) throw apiError(404, 'user_not_found');
        const next = mergeUserSettings(normalizeUserSettings(row.settings as Partial<UserSettings>), patch);
        await tx.update(platformAdmins).set({ settings: next as unknown as Record<string, unknown> }).where(eq(platformAdmins.id, user.id));
        return next;
      });
    }
    const next = await runInTx(async (tx) => {
      const [row] = await tx.select().from(userSettings).where(eq(userSettings.userId, user.id)).for('update');
      const merged = mergeUserSettings(fromRow(row), patch);
      await tx
        .insert(userSettings)
        .values({ userId: user.id, ...merged })
        .onConflictDoUpdate({ target: userSettings.userId, set: { ...merged, updatedAt: sql`now()` } });
      return merged;
    });
    invalidateUserCache(currentTenant().id, user.id);
    return next;
  }

  /* ---------------------------------------------------------------- center settings (tenant hosts) */

  async getCenter(): Promise<CenterSettings> {
    const [row] = await tdb().select().from(centerSettings).where(eq(centerSettings.id, 1));
    if (row) return toCenterSettings(row);
    const t = currentTenant();
    return toCenterSettings(this.blankCenter(t.nameAr, t.nameEn ?? null));
  }

  async patchCenter(input: CenterSettingsPatch): Promise<CenterSettings> {
    // logo_url follows the uploaded logo (setLogo / removeLogo); a PATCH never sets it (older clients still send it)
    const { logoUrl: _ignored, ...patch } = input;
    const user = currentUser();
    const tenant = currentTenant();
    const result = await runInTx(async (tx) => {
      if (patch.defaultPlanId != null) {
        const [plan] = await tx.select({ id: paymentPlans.id }).from(paymentPlans).where(eq(paymentPlans.id, patch.defaultPlanId));
        if (!plan) throw apiError(422, 'invalid_plan', { ar: 'خطة الدفع هذه غير موجودة', en: 'Payment plan not found' });
      }
      const [current] = await tx.select().from(centerSettings).where(eq(centerSettings.id, 1)).for('update');
      const before = current ?? this.blankCenter(tenant.nameAr, tenant.nameEn ?? null);
      const [after] = await tx
        .insert(centerSettings)
        .values({ ...before, ...patch, id: 1, updatedAt: new Date() })
        .onConflictDoUpdate({ target: centerSettings.id, set: { ...patch, updatedAt: sql`now()` } })
        .returning();
      const changes = diff(before as Record<string, unknown>, after as Record<string, unknown>, CENTER_KEYS);
      if (changes['studentCodePrefix']) await tx.update(sequences).set({ prefix: after!.studentCodePrefix }).where(eq(sequences.code, 'student'));
      if (changes['receiptPrefix']) await tx.update(sequences).set({ prefix: after!.receiptPrefix }).where(inArray(sequences.code, ['receipt']));
      if (Object.keys(changes).length) {
        await tx.insert(auditLog).values({ userId: user.id, model: 'center-settings', recordId: 1, action: 'update', changes, ip: ctx().ip ?? null });
      }
      return { row: after!, changes };
    });
    if (result.changes['nameAr'] || result.changes['nameEn']) await this.syncTenantName(tenant.id, result.row.nameAr, result.row.nameEn);
    return toCenterSettings(result.row);
  }

  /* ---------------------------------------------------------------- the center logo (tenant hosts) */

  /** The stored logo (GET /api/public/center-logo), or null. */
  /** The logo's etag, without its bytes: enough to answer a revalidation (304). */
  async getLogoMeta(): Promise<Pick<CenterLogoRow, 'etag'> | null> {
    const [row] = await tdb().select({ etag: centerLogo.etag }).from(centerLogo).where(eq(centerLogo.id, 1));
    return row ?? null;
  }

  /** The logo itself (bytes included), or null when there is none. */
  async getLogo(): Promise<CenterLogoRow | null> {
    const [row] = await tdb().select().from(centerLogo).where(eq(centerLogo.id, 1));
    return row ?? null;
  }

  /** Store an uploaded logo (already checked by checkLogo) and point logo_url at it, in one transaction, audited. */
  async setLogo(data: Buffer, image: SniffedImage): Promise<CenterSettings> {
    const user = currentUser();
    const etag = logoEtag(data);
    const row = await runInTx(async (tx) => {
      const values = { data, mime: image.mime, etag, width: image.width, height: image.height, updatedBy: user.id };
      await tx.insert(centerLogo).values({ id: 1, ...values }).onConflictDoUpdate({ target: centerLogo.id, set: { ...values, updatedAt: sql`now()` } });
      return this.writeLogoUrl(tx, logoUrlFor(etag), { mime: image.mime, width: image.width, height: image.height, bytes: data.length });
    });
    return toCenterSettings(row);
  }

  /** Remove the uploaded logo and clear logo_url (an old external link too), in one transaction, audited. */
  async removeLogo(): Promise<CenterSettings> {
    const row = await runInTx(async (tx) => {
      const gone = await tx.delete(centerLogo).where(eq(centerLogo.id, 1)).returning({ id: centerLogo.id });
      return this.writeLogoUrl(tx, null, gone.length ? { removed: true } : undefined);
    });
    return toCenterSettings(row);
  }

  private async writeLogoUrl(tx: TenantConn, logoUrl: string | null, logo?: Record<string, unknown>): Promise<CenterRow> {
    const user = currentUser();
    const tenant = currentTenant();
    const [current] = await tx.select().from(centerSettings).where(eq(centerSettings.id, 1)).for('update');
    const before = current ?? this.blankCenter(tenant.nameAr, tenant.nameEn ?? null);
    const [after] = await tx
      .insert(centerSettings)
      .values({ ...before, logoUrl, id: 1, updatedAt: new Date() })
      .onConflictDoUpdate({ target: centerSettings.id, set: { logoUrl, updatedAt: sql`now()` } })
      .returning();
    const changes: Record<string, unknown> = diff(before as Record<string, unknown>, after as Record<string, unknown>, ['logoUrl']);
    if (logo) changes['logo'] = logo;
    if (Object.keys(changes).length) {
      await tx.insert(auditLog).values({ userId: user.id, model: 'center-settings', recordId: 1, action: 'update', changes, ip: ctx().ip ?? null });
    }
    return after!;
  }

  /** The platform registry shows the center name on the login page / console: keep it in sync. */
  private async syncTenantName(tenantId: number, nameAr: string, nameEn: string | null): Promise<void> {
    try {
      await pdb().update(tenants).set({ nameAr, nameEn, updatedAt: new Date() }).where(eq(tenants.id, tenantId));
    } catch (e) {
      this.log.warn(`could not sync tenant ${tenantId} name to the platform DB: ${(e as Error).message}`);
    }
  }

  private blankCenter(nameAr: string, nameEn: string | null): CenterRow {
    return {
      id: 1, nameAr, nameEn, logoUrl: null, brand: null, phone: null, whatsapp: null, address: null, governorate: null,
      currency: 'EGP', timezone: 'Africa/Cairo', weekStart: 6, workingDays: [6, 0, 1, 2, 3, 4], holidays: [],
      academicYearStart: null, academicYearEnd: null, defaultSessionMinutes: 120, lateAfterMin: 15, sessionHorizonDays: 28,
      graceDays: 3, studentCodePrefix: 'ST', receiptPrefix: 'RC', receiptFooter: null, receiptPaper: 'a5',
      paymentMethods: ['cash', 'vodafone_cash', 'instapay'], showPiasters: false, defaultPlanId: null, waAbsenceTemplate: null,
      waDueTemplate: null, waResultTemplate: null, waResultStudentTemplate: null, waExamTemplate: null, waExamStudentTemplate: null,
      marksRecitationEnabled: true, marksHomeworkEnabled: true, marksRecitationMax: 10, marksHomeworkMax: 10,
      selfCheckinBeforeMin: POS_LIMITS.selfCheckinBeforeDefault, extra: {}, updatedAt: new Date(),
    };
  }
}
