import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { OPS_BY_TYPE, RANGE_NAMES, toLatinDigits, type Domain, type FieldDef, type M2O, type ModelDef, type Op } from '@ecms/shared';
import { I18nService } from '../../core/i18n/i18n.service';
import { LabelPipe } from '../../core/i18n/pipes';
import { M2oAutocomplete } from '../../shared/ui/m2o-autocomplete';
import { useSymbolIcons } from '../../shared/ui/icons';
import type { FilterItem } from '../domain/facets';

export interface CustomFilterData {
  meta: ModelDef;
}

/** translation slug per operator (engine.ops.<slug>) */
export const OP_SLUG: Record<Op, string> = {
  '=': 'eq', '!=': 'ne', '>': 'gt', '>=': 'gte', '<': 'lt', '<=': 'lte', in: 'in', 'not in': 'nin',
  ilike: 'ilike', 'not ilike': 'nilike', between: 'between', set: 'set', 'not set': 'nset', range: 'range',
};

const NO_VALUE: Op[] = ['set', 'not set'];
const NUMERIC = new Set(['int', 'money', 'decimal']);

interface Row {
  id: number;
  field: string;
  op: Op;
  value: unknown;
  value2: unknown;
  /** many2one picker control (id) and its display */
  m2o: FormControl<number | null>;
  m2oDisplay: M2O | null;
}

let rowSeq = 0;

/** «إضافة فلتر مخصص»: rows of field → operator (by type) → value; match all / any. Returns a FilterItem. */
@Component({
  selector: 'ecms-custom-filter-dialog',
  imports: [
    MatButtonModule, MatButtonToggleModule, MatDialogModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule,
    ReactiveFormsModule, TranslocoDirective, LabelPipe, M2oAutocomplete,
  ],
  providers: [provideTranslocoScope('engine')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './custom-filter.dialog.scss',
  templateUrl: './custom-filter.dialog.html',
})
export class CustomFilterDialog {
  private data = inject<CustomFilterData>(MAT_DIALOG_DATA);
  private ref = inject<MatDialogRef<CustomFilterDialog, FilterItem | undefined>>(MatDialogRef);
  private i18n = inject(I18nService);
  protected readonly meta = this.data.meta;
  protected readonly ranges = RANGE_NAMES;
  protected readonly opSlug = OP_SLUG;

  protected readonly fields = Object.entries(this.meta.fields)
    .filter(([, f]) => (f.filter || f.search) && !f.virtual)
    .map(([key, def]) => ({ key, def }));

  protected readonly rows = signal<Row[]>([this.newRow()]);
  protected readonly matchAll = signal(true);

  protected readonly valid = computed(() => this.rows().every((r) => this.leaf(r) !== null));

  constructor() {
    useSymbolIcons();
  }

  protected def(r: Row): FieldDef {
    return this.meta.fields[r.field]!;
  }

  protected ops(r: Row): Op[] {
    const def = this.def(r);
    const ops = OPS_BY_TYPE[def.type] ?? ['='];
    // free-text search fields are always searchable with ilike
    return def.filter ? ops : ops.filter((o) => o === 'ilike');
  }

  protected kind(r: Row): 'none' | 'text' | 'number' | 'date' | 'time' | 'bool' | 'select' | 'm2o' | 'range' {
    const t = this.def(r).type;
    if (NO_VALUE.includes(r.op)) return 'none';
    if (r.op === 'range') return 'range';
    if (t === 'bool') return 'bool';
    if (t === 'selection') return 'select';
    if (t === 'many2one') return r.op === 'ilike' ? 'text' : 'm2o';
    if (NUMERIC.has(t)) return 'number';
    if (t === 'date' || t === 'datetime') return 'date';
    if (t === 'time') return 'time';
    return 'text';
  }

  protected multi(r: Row): boolean {
    return r.op === 'in' || r.op === 'not in';
  }

  private newRow(field?: string): Row {
    const key = field ?? this.fields[0]?.key ?? 'id';
    const row: Row = { id: ++rowSeq, field: key, op: '=', value: null, value2: null, m2o: new FormControl<number | null>(null), m2oDisplay: null };
    row.op = this.meta.fields[key] ? this.ops(row)[0] ?? '=' : '=';
    if (this.meta.fields[key]?.type === 'bool') row.value = true;
    return row;
  }

  protected patch(id: number, patch: Partial<Row>): void {
    this.rows.update((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  protected setField(r: Row, field: string): void {
    const fresh = this.newRow(field);
    this.rows.update((rs) => rs.map((x) => (x.id === r.id ? { ...fresh, id: r.id } : x)));
  }

  protected setOp(r: Row, op: Op): void {
    const keep = this.kind({ ...r, op }) === this.kind(r) && this.multi({ ...r, op }) === this.multi(r);
    this.patch(r.id, keep ? { op } : { op, value: this.def(r).type === 'bool' ? true : null, value2: null });
  }

  protected inputValue(e: Event): string {
    return (e.target as HTMLInputElement).value;
  }

  protected addRow(): void {
    this.rows.update((rs) => [...rs, this.newRow()]);
  }

  protected removeRow(r: Row): void {
    this.rows.update((rs) => (rs.length > 1 ? rs.filter((x) => x.id !== r.id) : rs));
  }

  protected onM2oPicked(r: Row, v: M2O | null): void {
    this.patch(r.id, { value: v?.id ?? null, m2oDisplay: v });
  }

  /** Domain leaf for a row, or null while incomplete. */
  private leaf(r: Row): Domain | null {
    const kind = this.kind(r);
    if (kind === 'none') return [r.field, r.op];
    const num = (v: unknown) => {
      const n = Number(toLatinDigits(String(v ?? '')).replace(/,/g, ''));
      return v === null || v === '' || Number.isNaN(n) ? null : n;
    };
    const conv = (v: unknown) => (kind === 'number' ? num(v) : v === '' || v === undefined ? null : v);
    if (r.op === 'between') {
      const a = conv(r.value);
      const b = conv(r.value2);
      return a === null || b === null ? null : [r.field, 'between', [a, b]];
    }
    if (this.multi(r)) {
      const list = Array.isArray(r.value)
        ? r.value
        : String(r.value ?? '').split(/[,،]/).map((s) => s.trim()).filter(Boolean).map((s) => (kind === 'number' ? num(s) : s));
      return list.length && !list.includes(null) ? [r.field, r.op, list] : null;
    }
    const v = conv(r.value);
    return v === null ? null : [r.field, r.op, v];
  }

  private describe(r: Row): string {
    const def = this.def(r);
    const op = this.i18n.t(`engine.ops.${OP_SLUG[r.op]}`);
    const kind = this.kind(r);
    const show = (v: unknown): string => {
      if (kind === 'select') return this.i18n.l(def.options?.find((o) => o.value === v)?.label) || String(v);
      if (kind === 'bool') return this.i18n.t(v ? 'common.yes' : 'common.no');
      if (kind === 'm2o') return r.m2oDisplay?.display ?? String(v);
      if (kind === 'range') return this.i18n.t(`engine.periods.${String(v)}`);
      return String(v);
    };
    let value = '';
    if (kind !== 'none') {
      if (r.op === 'between') value = `${show(r.value)} – ${show(r.value2)}`;
      else if (Array.isArray(r.value)) value = r.value.map(show).join('، ');
      else value = show(r.value);
    }
    return `${this.i18n.l(def.label)} ${op} ${value}`.trim();
  }

  protected apply(): void {
    const rows = this.rows();
    const leaves = rows.map((r) => this.leaf(r));
    if (leaves.some((l) => l === null)) return;
    const parts = leaves as Domain[];
    const domain: Domain = parts.length === 1 ? parts[0]! : this.matchAll() ? { and: parts } : { or: parts };
    const joiner = ` ${this.i18n.t(this.matchAll() ? 'engine.custom.and' : 'engine.cp.or')} `;
    const text = rows.map((r) => this.describe(r)).join(joiner);
    this.ref.close({ key: `custom:${Date.now().toString(36)}`, label: { ar: text, en: text }, domain });
  }
}
