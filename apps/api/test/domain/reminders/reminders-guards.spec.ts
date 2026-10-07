/**
 * RemindersController has no class-level permission (POST log accepts kinds with different rules): every handler must
 * guard itself. Each handler is called by a signed-in user without any permission, in a request context whose tenant
 * database throws when touched: it must answer 403 before any query. A new handler fails this spec until it is listed
 * here (with arguments) and guarded. No database needed.
 */
import '../../core/test-env.js';
import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { REMINDER_KINDS, type ReminderKind } from '@ecms/shared';
import { PERMISSION } from '../../../src/auth/decorators.js';
import { runWithContext, type AuthUser, type ReqCtx } from '../../../src/core/tenancy/tenant-context.js';
import type { TenantDb, TenantRecord } from '../../../src/db/types.js';
import { RemindersController } from '../../../src/modules/reminders/reminders.controller.js';
import { LogReminderSchema } from '../../../src/modules/reminders/reminders.schemas.js';

const untouchable = new Proxy({}, { get: () => { throw new Error('the database was used'); } }) as TenantDb;

const user = (perms: string[], roles: string[] = ['custom'], teacherId: number | null = null): AuthUser =>
  ({ id: 77, name: 'u', kind: 'tenant', isOwner: false, roles, perms: new Set(perms), teacherId, tokenVersion: 0 });

async function status(u: AuthUser, fn: () => unknown): Promise<number | string> {
  const c: ReqCtx = { kind: 'tenant', tenant: { id: 1, slug: 'test' } as TenantRecord, db: untouchable, user: u, lang: 'ar', host: 'test.ecms.localhost' } as ReqCtx;
  try {
    await runWithContext(c, async () => fn());
    return 'allowed';
  } catch (e) {
    const s = (e as { getStatus?: () => number }).getStatus?.();
    return s ?? (e as Error).message;
  }
}

const logBody = (kind: ReminderKind) => LogReminderSchema.parse({
  kind, studentId: 1, phone: '01012345678', message: 'x', ref: kind === 'exam' || kind === 'exam_student' ? { examId: 1 } : { sessionId: 1 },
});

/** Sample arguments of every handler (the guard must refuse before they matter). */
const CALLS: Record<string, ((c: RemindersController) => unknown)[]> = {
  absences: [(c) => c.absences({})],
  dues: [(c) => c.dues({ scope: 'due' })],
  log: REMINDER_KINDS.map((k) => (c: RemindersController) => c.log(logBody(k))),
  history: [(c) => c.history({ studentId: 1, limit: 20 })],
};

const handlers = Object.getOwnPropertyNames(RemindersController.prototype).filter((n) => n !== 'constructor');

describe('RemindersController: every handler is guarded', () => {
  it('lists every handler here', () => {
    expect(handlers.sort()).toEqual(Object.keys(CALLS).sort());
    expect(Reflect.getMetadata(PERMISSION, RemindersController)).toBeUndefined();
  });

  it('refuses (403) a user without any permission before touching the database', async () => {
    const c = new RemindersController();
    for (const name of handlers) {
      for (const call of CALLS[name] ?? []) expect(await status(user([]), () => call(c)), name).toBe(403);
    }
  });

  it('a teacher (result:send, no reminder:send) may only log absences, marks and exam results', async () => {
    const c = new RemindersController();
    const teacher = user(['result:send', 'attendance:mark'], ['teacher'], 5);
    expect(await status(teacher, () => c.absences({}))).toBe(403);
    expect(await status(teacher, () => c.dues({ scope: 'due' }))).toBe(403);
    for (const k of REMINDER_KINDS) {
      // allowed kinds reach the service, which then needs the database (the error proves the guard let it through)
      expect(await status(teacher, () => c.log(logBody(k))), k).toBe(k === 'due' ? 403 : 'the database was used');
    }
  });

  it('dues stay closed to a teacher-limited user whatever the permissions', async () => {
    const c = new RemindersController();
    const t = user(['reminder:send', 'payment:read', 'result:send'], ['teacher'], 5);
    expect(await status(t, () => c.dues({ scope: 'due' }))).toBe(403);
    expect(await status(t, () => c.log(logBody('due')))).toBe(403);
  });
});
