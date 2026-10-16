import '@angular/compiler'; // JIT for the partially compiled Angular packages (the header's module imports Taiga and transloco)
import { describe, expect, it } from 'vitest';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { SEEDED_ROLES, hasPerm, waAllLink, type PermUser, type StudentBalance, type WaBootFlags } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';
import { FormStore } from '../../engine/form/form-store';
import { StudentFormState } from './student-form.state';
import { StudentHeader, headerDue } from './student-header';

const role = (key: string): PermUser => ({ isOwner: false, roles: [key], perms: SEEDED_ROLES.find((r) => r.key === key)!.permissions });

describe('the student header «المستحق» stat (headerDue)', () => {
  it('a teacher sees no dues stat at all: not the account figure, not the record fallback, not «لا توجد مستحقات»', () => {
    const teacher = role('teacher');
    expect(headerDue(teacher, null, 350)).toBeNull();
    expect(headerDue(teacher, 120, 350)).toBeNull(); // even if an account answered (student-plan:read granted to teachers)
    expect(headerDue(teacher, undefined, undefined)).toBeNull();
    // a teacher who was also given payment permissions is still teacher-limited
    expect(headerDue({ ...teacher, perms: [...(teacher.perms as string[]), 'payment:read', 'payment:collect'] }, 120, 350)).toBeNull();
  });

  it('an assistant (no payment permission) sees no dues stat either', () => {
    expect(headerDue(role('assistant'), null, 350)).toBeNull();
  });

  it('the secretary and the owner see the account figure first, else the record’s «المستحق»', () => {
    const secretary = role('secretary');
    expect(headerDue(secretary, 120, 350)).toBe(120);
    expect(headerDue(secretary, null, 350)).toBe(350);
    expect(headerDue(secretary, undefined, '75.5')).toBe(75.5);
    expect(headerDue(secretary, null, undefined)).toBe(0);
    expect(headerDue({ isOwner: true, roles: [], perms: ['*'] }, 0, 350)).toBe(0);
  });

  it('nobody signed in: nothing', () => {
    expect(headerDue(null, 120, 350)).toBeNull();
  });
});

/** A StudentHeader over fakes: the signed-in user, the loaded student record and its billing account (or none: 403). */
function header(user: PermUser, record: Record<string, unknown>, balance: Partial<StudentBalance> | null, whatsapp: WaBootFlags | null = null) {
  const auth = { user: signal(user), can: (p: string) => user.isOwner || hasPerm(user.perms, p) };
  const store = { record: signal(record), values: signal({}), loading: signal(false) };
  const state = { studentId: signal(record['id'] as number), balance: signal(balance), tab: signal('basic') };
  const injector = Injector.create({
    providers: [
      { provide: AuthService, useValue: auth },
      { provide: FormStore, useValue: store },
      { provide: StudentFormState, useValue: state },
      { provide: AppContext, useValue: { whatsapp: signal(whatsapp) } },
    ],
  });
  const h = runInInjectionContext(injector, () => new StudentHeader()) as unknown as {
    due: () => number | null;
    cardLink: () => string | null;
    chatStudent: () => number | null;
  };
  return h;
}

describe('StudentHeader', () => {
  const record = { id: 42, nameAr: 'يوسف أحمد', code: 'ST00042', status: 'active', balanceDue: 350 };

  it('a teacher: no dues stat (the /account 403 no longer falls back to the record), and «طباعة بطاقة الطالب»', () => {
    const h = header(role('teacher'), record, null);
    expect(h.due()).toBeNull();
    expect(h.cardLink()).toBe('/print/cards?ids=42');
  });

  it('a secretary: the dues stat, from the account', () => {
    const h = header(role('secretary'), record, { dueNow: 120 });
    expect(h.due()).toBe(120);
    expect(h.cardLink()).toBe('/print/cards?ids=42');
  });

  it('no student:read: no card link', () => {
    const h = header({ isOwner: false, roles: ['x'], perms: ['payment:read'] }, record, { dueNow: 5 });
    expect(h.cardLink()).toBeNull();
    expect(h.due()).toBe(5);
  });
});

describe('StudentHeader «محادثة واتساب» (Phase 5: /chat?student=<id>)', () => {
  const record = { id: 42, nameAr: 'يوسف أحمد', code: 'ST00042', status: 'active', balanceDue: 0 };
  const flags = (chat: boolean): WaBootFlags => ({ available: true, active: true, paused: false, chat, kinds: waAllLink() });

  it('a center without WhatsApp Business, or with the inbox off: no button for anyone', () => {
    for (const w of [null, flags(false)]) {
      expect(header({ isOwner: true, roles: [], perms: ['*'] }, record, null, w).chatStudent()).toBeNull();
      expect(header(role('secretary'), record, null, w).chatStudent()).toBeNull();
    }
  });

  it('the inbox on: the owner, the admin and the front desk get it; a teacher (even with chat:read) and the accountant never', () => {
    expect(header({ isOwner: true, roles: [], perms: ['*'] }, record, null, flags(true)).chatStudent()).toBe(42);
    expect(header(role('admin'), record, null, flags(true)).chatStudent()).toBe(42);
    expect(header(role('secretary'), record, null, flags(true)).chatStudent()).toBe(42);
    expect(header(role('accountant'), record, null, flags(true)).chatStudent()).toBeNull();
    const teacher = role('teacher');
    expect(header({ ...teacher, perms: [...(teacher.perms as string[]), 'chat:read'] }, record, null, flags(true)).chatStudent()).toBeNull();
    // a new student (no id yet): nothing to talk about
    expect(header(role('secretary'), { ...record, id: null }, null, flags(true)).chatStudent()).toBeNull();
  });
});
