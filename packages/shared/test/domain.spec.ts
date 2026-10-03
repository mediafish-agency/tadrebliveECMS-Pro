import { describe, expect, it } from 'vitest';
import type { FieldType, ModelDef } from '../src/model.js';
import { MODELS, PLATFORM_MODELS } from '../src/registry/index.js';
import {
  DOMAIN_TOKENS,
  OPS_BY_TYPE,
  RANGE_NAMES,
  and,
  isLeaf,
  or,
  type Domain,
  type Leaf,
} from '../src/query/domain.js';

describe('domain helpers', () => {
  const a: Leaf = ['status', '=', 'active'];
  const b: Leaf = ['balanceDue', '>', 0];

  it('and() / or() wrap their operands', () => {
    expect(and(a, b)).toEqual({ and: [a, b] });
    expect(or(a, b)).toEqual({ or: [a, b] });
  });

  it('drop null, undefined and false operands (conditional facets)', () => {
    const maybe = (on: boolean): Domain | false => on && b;
    expect(and(a, null, undefined, maybe(false))).toEqual({ and: [a] });
    expect(or(maybe(true), null)).toEqual({ or: [b] });
    expect(and()).toEqual({ and: [] });
  });

  it('nest', () => {
    expect(and(a, or(b, { not: a }))).toEqual({ and: [a, { or: [b, { not: a }] }] });
  });

  it('isLeaf distinguishes leaves from boolean nodes', () => {
    expect(isLeaf(a)).toBe(true);
    expect(isLeaf(and(a))).toBe(false);
    expect(isLeaf({ not: a })).toBe(false);
  });
});

/** Every leaf of a domain tree. */
function leaves(d: Domain): Leaf[] {
  if (isLeaf(d)) return [d];
  if ('and' in d) return d.and.flatMap(leaves);
  if ('or' in d) return d.or.flatMap(leaves);
  return leaves(d.not);
}

function problemsIn(model: ModelDef, where: string, d: Domain): string[] {
  return leaves(d).flatMap(([field, op, value]) => {
    const f = model.fields[field];
    if (!f) return [`${where}: unknown field ${field}`];
    const out: string[] = [];
    if (!OPS_BY_TYPE[f.type].includes(op)) out.push(`${where}: op "${op}" not allowed on ${f.type} ${field}`);
    if (typeof value === 'string' && value.startsWith('$') && !(DOMAIN_TOKENS as readonly string[]).includes(value)) {
      out.push(`${where}: unknown token ${value}`);
    }
    if (op === 'range' && !(RANGE_NAMES as readonly unknown[]).includes(value)) out.push(`${where}: unknown range ${String(value)}`);
    return out;
  });
}

describe('registry domains are valid for the domain compiler', () => {
  const models = [...Object.values(MODELS), ...Object.values(PLATFORM_MODELS)];

  it('OPS_BY_TYPE covers every field type used by the registry', () => {
    const used = new Set<FieldType>(models.flatMap((m) => Object.values(m.fields).map((f) => f.type)));
    for (const t of used) expect(OPS_BY_TYPE[t], t).toBeDefined();
  });

  it.each(models.map((m) => [m.name, m] as const))('%s: filters, record rules and base domain', (_, m) => {
    const problems = [
      ...(m.filters ?? []).flatMap((f) => problemsIn(m, `filter ${f.key}`, f.domain)),
      ...(m.recordRules ?? []).flatMap((r) => problemsIn(m, `rule ${r.role}`, r.domain)),
      ...(m.baseDomain ? problemsIn(m, 'baseDomain', m.baseDomain) : []),
    ];
    expect(problems).toEqual([]);
  });

  it.each(models.map((m) => [m.name, m] as const))('%s: default filters exist', (_, m) => {
    const keys = new Set((m.filters ?? []).map((f) => f.key));
    expect((m.defaultFilters ?? []).filter((k) => !keys.has(k))).toEqual([]);
  });
});
