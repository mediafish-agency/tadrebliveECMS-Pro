import { describe, expect, it } from 'vitest';
import { DOMAIN_LIMITS, OPS_BY_TYPE, type Domain, type FieldType, type Op } from '@ecms/shared';
import { compileDomain, domainMentions } from '../../src/registry/query/domain-compiler.js';
import { binding, errorCode, JAN_ENV, OCT_ENV, render } from './helpers.js';

const student = binding('student');
const compile = (d: unknown, env = OCT_ENV, b = student) => render(compileDomain(b, d, env));

/** One registry field per field type, with a valid sample value. */
const SAMPLES: Record<FieldType, { model: string; field: string; value: unknown }> = {
  char: { model: 'student', field: 'nameAr', value: 'أحمد' },
  text: { model: 'student', field: 'address', value: 'شارع' },
  email: { model: 'user', field: 'email', value: 'a@b.co' },
  phone: { model: 'student', field: 'phone', value: '01012345678' },
  nid: { model: 'student', field: 'nationalId', value: '29001011234567' },
  int: { model: 'group', field: 'capacity', value: 5 },
  money: { model: 'payment-plan', field: 'amount', value: 100 },
  decimal: { model: 'teacher', field: 'shareValue', value: 1.5 },
  date: { model: 'student', field: 'joinDate', value: '2026-10-01' },
  datetime: { model: 'student', field: 'createdAt', value: '2026-10-01' },
  time: { model: 'session', field: 'startTime', value: '16:00' },
  bool: { model: 'student', field: 'active', value: true },
  selection: { model: 'student', field: 'status', value: 'active' },
  many2one: { model: 'student', field: 'gradeId', value: 3 },
  tags: { model: 'student', field: 'tags', value: 'vip' },
  json: { model: 'group', field: 'schedule', value: null },
};

function valueFor(op: Op, sample: unknown): unknown {
  switch (op) {
    case 'in': case 'not in': return [sample, sample];
    case 'between': return [sample, sample];
    case 'range': return 'this_month';
    case 'ilike': case 'not ilike': return 'ab';
    case 'set': case 'not set': return undefined;
    default: return sample;
  }
}

describe('domain compiler — operators by field type', () => {
  for (const [type, s] of Object.entries(SAMPLES) as [FieldType, (typeof SAMPLES)[FieldType]][]) {
    it(`${type}: every allowed op compiles with bound values; others are rejected`, () => {
      const b = binding(s.model);
      for (const op of OPS_BY_TYPE[type]) {
        const r = compile([s.field, op, valueFor(op, s.value)], OCT_ENV, b);
        expect(r.sql, `${type} ${op}`).toMatch(/"t"\."|\(/);
        expect(r.sql).not.toContain(String(s.value === null ? '§' : s.value)); // values never inlined
      }
      const all: Op[] = ['=', '!=', '>', '>=', '<', '<=', 'in', 'not in', 'ilike', 'not ilike', 'between', 'set', 'not set', 'range'];
      for (const op of all.filter((o) => !OPS_BY_TYPE[type].includes(o))) {
        expect(errorCode(() => compile([s.field, op, valueFor(op, s.value)], OCT_ENV, b)), `${type} ${op}`).toBe('op_not_allowed');
      }
    });
  }
});

describe('domain compiler — SQL shape', () => {
  it('compiles comparisons on the t alias with parameters', () => {
    expect(compile(['nameAr', '=', 'محمد'])).toEqual({ sql: '"t"."name_ar" = $1', params: ['محمد'] });
    expect(compile(['status', '!=', 'active']).sql).toBe('"t"."status" is distinct from $1');
    expect(compile(['gradeId', '=', null]).sql).toBe('"t"."grade_id" is null');
    expect(compile(['gradeId', 'in', [1, 2]])).toEqual({ sql: '"t"."grade_id" in ($1, $2)', params: [1, 2] });
    expect(compile(['gradeId', 'not in', [1]]).sql).toBe('coalesce("t"."grade_id" not in ($1), true)');
    expect(compile(['gradeId', 'in', []]).sql).toBe('false');
  });

  it('keeps hostile values as bound parameters', () => {
    const evil = "x'; drop table students; --";
    const r = compile(['nameAr', '=', evil]);
    expect(r.sql).not.toContain('drop');
    expect(r.params).toEqual([evil]);
  });

  it('normalizes Egyptian phones for equality and partial matches', () => {
    expect(compile(['phone', '=', '٠١٠١٢٣٤٥٦٧٨']).params).toEqual(['+201012345678']);
    expect(compile(['phone', 'ilike', '٠١٠ ١٢٣']).params).toEqual(['010123']);
    expect(compile(['phone', 'ilike', '00201012345678']).params).toEqual(['01012345678']);
  });

  it('ilike uses ecms_norm on both sides with escaped wildcards', () => {
    const r = compile(['nameAr', 'ilike', 'أحمد_100%']);
    expect(r.sql).toBe(`ecms_norm("t"."name_ar"::text) like '%' || ecms_norm($1) || '%'`);
    expect(r.params).toEqual(['احمد\\_100\\%']);
  });

  it('many2one ilike matches the target display name through a subquery', () => {
    const r = compile(['gradeId', 'ilike', 'ثانوي']);
    expect(r.sql).toBe(`"t"."grade_id" in (select "r"."id" from "grades" "r" where ecms_norm("r"."name_ar"::text) like '%' || ecms_norm($1) || '%')`);
  });

  it('tags use array overlap', () => {
    expect(compile(['tags', 'in', ['vip', 'new']])).toEqual({ sql: 'coalesce("t"."tags" && $1::text[], false)', params: [['vip', 'new']] });
    expect(compile(['tags', 'not set']).sql).toBe('coalesce(cardinality("t"."tags"), 0) = 0');
  });

  it('computed fields inline the trusted registry SQL', () => {
    const r = compile(['balanceDue', '>', 0]);
    expect(r.sql).toBe('(coalesce((select b.due_now from student_balances b where b.student_id = t.id), 0)) > $1');
    expect(r.params).toEqual([0]);
  });

  it('nests and/or/not', () => {
    const r = compile({ and: [['status', '=', 'active'], { or: [['gradeId', '=', 1], { not: ['phone', 'set'] }] }] });
    expect(r.sql).toBe(`("t"."status" = $1 and ("t"."grade_id" = $2 or not (coalesce("t"."phone"::text, '') <> '')))`);
    expect(compile({ and: [] }).sql).toBe('true');
    expect(compile({ or: [] }).sql).toBe('false');
    expect(compile([]).sql).toBe('true');
  });

  it('resolves tokens and ranges in Cairo (Saturday weeks)', () => {
    expect(compile(['joinDate', '=', '$today']).params).toEqual(['2026-10-04']);
    expect(compile(['joinDate', '>=', '$week_start']).params).toEqual(['2026-10-03']);
    expect(compile(['joinDate', 'range', 'this_week'])).toEqual({
      sql: '("t"."join_date" >= $1::date and "t"."join_date" < $2::date)', params: ['2026-10-03', '2026-10-10'],
    });
    const dt = compile(['createdAt', 'range', 'last_month'], JAN_ENV);
    expect(dt.sql).toBe(`("t"."created_at" >= ($1::date::timestamp at time zone 'Africa/Cairo') and "t"."created_at" < ($2::date::timestamp at time zone 'Africa/Cairo'))`);
    expect(dt.params).toEqual(['2025-12-01', '2026-01-01']);
  });

  it('identity tokens: $uid binds the user, an absent $teacher_id matches nothing', () => {
    expect(compile(['userId', '=', '$uid'], OCT_ENV, binding('saved-filter')).params).toEqual([7]);
    expect(compile(['teacherId', '=', '$teacher_id'], OCT_ENV, binding('group')).sql).toBe('false');
    expect(compile(['teacherId', '=', '$teacher_id'], JAN_ENV, binding('group')).params).toEqual([3]);
  });

  it('datetime with whole days: <= includes the full Cairo day', () => {
    const r = compile(['createdAt', '<=', '2026-10-04']);
    expect(r.sql).toBe(`"t"."created_at" < (($1::date + $2::int)::timestamp at time zone 'Africa/Cairo')`);
    expect(r.params).toEqual(['2026-10-04', 1]);
  });
});

describe('domain compiler — whitelist and limits', () => {
  it('rejects fields that are not in the registry', () => {
    expect(errorCode(() => compile(['searchText', 'ilike', 'x']))).toBe('field_unknown');
    expect(errorCode(() => compile(['passwordHash', '=', 'x'], OCT_ENV, binding('user')))).toBe('field_unknown');
    expect(errorCode(() => compile(['name_ar; drop table students', '=', 1]))).toBe('field_unknown');
    expect(errorCode(() => compile(['enrollGroup', '=', 1]))).toBe('field_unknown'); // import-only virtual
    expect(errorCode(() => compile(['__proto__', '=', 1]))).toBe('field_unknown');
  });

  it('rejects malformed nodes, unknown ops, tokens and bad values', () => {
    expect(errorCode(() => compile({ xor: [] }))).toBe('domain_invalid');
    expect(errorCode(() => compile({ and: [], or: [] }))).toBe('domain_invalid');
    expect(errorCode(() => compile(['nameAr']))).toBe('domain_invalid');
    expect(errorCode(() => compile(['nameAr', 'like', 'x']))).toBe('op_not_allowed');
    expect(errorCode(() => compile(['joinDate', '=', '$tomorrow']))).toBe('token_unknown');
    expect(errorCode(() => compile(['status', '=', 'nope']))).toBe('value_invalid');
    expect(errorCode(() => compile(['joinDate', '=', '2026-02-30']))).toBe('value_invalid');
    expect(errorCode(() => compile(['joinDate', 'range', 'next_century']))).toBe('value_invalid');
    expect(errorCode(() => compile(['gradeId', '=', 'abc']))).toBe('value_invalid');
  });

  it(`enforces depth ≤ ${DOMAIN_LIMITS.depth}`, () => {
    let d: Domain = ['status', '=', 'active'];
    for (let i = 1; i < DOMAIN_LIMITS.depth; i++) d = { not: d };
    expect(() => compile(d)).not.toThrow();
    expect(errorCode(() => compile({ not: d }))).toBe('domain_too_deep');
  });

  it(`enforces ≤ ${DOMAIN_LIMITS.leaves} leaves and ≤ ${DOMAIN_LIMITS.inValues} values per list`, () => {
    const leaves = (n: number): Domain => ({ or: Array.from({ length: n }, (_, i) => ['gradeId', '=', i] as Domain) });
    expect(() => compile(leaves(DOMAIN_LIMITS.leaves))).not.toThrow();
    expect(errorCode(() => compile(leaves(DOMAIN_LIMITS.leaves + 1)))).toBe('domain_too_many_leaves');
    const ids = Array.from({ length: DOMAIN_LIMITS.inValues + 1 }, (_, i) => i + 1);
    expect(errorCode(() => compile(['gradeId', 'in', ids]))).toBe('domain_too_many_values');
  });

  it('detects domains that mention a field (archive filter override)', () => {
    expect(domainMentions({ and: [['status', '=', 'x'], { not: ['active', '=', false] }] }, 'active')).toBe(true);
    expect(domainMentions(['status', '=', 'x'], 'active')).toBe(false);
  });
});
