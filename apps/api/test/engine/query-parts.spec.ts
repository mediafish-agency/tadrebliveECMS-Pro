import { describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { mapGroupRow, parseAggregates, parseGroupBy, readGroupQuery } from '../../src/registry/query/group-by.js';
import { dateBucketLabel } from '../../src/registry/query/labels.js';
import { compileOrder } from '../../src/registry/query/order.js';
import { defaultListFields, readSelection, validateFields } from '../../src/registry/query/read.js';
import { compileSearch, searchTokens, tokenVariants } from '../../src/registry/query/search.js';
import { archiveWhere, securityDomains } from '../../src/registry/query/where.js';
import type { AuthUser } from '../../src/core/tenancy/tenant-context.js';
import { binding, errorCode, render } from './helpers.js';

const student = binding('student');
const teacherUser: AuthUser = { id: 9, name: 'T', kind: 'tenant', isOwner: false, roles: ['teacher'], perms: new Set(), teacherId: 4, tokenVersion: 0 };

describe('free-text search', () => {
  it('tokenizes with Arabic normalization, max 6 tokens', () => {
    expect(searchTokens('  مُحَمَّد   أحمد  ')).toEqual(['محمد', 'احمد']);
    expect(searchTokens('a b c d e f g h')).toHaveLength(6);
    expect(searchTokens('١٠١٢٣')).toEqual(['10123']);
  });

  it('adds the local Egyptian form for phone-like tokens', () => {
    expect(tokenVariants('+201012345678')).toEqual(['+201012345678', '01012345678']);
    expect(tokenVariants('1012345678')).toEqual(['1012345678', '01012345678']);
    expect(tokenVariants('محمد')).toEqual(['محمد']);
  });

  it('uses t.search_text for models that have it, AND-ing tokens', () => {
    const r = render(compileSearch(student, 'محمد علي')!);
    expect(r.sql).toBe('("t"."search_text" like $1 and "t"."search_text" like $2)');
    expect(r.params).toEqual(['%محمد%', '%علي%']);
  });

  it('ORs the search fields when there is no search_text column', () => {
    const r = render(compileSearch(binding('grade'), 'تالتة')!);
    expect(r.sql).toBe(`(ecms_norm("t"."name_ar"::text) like '%' || ecms_norm($1) || '%' or ecms_norm("t"."short_ar"::text) like '%' || ecms_norm($2) || '%' or ecms_norm("t"."name_en"::text) like '%' || ecms_norm($3) || '%')`);
    expect(compileSearch(student, '   ')).toBeUndefined();
  });
});

describe('order', () => {
  it('parses sortable fields, many2one by display, and appends id desc', () => {
    const o = compileOrder(student, 'nameAr asc, gradeId desc');
    expect(o.terms).toEqual([{ field: 'nameAr', desc: false }, { field: 'gradeId', desc: true }]);
    const r = render(sql.join(o.sql, sql`, `));
    expect(r.sql).toBe('"t"."name_ar" asc nulls last, (select "r"."name_ar"::text from "grades" "r" where "r"."id" = "t"."grade_id") desc nulls last, "t"."id" desc');
  });

  it('falls back to the registry default order', () => {
    expect(compileOrder(binding('attendance')).terms).toEqual([{ field: 'sessionDate', desc: true }, { field: 'id', desc: true }]);
  });

  it('rejects unsortable or unknown fields and junk', () => {
    expect(errorCode(() => compileOrder(student, 'address asc'))).toBe('order_invalid');
    expect(errorCode(() => compileOrder(student, 'id; drop table x'))).toBe('order_invalid');
    expect(errorCode(() => compileOrder(student, 'passwordHash'))).toBe('order_invalid');
  });
});

describe('read selection', () => {
  it('defaults to list fields + rec + order fields', () => {
    expect(defaultListFields(student, ['joinDate'])).toEqual(expect.arrayContaining(['code', 'nameAr', 'phone', 'gradeId', 'status', 'balanceDue', 'joinDate']));
    expect(defaultListFields(student, [])).not.toContain('address');
  });

  it('adds a display subquery for many2one fields and validates field lists', () => {
    expect(Object.keys(readSelection(student, ['nameAr', 'gradeId']))).toEqual(['id', 'nameAr', 'gradeId', 'gradeId__display']);
    expect(errorCode(() => validateFields(student, ['nameAr', 'passwordHash']))).toBe('field_unknown');
    expect(validateFields(student, ['id', 'nameAr', 'nameAr'])).toEqual(['nameAr']);
  });
});

describe('security and archive filters', () => {
  it('applies record rules for non-owner users with the role', () => {
    expect(securityDomains(binding('group'), teacherUser)).toEqual([['teacherId', '=', '$teacher_id']]);
    expect(securityDomains(binding('group'), { ...teacherUser, isOwner: true })).toEqual([]);
    expect(securityDomains(binding('saved-filter'), undefined)).toHaveLength(1);
  });

  it('defaults archivable models to active records unless the domain mentions active', () => {
    expect(render(archiveWhere(student, {})!).sql).toBe('"t"."active" = $1');
    expect(archiveWhere(student, { domain: ['active', '=', false] })).toBeUndefined();
    expect(archiveWhere(student, { active: 'all' })).toBeUndefined();
    expect(render(archiveWhere(student, { active: 'archived' })!).params).toEqual([false]);
    expect(archiveWhere(binding('enrollment'), {})).toBeUndefined();
  });
});

describe('read_group', () => {
  it('parses levels and intervals from the registry', () => {
    expect(parseGroupBy(student, ['gradeId', 'joinDate:year']).map((l) => l.interval ?? l.field)).toEqual(['gradeId', 'year']);
    expect(parseGroupBy(student, ['joinDate'])[0]!.interval).toBe('month');
    expect(errorCode(() => parseGroupBy(student, ['joinDate:day']))).toBe('group_by_invalid');
    expect(errorCode(() => parseGroupBy(student, ['nameAr']))).toBe('group_by_invalid');
    expect(errorCode(() => parseGroupBy(student, ['status', 'gradeId', 'gender']))).toBe('group_by_invalid');
    expect(parseAggregates(student, undefined).map((a) => a.field)).toEqual(['balanceDue', 'overdueAmount']);
    expect(errorCode(() => parseAggregates(student, ['nameAr']))).toBe('field_unknown');
  });

  it('groups by ordinals in a subquery, datetimes in Cairo, weeks starting Saturday', () => {
    const payment = binding('payment');
    const r = render(readGroupQuery(payment, parseGroupBy(payment, ['createdAt:day']), parseAggregates(payment, undefined), sql`true`, 200));
    expect(r.sql).toContain(`(select (("t"."created_at") at time zone 'Africa/Cairo')::date as "k0", count(*)::int as "n", sum("t"."amount") as "s0"`);
    expect(r.sql).toContain('sum("grp"."n") over () as "total"');
    expect(r.sql).toContain('group by 1)');
    const session = binding('session');
    const w = render(readGroupQuery(session, parseGroupBy(session, ['date:week', 'groupId']), [], sql`true`, 200));
    expect(w.sql).toContain(`(("t"."date")::date - ((extract(dow from ("t"."date")::date)::int + 1) % 7)) as "k0"`);
    expect(w.sql).toContain(`(select "r"."name"::text from "groups" "r" where "r"."id" = "grp"."k1") as "l1"`);
    expect(w.sql).toContain('group by 1, 2)');
  });

  it('maps rows to localized labels and per-group domains', () => {
    const levels = parseGroupBy(student, ['gradeId', 'status']);
    const row = { k0: 5, l0: 'الصف الأول الثانوي', k1: null, n: 3, s0: '150', total: 10 };
    const g = mapGroupRow(levels, [{ field: 'balanceDue', fn: 'sum' }], row, 'ar');
    expect(g).toEqual({
      key: [5, null], labels: ['الصف الأول الثانوي', 'غير محدد'], count: 3, sums: { balanceDue: 150 },
      domain: { and: [['gradeId', '=', 5], ['status', 'not set']] },
    });
    const month = mapGroupRow(parseGroupBy(student, ['joinDate:month']), [], { k0: '2026-10-01', n: 2 }, 'en');
    expect(month.labels).toEqual(['October 2026']);
    expect(month.domain).toEqual({ and: [['joinDate', '>=', '2026-10-01'], ['joinDate', '<', '2026-11-01']] });
    expect(dateBucketLabel('2026-10-01', 'month', 'ar')).toBe('أكتوبر 2026');
  });
});
