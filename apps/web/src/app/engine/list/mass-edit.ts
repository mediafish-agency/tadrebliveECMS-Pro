import { bulkEditFields, type ModelDef } from '@ecms/shared';

/** The engine's per-request cap of a bulk update (apps/api registry/dto.ts BULK_PER_RECORD_MAX). */
export const MASS_EDIT_MAX = 500;

/** A note the confirmation adds for a field whose change does more than set the value (model.field → i18n key). */
const MASS_EDIT_NOTES: Readonly<Record<string, string>> = { 'enrollment.startDate': 'engine.list.massEditDuesNote' };

/** The fields «تعديل جماعي» offers: the model's bulk-editable ones (date fields: all the dialog edits so far), for a user who may update. */
export function massEditFields(meta: ModelDef | null | undefined, canUpdate: boolean): string[] {
  if (!meta || !canUpdate) return [];
  return bulkEditFields(meta).filter((f) => meta.fields[f]?.type === 'date');
}

/** The confirmation's extra note for a field, if it has one. */
export const massEditNote = (model: string, field: string): string | undefined => MASS_EDIT_NOTES[`${model}.${field}`];
