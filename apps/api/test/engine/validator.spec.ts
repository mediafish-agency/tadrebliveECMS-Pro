import { describe, expect, it } from 'vitest';
import { validateWrite } from '../../src/registry/write/validator.js';
import { binding } from './helpers.js';

const student = binding('student');

function issues(body: unknown, mode: 'create' | 'update' = 'create', model = student): { path: string; code: string }[] {
  try {
    validateWrite(model, body, mode);
    return [];
  } catch (e) {
    const res = (e as { getResponse(): { issues: { path: string; code: string }[] } }).getResponse();
    return res.issues.map(({ path, code }) => ({ path, code }));
  }
}

describe('write validator (built from the registry)', () => {
  it('coerces Egyptian inputs and strips non-writable fields', () => {
    const v = validateWrite(student, {
      nameAr: '  محمد   أحمد ـعلي ', phone: '٠١٠١٢٣٤٥٦٧٨', guardianPhone: '0223456789', nationalId: '29001011234567',
      gradeId: { id: 3, display: 'x' }, tags: 'vip، new, vip', code: 'HACK', balanceDue: 99, searchText: 'x', id: 5,
    }, 'create');
    expect(v).toEqual({
      nameAr: 'محمد أحمد علي', phone: '+201012345678', guardianPhone: '+20223456789', nationalId: '29001011234567',
      gradeId: 3, tags: ['vip', 'new'], status: 'active',
    });
  });

  it('reports required and invalid fields with stable codes', () => {
    expect(issues({ phone: '0131234567', gender: 'x', nationalId: '123', birthdate: '2026-02-30' })).toEqual(expect.arrayContaining([
      { path: 'nameAr', code: 'required' },
      { path: 'phone', code: 'invalid_mobile' },
      { path: 'gender', code: 'invalid_option' },
      { path: 'nationalId', code: 'invalid_nid' },
      { path: 'birthdate', code: 'invalid_date' },
    ]));
    expect(issues({ nameAr: 'x'.repeat(121) })).toEqual([{ path: 'nameAr', code: 'too_long' }]);
    expect(issues([1, 2])).toEqual([{ path: '', code: 'invalid_type' }]);
  });

  it('update: only sent fields, required ones cannot be blanked', () => {
    expect(validateWrite(student, { notes: '' }, 'update')).toEqual({ notes: null });
    expect(issues({ nameAr: '   ' }, 'update')).toEqual([{ path: 'nameAr', code: 'required' }]);
    expect(issues({ status: null }, 'update')).toEqual([{ path: 'status', code: 'required' }]);
  });

  it('numbers accept Arabic digits and respect min/max', () => {
    const plan = binding('payment-plan');
    expect(validateWrite(plan, { amount: '١٬٢٥٠ ج.م', dueDay: '٥' }, 'update')).toEqual({ amount: 1250, dueDay: 5 });
    expect(issues({ dueDay: 31 }, 'update', plan)).toEqual([{ path: 'dueDay', code: 'too_big' }]);
    expect(issues({ installmentsCount: 1.5 }, 'update', plan)).toEqual([{ path: 'installmentsCount', code: 'not_integer' }]);
  });

  it('validates group schedules and applies registry defaults on create', () => {
    const group = binding('group');
    expect(issues({ schedule: [{ day: 6, start: '18:00', end: '16:00' }] }, 'update', group)).toEqual([{ path: 'schedule', code: 'invalid_schedule' }]);
    const v = validateWrite(group, { name: 'G', subjectId: 1, teacherId: 2, gradeId: 3, startDate: '2026-10-03', defaultPlanId: 1, schedule: [{ day: 6, start: '16:00', end: '18:00' }] }, 'create');
    expect(v).toMatchObject({ capacity: 30, audience: 'mixed', state: 'active' });
  });
});
