import { eq, sql, type SQL } from 'drizzle-orm';
import { POS_LIMITS } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { centerSettings } from '../../db/tenant.schema.js';

/** Run a raw query and return its rows typed as T (alias columns to camelCase in SQL). */
export async function rows<T>(conn: TenantConn, query: SQL): Promise<T[]> {
  const res = await conn.execute(query);
  return res.rows as T[];
}

export async function one<T>(conn: TenantConn, query: SQL): Promise<T | undefined> {
  return (await rows<T>(conn, query))[0];
}

/** Bind a JS array as ONE parameter (node-pg serializes it as a Postgres array): `${pgArray(ids)}::int[]`. */
export const pgArray = (values: readonly unknown[]): SQL => sql`${sql.param(values)}`;

export type CenterRow = typeof centerSettings.$inferSelect;

const CENTER_DEFAULTS: Omit<CenterRow, 'updatedAt'> = {
  id: 1, nameAr: '', nameEn: null, logoUrl: null, brand: null, phone: null, whatsapp: null, address: null, governorate: null,
  currency: 'EGP', timezone: 'Africa/Cairo', weekStart: 6, workingDays: [6, 0, 1, 2, 3, 4], holidays: [],
  academicYearStart: null, academicYearEnd: null, defaultSessionMinutes: 120, lateAfterMin: 15, sessionHorizonDays: 28,
  graceDays: 3, studentCodePrefix: 'ST', receiptPrefix: 'RC', receiptFooter: null, receiptPaper: 'a5',
  paymentMethods: ['cash', 'vodafone_cash', 'instapay'], showPiasters: false, defaultPlanId: null,
  waAbsenceTemplate: null, waDueTemplate: null, waResultTemplate: null, waResultStudentTemplate: null, waExamTemplate: null, waExamStudentTemplate: null,
  marksRecitationEnabled: true, marksHomeworkEnabled: true, marksRecitationMax: 10, marksHomeworkMax: 10,
  selfCheckinBeforeMin: POS_LIMITS.selfCheckinBeforeDefault, extra: {},
};

/** The single center_settings row (defaults when the row is missing). */
export async function loadCenter(conn: TenantConn): Promise<CenterRow> {
  const [row] = await conn.select().from(centerSettings).where(eq(centerSettings.id, 1)).limit(1);
  return row ?? { ...CENTER_DEFAULTS, updatedAt: new Date() };
}

/** Postgres unique_violation, optionally on a specific constraint/index. */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const e = (err as { cause?: unknown })?.cause ?? err;
  const pgErr = e as { code?: string; constraint?: string };
  return pgErr?.code === '23505' && (!constraint || pgErr.constraint === constraint);
}

export const toIso = (v: unknown): string | null =>
  v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString();
