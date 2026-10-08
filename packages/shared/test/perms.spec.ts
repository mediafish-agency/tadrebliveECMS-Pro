import { describe, expect, it } from 'vitest';
import { MODELS } from '../src/registry/index.js';
import { CRUD_ACTIONS, SEEDED_ROLES, SPECIAL_PERMS, allPermissions, hasPerm, perm, roleMatrixActions } from '../src/perms.js';

const role = (key: string): string[] => {
  const r = SEEDED_ROLES.find((x) => x.key === key);
  if (!r) throw new Error(`seeded role ${key} missing`);
  return r.permissions;
};

describe('hasPerm', () => {
  it('grants everything to "*"', () => {
    expect(hasPerm(['*'], 'student:delete')).toBe(true);
    expect(hasPerm(['*'], 'users:manage')).toBe(true);
  });

  it('matches exact permissions only', () => {
    const perms = ['student:read', 'student:create'];
    expect(hasPerm(perms, 'student:read')).toBe(true);
    expect(hasPerm(perms, 'student:delete')).toBe(false);
    expect(hasPerm(perms, 'group:read')).toBe(false);
  });

  it('supports per-model wildcards', () => {
    expect(hasPerm(['payment:*'], 'payment:void')).toBe(true);
    expect(hasPerm(['payment:*'], 'student:read')).toBe(false);
  });

  it('accepts a Set as well as an array', () => {
    const set = new Set(['attendance:mark']);
    expect(hasPerm(set, 'attendance:mark')).toBe(true);
    expect(hasPerm(set, 'attendance:read')).toBe(false);
    expect(hasPerm(new Set(['*']), 'anything:else')).toBe(true);
  });

  it('denies everything for an empty list', () => {
    expect(hasPerm([], 'student:read')).toBe(false);
  });

  it('does not treat a prefix as a wildcard', () => {
    expect(hasPerm(['student:read'], 'student:readx')).toBe(false);
    expect(hasPerm(['student'], 'student:read')).toBe(false);
  });
});

describe('allPermissions', () => {
  const all = allPermissions();

  it('covers every model × CRUD action plus the special permissions', () => {
    expect(all).toHaveLength(Object.keys(MODELS).length * CRUD_ACTIONS.length + Object.keys(SPECIAL_PERMS).length);
    expect(all).toContain(perm('student', 'import'));
    expect(all).toContain('payment:collect');
  });

  it('has no duplicates', () => {
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('SEEDED_ROLES', () => {
  const known = new Set([...allPermissions(), '*']);

  it('only reference known permissions', () => {
    for (const r of SEEDED_ROLES) {
      const unknown = r.permissions.filter((p) => !known.has(p));
      expect(unknown, r.key).toEqual([]);
    }
  });

  it('give the owner everything and keep money away from teachers', () => {
    expect(role('owner')).toEqual(['*']);
    expect(hasPerm(role('teacher'), 'attendance:mark')).toBe(true);
    expect(hasPerm(role('teacher'), 'payment:collect')).toBe(false);
    expect(hasPerm(role('assistant'), 'payment:read')).toBe(false);
  });

  it('let the secretary import students and collect but not void payments', () => {
    expect(hasPerm(role('secretary'), 'student:import')).toBe(true);
    expect(hasPerm(role('secretary'), 'payment:collect')).toBe(true);
    expect(hasPerm(role('secretary'), 'payment:void')).toBe(false);
  });

  it('let the accountant void payments without touching students', () => {
    expect(hasPerm(role('accountant'), 'payment:void')).toBe(true);
    expect(hasPerm(role('accountant'), 'student:update')).toBe(false);
  });
});

describe('the self check-in device (kiosk:checkin, seeded role kiosk)', () => {
  it('is a special permission with bilingual labels', () => {
    expect(SPECIAL_PERMS['kiosk:checkin']).toEqual({ ar: expect.any(String), en: expect.any(String) });
    expect(allPermissions()).toContain('kiosk:checkin');
  });

  it('the role «جهاز الحضور الذاتي» holds kiosk:checkin and nothing else', () => {
    const kiosk = SEEDED_ROLES.find((r) => r.key === 'kiosk');
    expect(kiosk).toEqual({ key: 'kiosk', nameAr: 'جهاز الحضور الذاتي', nameEn: 'Self check-in kiosk', permissions: ['kiosk:checkin'] });
  });

  it('among staff roles only the administrator has it (menu «الحضور الذاتي», migration 0012); the owner through *', () => {
    expect(hasPerm(role('admin'), 'kiosk:checkin')).toBe(true);
    for (const key of ['secretary', 'accountant', 'teacher', 'assistant']) expect(hasPerm(role(key), 'kiosk:checkin'), key).toBe(false);
    expect(hasPerm(role('owner'), 'kiosk:checkin')).toBe(true);
  });
});

describe('marks permissions (exam:mark, result:send)', () => {
  const role = (key: string) => SEEDED_ROLES.find((r) => r.key === key)!.permissions;
  it('are special permissions with bilingual labels', () => {
    expect(allPermissions()).toEqual(expect.arrayContaining(['exam:mark', 'result:send', 'exam:read', 'exam-result:export']));
  });

  it('follow the plan\'s table for the seeded roles', () => {
    const grants = (key: string) => role(key).filter((p) => p.startsWith('exam') || p === 'result:send').sort();
    expect(grants('admin')).toEqual([
      'exam-result:create', 'exam-result:delete', 'exam-result:export', 'exam-result:import', 'exam-result:read', 'exam-result:update',
      'exam:create', 'exam:delete', 'exam:export', 'exam:import', 'exam:mark', 'exam:read', 'exam:update', 'result:send',
    ]);
    expect(grants('secretary')).toEqual(['exam-result:export', 'exam-result:read', 'exam:create', 'exam:mark', 'exam:read', 'exam:update', 'result:send']);
    expect(grants('accountant')).toEqual(['exam-result:read', 'exam:read', 'result:send']);
    expect(grants('teacher')).toEqual(['exam-result:read', 'exam:create', 'exam:delete', 'exam:mark', 'exam:read', 'exam:update', 'result:send']);
    expect(grants('assistant')).toEqual(['exam-result:read', 'exam:mark', 'exam:read']);
  });
});

describe('roleMatrixActions (the roles matrix cells)', () => {
  it('offers every action of a plain model', () => {
    expect(roleMatrixActions(MODELS['student']!)).toEqual(['read', 'create', 'update', 'delete', 'import', 'export']);
  });

  it('offers «إضافة» for exams and student plans: their custom endpoints check exam:create / student-plan:create', () => {
    expect(roleMatrixActions(MODELS['exam']!)).toEqual(['read', 'create', 'update', 'delete', 'export']);
    expect(roleMatrixActions(MODELS['student-plan']!)).toEqual(['read', 'create', 'update', 'export']);
  });

  it('keeps switched-off actions out when no endpoint uses them', () => {
    expect(roleMatrixActions(MODELS['exam-result']!)).toEqual(['read', 'export']);
    expect(roleMatrixActions(MODELS['refund']!)).toEqual(['read', 'export']);
  });

  it('every model permission a seeded role gets (owner and admin aside) is a cell the owner can see and untick', () => {
    for (const r of SEEDED_ROLES.filter((x) => x.key !== 'owner' && x.key !== 'admin')) {
      for (const p of r.permissions) {
        const [model, action] = p.split(':');
        const def = model ? MODELS[model] : undefined;
        if (!def || !action || action === '*' || !(CRUD_ACTIONS as readonly string[]).includes(action)) continue;
        expect(roleMatrixActions(def), `${r.key}: ${p}`).toContain(action);
      }
    }
  });
});
