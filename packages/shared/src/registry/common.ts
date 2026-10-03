import type { FieldDef, SelectionOption } from '../model.js';
import { GOVERNORATES } from '../eg/governorates.js';

export const opt = (value: string, ar: string, en: string, color?: SelectionOption['color'], aliases?: string[]): SelectionOption => ({
  value,
  label: { ar, en },
  ...(color ? { color } : {}),
  ...(aliases ? { aliases } : {}),
});

export const ACTIVE_FIELD: FieldDef = {
  type: 'bool',
  label: { ar: 'نشط', en: 'Active' },
  filter: true,
  readonly: true,
  default: true,
};

export const CREATED_AT: FieldDef = {
  type: 'datetime',
  label: { ar: 'تاريخ الإنشاء', en: 'Created on' },
  readonly: true,
  sort: true,
  filter: true,
  groupBy: ['day', 'month', 'year'],
  list: 'optional',
  exp: true,
};

export const GOVERNORATE_OPTIONS: SelectionOption[] = GOVERNORATES.map(({ value, label, aliases }) => ({ value, label, ...(aliases ? { aliases } : {}) }));

export const ARCHIVED_FILTER_GROUP = 'archive';
