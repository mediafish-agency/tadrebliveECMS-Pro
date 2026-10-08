import '@angular/compiler'; // JIT for the partially compiled Angular packages this module imports
import { describe, expect, it } from 'vitest';
import { SEEDED_ROLES, type PermUser } from '@ecms/shared';
import { canReadStudentAccount } from './student-form.state';

const role = (key: string): PermUser => ({ isOwner: false, roles: [key], perms: SEEDED_ROLES.find((r) => r.key === key)!.permissions });

describe('the «خطة الدفع والمدفوعات» tab (canReadStudentAccount)', () => {
  it('a teacher never reads a student\'s account, whatever their roles grant (student-plan:read, payment:*)', () => {
    const teacher = role('teacher');
    expect(canReadStudentAccount(teacher)).toBe(false);
    expect(canReadStudentAccount({ ...teacher, perms: [...teacher.perms, 'student-plan:read', 'payment:read', 'payment:collect'] })).toBe(false);
    expect(canReadStudentAccount({ isOwner: false, roles: ['teacher', 'secretary'], perms: ['*'] })).toBe(false);
  });

  it('money staff and the owner do; a role with none of the account permissions does not', () => {
    expect(canReadStudentAccount(role('secretary'))).toBe(true);
    expect(canReadStudentAccount(role('accountant'))).toBe(true);
    expect(canReadStudentAccount({ isOwner: true, roles: [], perms: ['*'] })).toBe(true);
    expect(canReadStudentAccount({ isOwner: false, roles: ['x'], perms: ['student-plan:read'] })).toBe(true);
    expect(canReadStudentAccount(role('assistant'))).toBe(false);
    expect(canReadStudentAccount(null)).toBe(false);
  });
});
