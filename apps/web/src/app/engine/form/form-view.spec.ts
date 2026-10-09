import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { getModelDef, type ModelDef } from '@ecms/shared';
import { statusField } from '../domain/model-meta';
import { autoFormFields } from './form-view';

const fieldsOf = (name: string) => {
  const meta = getModelDef(name, 'platform') as ModelDef;
  return autoFormFields(meta, statusField(meta));
};

describe('autoFormFields: the generic form of a model without its own layout', () => {
  it('a model with writable fields: those and the record name; never the status (the statusbar) or a json without an editor', () => {
    const lead = fieldsOf('lead');
    expect(lead).toContain('name');
    expect(lead).not.toContain('status');
    expect(lead).not.toContain('createdAt');
    const plan = fieldsOf('saas-plan');
    expect(plan).toEqual(expect.arrayContaining(['code', 'name', 'features', 'trialDays']));
    expect(plan).not.toContain('limits'); // json, no editor
  });

  it('a read-only record (a center subscription, an ops alert, a signup) shows its fields instead of an empty card', () => {
    expect(fieldsOf('saas-subscription')).toEqual(expect.arrayContaining(['tenantId', 'planId', 'trialEndsAt', 'currentPeriodEnd', 'exemptUntil']));
    expect(fieldsOf('saas-subscription')).not.toContain('state');
    const alert = fieldsOf('ops-alert');
    expect(alert).toEqual(expect.arrayContaining(['kind', 'severity', 'subject', 'count', 'lastAt', 'ackedAt']));
    expect(alert).not.toContain('details'); // json, no editor
    expect(fieldsOf('signup').length).toBeGreaterThan(3);
  });

  it('a center model keeps its writable layout (the fallback is for read-only records only)', () => {
    const meta = getModelDef('teacher', 'tenant') as ModelDef;
    const fields = autoFormFields(meta, statusField(meta));
    expect(fields).toContain('nameAr');
    expect(fields.every((k) => !meta.fields[k]!.readonly || k === meta.rec)).toBe(true);
  });
});
