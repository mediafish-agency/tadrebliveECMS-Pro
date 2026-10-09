import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { FormControl } from '@angular/forms';
import { PLAN_FEATURES_LIMITS, checkPlanFeatures } from '@ecms/shared';
import { ICON_SUGGESTIONS, iconNameValidator, normalizePlanFeatures, planFeatureRows, planFeaturesErrors, planFeaturesValidator } from './json-widget-validators';

const ICONS = resolve(__dirname, '../../../../../../node_modules/@taiga-ui/icons/src');
const row = (icon: string, ar: string, en = '') => ({ icon, text: { ar, en } });

describe('plan-features widget validation (the API\'s checkPlanFeatures + an Arabic text per row)', () => {
  it('empty and valid lists pass; whatever passes here also passes the API', () => {
    expect(planFeaturesErrors(null)).toBeNull();
    expect(planFeaturesErrors([])).toBeNull();
    const ok = [row('users', 'عدد غير محدود من الطلاب', 'Unlimited students'), row('banknote', 'تحصيل المصروفات')];
    expect(planFeaturesErrors(ok)).toBeNull();
    expect(checkPlanFeatures(ok).ok).toBe(true);
  });

  it('too many rows, a row without Arabic text, a bad icon, a long text, anything else', () => {
    const many = Array.from({ length: PLAN_FEATURES_LIMITS.maxItems + 1 }, () => row('check', 'ميزة'));
    expect(planFeaturesErrors(many)).toEqual({ maxItems: { max: PLAN_FEATURES_LIMITS.maxItems } });
    expect(planFeaturesErrors([row('check', 'أ'), row('check', '  ', 'English only')])).toEqual({ required: { row: 1 } });
    expect(planFeaturesErrors([row('Check Mark', 'ميزة')])).toEqual({ icon: { row: 0 } });
    expect(planFeaturesErrors([row('@tui.check', 'ميزة')])).toEqual({ icon: { row: 0 } });
    expect(planFeaturesErrors([row('check', 'م'.repeat(PLAN_FEATURES_LIMITS.textMax + 1))])).toEqual({ maxlength: { requiredLength: PLAN_FEATURES_LIMITS.textMax } });
    expect(planFeaturesErrors({ icon: 'check' })).toEqual({ invalid: true });
    expect(planFeaturesErrors([{ icon: 'check', text: { ar: 'م', en: '' }, extra: 1 }])).toEqual({ invalid: true });
    expect(planFeaturesValidator(new FormControl([row('check', '')]))).toEqual({ required: { row: 0 } });
  });

  it('the editor emits trimmed rows and reads anything that is not a list as no rows', () => {
    expect(normalizePlanFeatures([{ icon: ' check ', text: { ar: ' ميزة ', en: null } }, { icon: null, text: null }])).toEqual([
      row('check', 'ميزة'), row('', ''),
    ]);
    expect(planFeatureRows('x')).toEqual([]);
    expect(planFeatureRows([row('check', 'م', 'F'), 'junk', { icon: 7 }])).toEqual([row('check', 'م', 'F'), row('', '')]);
  });
});

describe('icon widget', () => {
  it('a Lucide name without the @tui. prefix; empty is allowed (the field\'s own required says otherwise)', () => {
    for (const v of [null, '', 'circle-check', 'graduation-cap']) expect(iconNameValidator(new FormControl(v))).toBeNull();
    for (const v of ['Circle', '@tui.check', 'a b', 'x'.repeat(41), 7]) expect(iconNameValidator(new FormControl(v))).toEqual({ icon: true });
  });

  it('every suggested icon exists in @taiga-ui/icons, once', () => {
    expect(new Set(ICON_SUGGESTIONS).size).toBe(ICON_SUGGESTIONS.length);
    for (const n of ICON_SUGGESTIONS) expect(existsSync(join(ICONS, `${n}.svg`)), n).toBe(true);
  });
});

describe('every icon the console names exists (a missing name renders an empty square)', () => {
  it('@tui.<name> literals and `icon: \'<name>\'` entries of features/admin, engine/form and the menu', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|html)$/.test(f) && !f.endsWith('.spec.ts')) files.push(p);
      }
    };
    walk(resolve(__dirname, '../../features/admin'));
    walk(__dirname);
    files.push(resolve(__dirname, '../../core/layout/menu.ts'));
    const names = new Set<string>();
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/@tui\.([a-z0-9-]+)/g)) names.add(m[1]!);
      for (const m of src.matchAll(/\bicon: '([a-z0-9-]+)'/g)) names.add(m[1]!);
    }
    expect(names.size).toBeGreaterThan(50);
    const missing = [...names].filter((n) => !existsSync(join(ICONS, `${n}.svg`)));
    expect(missing).toEqual([]);
  });
});
