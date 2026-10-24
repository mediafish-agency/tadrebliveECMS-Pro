import { describe, expect, it } from 'vitest';
import { bulkEditFields } from '../src/model.js';
import { MODELS, PLATFORM_MODELS, enrollmentModel } from '../src/registry/index.js';

/**
 * «تعديل جماعي» (mass edit) is opt-in per field (`bulkEdit`): the generic engine refuses a bulk update of any other
 * field (422 bulk_field_not_allowed). A new flag must be a deliberate decision — its update hooks must make a mass
 * change safe — so the full list is pinned here.
 */
describe('bulkEdit fields', () => {
  it('only enrollment.startDate is bulk-editable', () => {
    const flagged = [...Object.values(MODELS), ...Object.values(PLATFORM_MODELS)].flatMap((m) =>
      Object.entries(m.fields).filter(([, f]) => f.bulkEdit).map(([k]) => `${m.scope}:${m.name}.${k}`));
    expect(flagged).toEqual(['tenant:enrollment.startDate']);
  });

  it('bulkEditFields lists the writable flagged fields of a model', () => {
    expect(bulkEditFields(enrollmentModel)).toEqual(['startDate']);
    expect(bulkEditFields({ ...enrollmentModel, fields: { x: { type: 'date', label: { ar: 'س', en: 'X' }, readonly: true, bulkEdit: true } } })).toEqual([]);
  });
});
