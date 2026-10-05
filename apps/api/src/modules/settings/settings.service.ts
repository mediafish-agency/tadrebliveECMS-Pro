import { Injectable, Logger } from '@nestjs/common';
import { eq, inArray, sql } from 'drizzle-orm';
import type { CenterSettings, UserSettings } from '@ecms/shared';
import { DEFAULT_USER_SETTINGS } from '@ecms/shared';
import { apiError } from '../../core/http/errors.js';
import { ctx, currentTenant, currentUser, pdb, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { invalidateUserCache } from '../../auth/user-cache.js';
import { platformAdmins, tenants } from '../../db/platform.schema.js';
import { auditLog, centerSettings, paymentPlans, sequences, userSettings } from '../../db/tenant.schema.js';
import type { CenterSettingsPatch, UserSettingsPatch } from './settings.schemas.js';

type CenterRow = typeof centerSettings.$inferSelect;
type UserSettingsRow = typeof userSettings.$inferSelect;

const CENTER_KEYS = [
  'nameAr', 'nameEn', 'logoUrl', 'brand', 'phone', 'whatsapp', 'address', 'governorate', 'weekStart', 'workingDays',
  'academicYearStart', 'academicYearEnd', 'defaultSessionMinutes', 'lateAfterMin', 'sessionHorizonDays', 'graceDays',
  'studentCodePrefix', 'receiptPrefix', 'receiptFooter', 'receiptPaper', 'paymentMethods', 'showPiasters', 'defaultPlanId',
  'waAbsenceTemplate', 'waDueTemplate',
] as const satisfies readonly (keyof CenterSettings & keyof CenterRow)[];

export function toCenterSettings(r: CenterRow): CenterSettings {
  return {
    nameAr: r.nameAr, nameEn: r.nameEn, logoUrl: r.logoUrl, brand: r.brand, phone: r.phone, whatsapp: r.whatsapp,
    address: r.address, governorate: r.governorate, currency: 'EGP', timezone: 'Africa/Cairo', weekStart: r.weekStart,
    workingDays: r.workingDays, academicYearStart: r.academicYearStart, academicYearEnd: r.academicYearEnd,
    defaultSessionMinutes: r.defaultSessionMinutes, lateAfterMin: r.lateAfterMin, sessionHorizonDays: r.sessionHorizonDays,
    graceDays: r.graceDays, studentCodePrefix: r.studentCodePrefix, receiptPrefix: r.receiptPrefix, receiptFooter: r.receiptFooter,
    receiptPaper: r.receiptPaper, paymentMethods: r.paymentMethods, showPiasters: r.showPiasters, defaultPlanId: r.defaultPlanId,
    waAbsenceTemplate: r.waAbsenceTemplate, waDueTemplate: r.waDueTemplate,
  };
}

function toUserSettings(stored: Partial<UserSettings> | null | undefined): UserSettings {
  return { ...DEFAULT_USER_SETTINGS, ...(stored ?? {}), listPrefs: { ...(stored?.listPrefs ?? {}) } };
}

function fromRow(r: UserSettingsRow | undefined): UserSettings {
  if (!r) return toUserSettings(null);
  const { userId: _u, updatedAt: _t, ...rest } = r;
  return toUserSettings(rest);
}

/** Apply a PATCH: plain fields replace, listPrefs merges per model (null deletes). */
export function mergeUserSettings(current: UserSettings, patch: UserSettingsPatch): UserSettings {
  const { listPrefs, ...rest } = patch;
  const prefs = { ...current.listPrefs };
  for (const [model, p] of Object.entries(listPrefs ?? {})) {
    if (p === null) delete prefs[model];
    else prefs[model] = p;
  }
  return { ...current, ...rest, listPrefs: prefs };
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
      return toUserSettings(row?.settings as Partial<UserSettings> | undefined);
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
        const next = mergeUserSettings(toUserSettings(row.settings as Partial<UserSettings>), patch);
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

  async patchCenter(patch: CenterSettingsPatch): Promise<CenterSettings> {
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
      waDueTemplate: null, extra: {}, updatedAt: new Date(),
    };
  }
}
