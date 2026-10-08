/**
 * The registry's JSON widgets on the generic write path (registry/write/coerce.ts + @ecms/shared json-widgets.ts): the
 * public sites render plan names, features and post titles straight from the platform DB, so a generic engine write
 * accepts only a well-formed `{ar, en}` / SaasPlanFeature[] — never `"x"`, `{}` without Arabic or an arbitrary array.
 */
import { describe, expect, it } from 'vitest';
import { validateWrite } from '../../src/registry/write/validator.js';
import { binding } from './helpers.js';

const plan = binding('saas-plan', 'platform');
const post = binding('cms-post', 'platform');
const redirect = binding('cms-redirect', 'platform');

function issues(model: typeof plan, body: unknown, mode: 'create' | 'update' = 'create'): { path: string; code: string }[] {
  try {
    validateWrite(model, body, mode);
    return [];
  } catch (e) {
    const res = (e as { getResponse(): { issues: { path: string; code: string }[] } }).getResponse();
    return res.issues.map(({ path, code }) => ({ path, code }));
  }
}

describe('bilingual and plan-features fields (generic writes)', () => {
  it('trims and keeps a well-formed L; English may stay empty', () => {
    const v = validateWrite(plan, { code: 'pro', name: { ar: ' الباقة ', en: '' }, features: [{ icon: 'check', text: { ar: 'كشف الحضور', en: 'Attendance' } }] }, 'create');
    expect(v['name']).toEqual({ ar: 'الباقة', en: '' });
    expect(v['features']).toEqual([{ icon: 'check', text: { ar: 'كشف الحضور', en: 'Attendance' } }]);
    expect(validateWrite(post, { title: { ar: 'مقال' } }, 'update')['title']).toEqual({ ar: 'مقال', en: '' });
  });

  it('refuses anything else with stable codes', () => {
    expect(issues(plan, { code: 'pro', name: 'x' })).toEqual([{ path: 'name', code: 'invalid_type' }]);
    expect(issues(plan, { code: 'pro', name: {} })).toEqual([{ path: 'name', code: 'required' }]);
    expect(issues(plan, { code: 'pro', name: { ar: '   ', en: 'Pro' } })).toEqual([{ path: 'name', code: 'required' }]);
    expect(issues(plan, { code: 'pro', name: { ar: 'أ', en: 'P', fr: 'x' } })).toEqual([{ path: 'name', code: 'invalid_type' }]);
    expect(issues(plan, { code: 'pro', name: { ar: 1, en: '' } })).toEqual([{ path: 'name', code: 'invalid_type' }]);
    expect(issues(plan, { code: 'pro', name: { ar: 'ب'.repeat(61), en: '' } })).toEqual([{ path: 'name', code: 'too_long' }]);
    expect(issues(plan, { code: 'pro', name: null })).toEqual([{ path: 'name', code: 'required' }]);
    expect(issues(plan, { code: 'pro', name: { ar: 'أ', en: '' }, features: [1] })).toEqual([{ path: 'features', code: 'invalid_type' }]);
    expect(issues(plan, { code: 'pro', name: { ar: 'أ', en: '' }, features: [{ icon: 'Bad Icon', text: { ar: 'x', en: 'y' } }] }))
      .toEqual([{ path: 'features', code: 'invalid_type' }]);
    const many = Array.from({ length: 13 }, () => ({ icon: 'check', text: { ar: 'x', en: 'y' } }));
    expect(issues(plan, { code: 'pro', name: { ar: 'أ', en: '' }, features: many })).toEqual([{ path: 'features', code: 'too_long' }]);
  });

  it('stores a redirect code as the number the smallint column holds', () => {
    expect(validateWrite(redirect, { fromPath: '/old', toPath: '/new', code: '302' }, 'create')['code']).toBe(302);
    expect(validateWrite(redirect, { fromPath: '/old', toPath: '/new' }, 'create')['code']).toBe(301);
    expect(issues(redirect, { fromPath: '/old', toPath: '/new', code: 307 })).toEqual([{ path: 'code', code: 'too_big' }]);
  });
});
