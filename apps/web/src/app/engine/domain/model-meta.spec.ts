import '@angular/compiler'; // JIT for the partially compiled Angular packages (model-meta imports injectable services)
import { describe, expect, it } from 'vitest';
import { MODELS, SEEDED_ROLES, canSeeBalances, canSeeCosts, invReceiptModel, studentModel, type Domain, type ModelDef, type PermUser } from '@ecms/shared';
import { defaultFacets, domainFieldsKnown, domainMentions, facetsToDomain, sanitizeFacets, type Facet } from './facets';
import { defaultColumns, optionalColumns, viewerModel, viewerRights } from './model-meta';
import { knownOrder, parseApiOrder, parseUrlOrder } from './order';

const role = (key: string): PermUser => ({ isOwner: false, roles: [key], perms: SEEDED_ROLES.find((r) => r.key === key)!.permissions });
const teacher = role('teacher');
const assistant = role('assistant');
const secretary = role('secretary');
const owner: PermUser = { isOwner: true, roles: [], perms: ['*'] };

const MONEY = ['balanceDue', 'overdueAmount', 'credit'];
/** every field a domain names */
const leaves = (d: Domain | null): string[] => {
  if (!d) return [];
  if (Array.isArray(d)) return [d[0]];
  if ('and' in d) return d.and.flatMap(leaves);
  if ('or' in d) return d.or.flatMap(leaves);
  return leaves(d.not);
};

/** A teacher's saved favorite from before the privacy fix: «لديه مستحقات», a custom «المستحق > 500», a sort by it. */
const OLD_FAVORITE: Facet[] = [
  { kind: 'filter', group: 'money', items: [{ key: 'owing' }, { key: 'overdue' }] },
  { kind: 'filter', group: 'status', items: [{ key: 'active' }] },
  { kind: 'filter', group: 'custom:1', items: [{ key: 'custom:1', label: { ar: 'مستحق كبير', en: 'Big due' }, domain: { and: [['balanceDue', '>', 500], ['status', '=', 'active']] } }] },
  { kind: 'filter', group: 'custom:2', items: [{ key: 'custom:2', label: { ar: 'الصف', en: 'Grade' }, domain: ['gradeId', '=', 3] }] },
];

describe('canSeeBalances (who the engine hides the money fields from)', () => {
  it('teachers and assistants may not, the secretary and the owner may', () => {
    expect(canSeeBalances(teacher)).toBe(false);
    expect(canSeeBalances(assistant)).toBe(false);
    expect(canSeeBalances(secretary)).toBe(true);
    expect(canSeeBalances(owner)).toBe(true);
  });
});

describe('viewerModel: the student model for a teacher vs a secretary', () => {
  const forTeacher = viewerModel(studentModel, canSeeBalances(teacher));
  const forSecretary = viewerModel(studentModel, canSeeBalances(secretary));

  it('the secretary gets the registry model itself (nothing hidden)', () => {
    expect(forSecretary).toBe(studentModel);
    expect(defaultColumns(forSecretary)).toContain('balanceDue');
    expect(optionalColumns(forSecretary)).toEqual(expect.arrayContaining(MONEY));
    expect(forSecretary.filters?.map((f) => f.key)).toEqual(expect.arrayContaining(['owing', 'overdue']));
  });

  it('the teacher: no money field in the default or optional columns, the fields or the form', () => {
    for (const k of MONEY) expect(forTeacher.fields[k]).toBeUndefined();
    expect(defaultColumns(forTeacher)).toEqual(defaultColumns(studentModel).filter((k) => !MONEY.includes(k)));
    expect(defaultColumns(forTeacher)).toEqual(expect.arrayContaining(['code', 'nameAr', 'status']));
    expect(optionalColumns(forTeacher).some((k) => MONEY.includes(k))).toBe(false);
    expect(Object.values(forTeacher.fields).some((f) => f.balances)).toBe(false);
    expect(forTeacher.form?.flatMap((s) => s.fields).some((k) => MONEY.includes(k))).toBe(false);
    // everything else is untouched
    expect(Object.keys(forTeacher.fields)).toEqual(Object.keys(studentModel.fields).filter((k) => !MONEY.includes(k)));
    expect(forTeacher.order).toBe(studentModel.order);
  });

  it('the teacher: «لديه مستحقات» / «متأخر في السداد» leave the filter menu; the default filter stays', () => {
    const keys = forTeacher.filters!.map((f) => f.key);
    expect(keys).not.toContain('owing');
    expect(keys).not.toContain('overdue');
    expect(keys).toEqual(expect.arrayContaining(['active', 'suspended', 'no_group', 'archived']));
    expect(forTeacher.defaultFilters).toEqual(['active']);
    expect(defaultFacets(forTeacher)).toEqual(defaultFacets(studentModel));
  });

  it('is computed once per model (stable for signals)', () => {
    expect(viewerModel(studentModel, false)).toBe(forTeacher);
  });

  it('an old favorite or ?q= link: the money filters and a custom filter on «المستحق» are dropped for the teacher only', () => {
    const t = sanitizeFacets(OLD_FAVORITE, forTeacher);
    const s = sanitizeFacets(OLD_FAVORITE, forSecretary);
    expect(t.flatMap((f) => (f.kind === 'filter' ? f.items.map((i) => i.key) : []))).toEqual(['active', 'custom:2']);
    expect(s.flatMap((f) => (f.kind === 'filter' ? f.items.map((i) => i.key) : []))).toEqual(['owing', 'overdue', 'active', 'custom:1', 'custom:2']);
    const compiled = facetsToDomain(t, forTeacher);
    expect(leaves(compiled.domain).some((k) => MONEY.includes(k))).toBe(false);
    expect(leaves(facetsToDomain(s, forSecretary).domain)).toEqual(expect.arrayContaining(['balanceDue', 'overdueAmount']));
    // facets that reach the store anyway (unsanitized) compile without them too
    expect(leaves(facetsToDomain(OLD_FAVORITE, forTeacher).domain).some((k) => MONEY.includes(k))).toBe(false);
  });

  it('a field facet and a group-by on a money field are dropped for the teacher', () => {
    const raw = [
      { kind: 'field', field: 'balanceDue', values: [{ value: 100, op: '=', label: '100' }] },
      { kind: 'groupBy', fields: [{ field: 'balanceDue' }, { field: 'status' }] },
    ];
    expect(sanitizeFacets(raw, forTeacher)).toEqual([{ kind: 'groupBy', fields: [{ field: 'status' }] }]);
  });

  it('a saved sort or a ?o= link by «المستحق» is dropped for the teacher, kept for the secretary', () => {
    const saved = parseApiOrder('balanceDue desc, nameAr asc');
    expect(knownOrder(saved, forTeacher)).toEqual([{ field: 'nameAr', dir: 'asc' }]);
    expect(knownOrder(saved, forSecretary)).toEqual(saved);
    expect(knownOrder(parseApiOrder('id desc'), forTeacher)).toEqual([{ field: 'id', dir: 'desc' }]);
    expect(parseUrlOrder('-balanceDue', forTeacher)).toBeNull();
    expect(parseUrlOrder('-balanceDue', forSecretary)).toEqual([{ field: 'balanceDue', dir: 'desc' }]);
  });
});

describe('viewerModel over the whole registry', () => {
  const models = Object.values(MODELS) as ModelDef[];

  it('models without money fields come back as they are', () => {
    for (const m of models) {
      if (Object.values(m.fields).some((f) => f.balances || f.finance)) continue;
      expect(viewerModel(m, false), m.name).toBe(m);
    }
  });

  it('no restricted model keeps a money field, or a filter / default filter / form field / order that needs one', () => {
    for (const m of models) {
      const hidden = Object.entries(m.fields).filter(([, f]) => f.balances || f.finance).map(([k]) => k);
      const v = viewerModel(m, false);
      expect(Object.values(v.fields).some((f) => f.balances || f.finance), m.name).toBe(false);
      for (const f of v.filters ?? []) expect(hidden.some((k) => domainMentions(f.domain, k)), `${m.name}.${f.key}`).toBe(false);
      for (const k of v.defaultFilters ?? []) expect(v.filters?.some((f) => f.key === k), `${m.name} default ${k}`).toBe(true);
      expect(v.form?.flatMap((s) => s.fields).some((k) => hidden.includes(k)) ?? false, m.name).toBe(false);
      expect(hidden.some((k) => v.order.includes(k)), m.name).toBe(false);
    }
  });

  it('every predefined filter names known fields only (the custom-filter check never drops a registry filter)', () => {
    for (const m of models) for (const f of m.filters ?? []) expect(domainFieldsKnown(f.domain, m), `${m.name}.${f.key}`).toBe(true);
  });

  it('domainFieldsKnown refuses malformed domains', () => {
    expect(domainFieldsKnown(['nameAr', 'ilike', 'x'], studentModel)).toBe(true);
    expect(domainFieldsKnown(['id', 'in', [1, 2]], studentModel)).toBe(true);
    expect(domainFieldsKnown(['nope', '=', 1], studentModel)).toBe(false);
    expect(domainFieldsKnown({ not: ['balanceDue', '>', 0] }, viewerModel(studentModel, false))).toBe(false);
    expect(domainFieldsKnown({ or: [] }, studentModel)).toBe(true);
    expect(domainFieldsKnown({ x: 1 } as unknown as Domain, studentModel)).toBe(false);
    expect(domainFieldsKnown(null as unknown as Domain, studentModel)).toBe(false);
  });
});

describe('viewerModel: costs (FieldDef.finance) only with report:finance', () => {
  const accountant = role('accountant');
  it('a goods receipt\'s total cost: hidden from the secretary (who sees balances), shown to the accountant', () => {
    expect(Object.entries(invReceiptModel.fields).filter(([, f]) => f.finance).map(([k]) => k)).toEqual(['totalCost']);
    expect(canSeeCosts(secretary)).toBe(false);
    expect(canSeeCosts(teacher)).toBe(false);
    expect(canSeeCosts(accountant)).toBe(true);
    const forSecretary = viewerModel(invReceiptModel, viewerRights(secretary));
    expect(forSecretary.fields).not.toHaveProperty('totalCost');
    expect(forSecretary.fields).toHaveProperty('receiptNo');
    expect(viewerModel(invReceiptModel, viewerRights(accountant))).toBe(invReceiptModel);
    expect(viewerModel(invReceiptModel, viewerRights(owner))).toBe(invReceiptModel);
    // the student's balances stay a separate right: the secretary keeps them
    expect(viewerModel(studentModel, viewerRights(secretary))).toBe(studentModel);
  });
});
