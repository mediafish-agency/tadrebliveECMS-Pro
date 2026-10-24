/**
 * Business hooks for the generic engine (CRUD/bulk) and import. All run inside the caller's transaction.
 * Registered once from GroupsModule.onModuleInit() (and directly by tests).
 */
import { sql } from 'drizzle-orm';
import { cairoToday, parseNationalId, round2 } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { nextSequence } from '../../db/sequences.js';
import { apiError } from '../../core/http/errors.js';
import { maybeUser } from '../../core/tenancy/tenant-context.js';
import { registerHooks, type Values } from '../../registry/hooks.js';
import { minDate } from '../billing/dates.js';
import { addOpeningBalance, closeBillingAfter } from '../billing/plans.js';
import { one } from '../billing/sql.js';
import { attendanceHooks } from '../attendance/attendance.hooks.js';
import { noteEnrollmentCapacity } from '../notifications/events.js';
import {
  MSG, assertGroupOpen, checkEnrollmentDates, defaultStartDate, enrollStudents, ensureEnrollmentPlan, lockGroup, syncEnrollmentBilling,
} from './enrollment.js';
import { SCHEDULE_MESSAGES, validateSchedule } from './schedule.js';
import { reassignFutureSessions, sessionHooks } from './session-hooks.js';
import { generateSessions, loadGroupSchedule, pruneFutureSessions } from './sessions.js';

const empty = (v: unknown) => v === undefined || v === null || v === '';
const uid = () => maybeUser()?.id ?? null;

/** many2one virtual values may arrive as an id, a numeric string or {id, display}. */
export function idOf(v: unknown): number | null {
  const raw = v && typeof v === 'object' ? (v as { id?: unknown }).id : v;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function checkSchedule(values: Values): Values {
  if (!('schedule' in values)) return values;
  const r = validateSchedule(values['schedule']);
  if (!r.ok) {
    throw apiError(422, 'invalid_schedule', SCHEDULE_MESSAGES[r.code], { reason: r.code, index: r.index });
  }
  return { ...values, schedule: r.slots };
}

function checkDates(values: Values): void {
  const s = values['startDate'];
  const e = values['endDate'];
  if (typeof s === 'string' && typeof e === 'string' && e < s) {
    throw apiError(422, 'end_before_start', { ar: 'يجب أن يكون تاريخ النهاية بعد تاريخ البداية', en: 'End date must be after the start date' });
  }
}

/* ------------------------------------------------------------------ student */
async function studentBeforeCreate(values: Values, tx: TenantConn): Promise<Values> {
  const v = { ...values };
  if (empty(v['code'])) [v['code']] = await nextSequence(tx, 'student');
  const nid = empty(v['nationalId']) ? null : parseNationalId(v['nationalId']);
  if (nid) {
    if (empty(v['birthdate'])) v['birthdate'] = nid.birthdate;
    if (empty(v['gender'])) v['gender'] = nid.gender;
    if (empty(v['governorate']) && nid.governorate) v['governorate'] = nid.governorate;
  }
  if (empty(v['joinDate'])) v['joinDate'] = cairoToday();
  return v;
}

async function studentAfterImportRow(row: { id: number }, virtuals: Values, tx: TenantConn): Promise<void> {
  const groupId = idOf(virtuals['enrollGroup']);
  if (groupId) {
    // Same rules as the endpoint; a full group puts the student on the waitlist instead of failing the row.
    const r = await enrollStudents(tx, groupId, { studentIds: [row.id], waitlist: true }, uid());
    const hard = r.errors.find((e) => e.code !== 'already_enrolled');
    if (hard) throw apiError(409, hard.code, hard.message);
  }
  const opening = round2(Number(virtuals['openingBalance'] ?? 0));
  if (opening > 0) await addOpeningBalance(tx, row.id, opening, cairoToday());
}

/* ------------------------------------------------------------------ teacher */
async function teacherBeforeCreate(values: Values, tx: TenantConn): Promise<Values> {
  if (!empty(values['code'])) return values;
  const [code] = await nextSequence(tx, 'teacher');
  return { ...values, code };
}

/* ------------------------------------------------------------------ group */
async function groupBeforeCreate(values: Values, tx: TenantConn): Promise<Values> {
  const v = checkSchedule({ schedule: [], ...values });
  checkDates(v);
  if (empty(v['code'])) [v['code']] = await nextSequence(tx, 'group');
  return v;
}

async function groupBeforeUpdate(id: number, values: Values, tx: TenantConn): Promise<Values> {
  const v = checkSchedule(values);
  checkDates(v);
  const teacherId = idOf(v['teacherId']);
  if (teacherId) {
    const cur = await one<{ teacherId: number | null }>(tx, sql`select teacher_id as "teacherId" from groups where id = ${id} for update`);
    // upcoming sessions follow the group's teacher (the stored value is the one being replaced)
    if (cur && cur.teacherId !== teacherId) await reassignFutureSessions(tx, id, cur.teacherId, teacherId);
  }
  return v;
}

async function groupAfterCreate(row: { id: number }, tx: TenantConn): Promise<void> {
  const g = await loadGroupSchedule(tx, row.id);
  if (g.state === 'active' && g.active && g.schedule.length) await generateSessions(tx, row.id);
}

const SESSION_KEYS = ['schedule', 'state', 'startDate', 'endDate', 'active'];

async function groupAfterUpdate(row: { id: number }, changed: Values, tx: TenantConn): Promise<void> {
  if (!SESSION_KEYS.some((k) => k in changed)) return;
  const g = await loadGroupSchedule(tx, row.id);
  const today = cairoToday();
  const reshaped = 'schedule' in changed || 'startDate' in changed || 'endDate' in changed;
  const live = g.state === 'active' && g.active;
  if (reshaped || !live) await pruneFutureSessions(tx, row.id, today);
  if (live && g.schedule.length) await generateSessions(tx, row.id);
  // Closed, or ending earlier: no month is billed after the group's last day (paid parts become credit).
  // A later end date cancels nothing: no monthly charge exists after the old end.
  const lastDay = 'state' in changed && g.state === 'closed' ? minDate([g.endDate ?? today, today])
    : 'endDate' in changed ? g.endDate : null;
  if (lastDay) await closeBillingAfter(tx, { groupId: row.id, after: lastDay });
}

/* ------------------------------------------------------------------ enrollment */
async function enrollmentBeforeCreate(values: Values, tx: TenantConn): Promise<Values> {
  const groupId = idOf(values['groupId']);
  if (!groupId) return values; // required-field validation is the engine's job
  const g = await lockGroup(tx, groupId);
  assertGroupOpen(g);
  const state = empty(values['state']) ? 'active' : String(values['state']);
  if (state === 'active' && g.activeCount >= g.capacity) throw apiError(409, 'group_full', MSG.groupFull, { capacity: g.capacity });
  return { ...values, state, startDate: empty(values['startDate']) ? defaultStartDate(g) : values['startDate'] };
}

async function enrollmentAfterCreate(row: { id: number }, tx: TenantConn): Promise<void> {
  await ensureEnrollmentPlan(tx, row.id, uid());
  await noteEnrollmentCapacity(tx, row.id, 'created');
}

async function enrollmentBeforeUpdate(id: number, values: Values, tx: TenantConn): Promise<Values> {
  await checkEnrollmentDates(tx, id, values);
  if (values['state'] !== 'active') return values;
  const cur = await one<{ groupId: number; state: string }>(tx, sql`select group_id as "groupId", state from enrollments where id = ${id}`);
  if (!cur || cur.state === 'active') return values;
  const g = await lockGroup(tx, cur.groupId, id);
  assertGroupOpen(g);
  if (g.activeCount >= g.capacity) throw apiError(409, 'group_full', MSG.groupFull, { capacity: g.capacity });
  return values;
}

async function enrollmentAfterUpdate(row: { id: number }, changed: Values, tx: TenantConn): Promise<void> {
  // active → plan created from the activation day; any other state → plan closed, prepaid charges to credit;
  // a new start date of an active enrollment → its dues re-planned from it
  await syncEnrollmentBilling(tx, row.id, changed, uid());
  if (changed['state'] === 'active') await noteEnrollmentCapacity(tx, row.id, 'activated');
}

let registered = false;

/** Register every domain hook (idempotent). */
export function registerDomainHooks(): void {
  if (registered) return;
  registered = true;
  registerHooks('student', { beforeCreate: studentBeforeCreate, afterImportRow: studentAfterImportRow });
  registerHooks('teacher', { beforeCreate: teacherBeforeCreate });
  registerHooks('group', {
    beforeCreate: groupBeforeCreate,
    beforeUpdate: groupBeforeUpdate,
    afterCreate: groupAfterCreate,
    afterUpdate: groupAfterUpdate,
  });
  registerHooks('enrollment', {
    beforeCreate: enrollmentBeforeCreate,
    afterCreate: enrollmentAfterCreate,
    beforeUpdate: enrollmentBeforeUpdate,
    afterUpdate: enrollmentAfterUpdate,
  });
  registerHooks('session', sessionHooks);
  registerHooks('attendance', attendanceHooks);
}
