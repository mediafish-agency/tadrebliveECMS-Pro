import { describe, expect, it } from 'vitest';
import { getModelDef } from '@ecms/shared';
import { MASS_EDIT_MAX, massEditFields, massEditNote } from './mass-edit';

describe('«تعديل جماعي» (mass edit)', () => {
  it('offers the enrollment start date to a user who may update, nothing otherwise', () => {
    const enrollment = getModelDef('enrollment');
    expect(massEditFields(enrollment, true)).toEqual(['startDate']);
    expect(massEditFields(enrollment, false)).toEqual([]);
    expect(massEditFields(null, true)).toEqual([]);
  });

  it('offers nothing on a model without bulk-editable fields', () => {
    expect(massEditFields(getModelDef('student'), true)).toEqual([]);
    expect(massEditFields(getModelDef('group'), true)).toEqual([]);
  });

  it('warns that an enrollment start date recalculates the dues; other fields carry no note', () => {
    expect(massEditNote('enrollment', 'startDate')).toBe('engine.list.massEditDuesNote');
    expect(massEditNote('enrollment', 'endDate')).toBeUndefined();
  });

  it('keeps the API per-request cap', () => {
    expect(MASS_EDIT_MAX).toBe(500);
  });
});
