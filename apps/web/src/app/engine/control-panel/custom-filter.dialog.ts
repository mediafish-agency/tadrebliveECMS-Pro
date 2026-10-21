import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import {
  TuiButton, TuiCalendar, TuiDataList, TuiDropdown, TuiInput, TuiLabel, TuiSelectLike, TuiTextfield,
} from '@taiga-ui/core';
import type { TuiStringHandler } from '@taiga-ui/cdk';
import {
  TuiChevron, TuiInputChip, TuiInputDate, TuiInputNumber, TuiMultiSelect, TuiSegmented, TuiSelect,
} from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { merge, type Subscription } from 'rxjs';
import { OPS_BY_TYPE, RANGE_NAMES, toLatinDigits, type Domain, type FieldDef, type M2O, type ModelDef, type Op } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LabelPipe } from '../../core/i18n/pipes';
import { dialogContext } from '../../core/ui/dialogs';
import { useLatinDigits } from '../../shared/forms/latin-digits';
import { TIME24_RE, formatTime12 } from '@ecms/client/format/time12';
import { M2oAutocomplete } from '../../shared/ui/m2o-autocomplete';
import { TimeInput } from '../../shared/ui/time-input';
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

type ValueKind = 'none' | 'text' | 'number' | 'date' | 'time' | 'bool' | 'select' | 'm2o' | 'range';

/** One condition row; every input is a FormControl (Taiga controls bind through Angular forms). */
interface Row {
  id: number;
  field: FormControl<string>;
  op: FormControl<Op>;
  value: FormControl<unknown>;
  value2: FormControl<unknown>;
  /** many2one picker (id) and the display of the picked record */
  m2o: FormControl<number | null>;
  m2oDisplay: M2O | null;
  sub: Subscription;
}

interface RowView {
  row: Row;
  def: FieldDef;
  kind: ValueKind;
  multi: boolean;
  ops: Op[];
  /** label of a selection option value (Taiga stringify) */
  optLabel: TuiStringHandler<string>;
}

let rowSeq = 0;

/** «إضافة تصفية مخصصة»: rows of field → operator (by type) → value; match all / any. Resolves with a FilterItem. */
@Component({
  selector: 'ecms-custom-filter-dialog',
  imports: [
    ReactiveFormsModule, TranslocoDirective, LabelPipe, M2oAutocomplete, TimeInput,
    TuiButton, TuiCalendar, TuiDataList, TuiDropdown, TuiInput, TuiLabel, TuiSelectLike, TuiTextfield,
    TuiChevron, TuiInputChip, TuiInputDate, TuiInputNumber, TuiMultiSelect, TuiSegmented, TuiSelect,
  ],
  providers: [provideTranslocoScope('engine')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './custom-filter.dialog.scss',
  templateUrl: './custom-filter.dialog.html',
})
export class CustomFilterDialog {
  protected readonly ctx = dialogContext<CustomFilterData, FilterItem>();
  private i18n = inject(I18nService);
  private destroyRef = inject(DestroyRef);
  protected readonly meta = this.ctx.data.meta;
  protected readonly ranges = RANGE_NAMES;
  protected readonly opSlug = OP_SLUG;

  protected readonly fields = Object.entries(this.meta.fields)
    .filter(([, f]) => (f.filter || f.search) && !f.virtual)
    .map(([key, def]) => ({ key, def }));
  protected readonly fieldKeys = this.fields.map((f) => f.key);

  /** bumps on every control change: the row views below are signals, the controls are not */
  private readonly tick = signal(0);
  protected readonly rows = signal<Row[]>([]);
  protected readonly matchIndex = signal(0); // 0 = all conditions, 1 = any
  protected readonly views = computed<RowView[]>(() => {
    this.tick();
    return this.rows().map((row) => {
      const def = this.def(row);
      return { row, def, kind: this.kind(row), multi: this.multi(row), ops: this.ops(row), optLabel: this.optionLabel(def) };
    });
  });
  protected readonly valid = computed(() => {
    this.tick();
    return this.rows().every((r) => this.leaf(r) !== null);
  });

  // Taiga select labels
  protected readonly fieldLabel: TuiStringHandler<string> = (k) => this.i18n.l(this.meta.fields[k]?.label) || k;
  protected readonly opLabel: TuiStringHandler<Op> = (o) => (o ? this.i18n.t(`engine.ops.${OP_SLUG[o]}`) : '');
  protected readonly rangeLabel: TuiStringHandler<string> = (r) => (r ? this.i18n.t(`engine.periods.${r}`) : '');
  protected readonly boolLabel: TuiStringHandler<boolean | null> = (v) => (v === null || v === undefined ? '' : this.i18n.t(v ? 'common.yes' : 'common.no'));
  private optionLabel(def: FieldDef): TuiStringHandler<string> {
    return (v) => this.i18n.l(def.options?.find((o) => o.value === v)?.label) || String(v ?? '');
  }

  constructor() {
    useLatinDigits();
    this.rows.set([this.newRow()]);
    this.destroyRef.onDestroy(() => this.rows().forEach((r) => r.sub.unsubscribe()));
  }

  private def(r: Row): FieldDef {
    return this.meta.fields[r.field.value]!;
  }

  private ops(r: Row): Op[] {
    const def = this.def(r);
    const ops = OPS_BY_TYPE[def.type] ?? ['='];
    // free-text search fields are always searchable with ilike
    return def.filter ? ops : ops.filter((o) => o === 'ilike');
  }

  private kind(r: Row, op: Op = r.op.value): ValueKind {
    const t = this.def(r).type;
    if (NO_VALUE.includes(op)) return 'none';
    if (op === 'range') return 'range';
    if (t === 'bool') return 'bool';
    if (t === 'selection') return 'select';
    if (t === 'many2one') return op === 'ilike' ? 'text' : 'm2o';
    if (NUMERIC.has(t)) return 'number';
    if (t === 'date' || t === 'datetime') return 'date';
    if (t === 'time') return 'time';
    return 'text';
  }

  private multi(r: Row, op: Op = r.op.value): boolean {
    return op === 'in' || op === 'not in';
  }

  private newRow(field?: string): Row {
    const key = field ?? this.fields[0]?.key ?? 'id';
    const row: Row = {
      id: ++rowSeq,
      field: new FormControl(key, { nonNullable: true }),
      op: new FormControl<Op>('=', { nonNullable: true }),
      value: new FormControl<unknown>(null),
      value2: new FormControl<unknown>(null),
      m2o: new FormControl<number | null>(null),
      m2oDisplay: null,
      sub: null as unknown as Subscription,
    };
    if (this.meta.fields[key]) {
      row.op.setValue(this.ops(row)[0] ?? '=', { emitEvent: false });
      if (this.meta.fields[key].type === 'bool') row.value.setValue(true, { emitEvent: false });
    }
    let lastOp = row.op.value;
    row.sub = merge(row.field.valueChanges, row.op.valueChanges, row.value.valueChanges, row.value2.valueChanges, row.m2o.valueChanges).subscribe(() => {
      this.tick.update((n) => n + 1);
    });
    row.sub.add(row.field.valueChanges.subscribe((f) => this.resetRow(row, f)));
    row.sub.add(
      row.op.valueChanges.subscribe((op) => {
        // keep the value when the editor stays the same (e.g. = → !=), otherwise start over
        const keep = this.kind(row, op) === this.kind(row, lastOp) && this.multi(row, op) === this.multi(row, lastOp);
        lastOp = op;
        if (!keep) this.clearValues(row);
      }),
    );
    return row;
  }

  private resetRow(row: Row, field: string): void {
    if (!this.meta.fields[field]) return;
    this.clearValues(row);
    row.op.setValue(this.ops(row)[0] ?? '=');
  }

  private clearValues(row: Row): void {
    row.value.setValue(this.def(row).type === 'bool' ? true : null, { emitEvent: false });
    row.value2.setValue(null, { emitEvent: false });
    row.m2o.setValue(null, { emitEvent: false });
    row.m2oDisplay = null;
    this.tick.update((n) => n + 1);
  }

  protected addRow(): void {
    this.rows.update((rs) => [...rs, this.newRow()]);
  }

  protected removeRow(r: Row): void {
    if (this.rows().length < 2) return;
    r.sub.unsubscribe();
    this.rows.update((rs) => rs.filter((x) => x.id !== r.id));
  }

  protected onM2oPicked(r: Row, v: M2O | null): void {
    r.m2oDisplay = v;
    this.tick.update((n) => n + 1);
  }

  /** Domain leaf for a row, or null while incomplete. */
  private leaf(r: Row): Domain | null {
    const kind = this.kind(r);
    const field = r.field.value;
    const op = r.op.value;
    if (kind === 'none') return [field, op];
    if (kind === 'm2o') {
      const id = r.m2o.value;
      return id === null ? null : [field, op, id];
    }
    const num = (v: unknown) => {
      if (typeof v === 'number') return v;
      const n = Number(toLatinDigits(String(v ?? '')).replace(/,/g, ''));
      return v === null || v === '' || Number.isNaN(n) ? null : n;
    };
    const conv = (v: unknown) =>
      kind === 'number' ? num(v)
      : kind === 'time' ? (TIME24_RE.test(String(v ?? '')) ? v : null) // half-typed times keep the row incomplete
      : v === '' || v === undefined ? null : v;
    if (op === 'between') {
      const a = conv(r.value.value);
      const b = conv(r.value2.value);
      return a === null || b === null ? null : [field, 'between', [a, b]];
    }
    if (this.multi(r)) {
      const raw = r.value.value;
      const list = Array.isArray(raw)
        ? raw
        : String(raw ?? '').split(/[,،]/).map((s) => s.trim()).filter(Boolean).map((s) => (kind === 'number' ? num(s) : s));
      return list.length && !list.includes(null) ? [field, op, list] : null;
    }
    const v = conv(r.value.value);
    return v === null ? null : [field, op, v];
  }

  private describe(r: Row): string {
    const def = this.def(r);
    const op = this.i18n.t(`engine.ops.${OP_SLUG[r.op.value]}`);
    const kind = this.kind(r);
    const show = (v: unknown): string => {
      if (kind === 'select') return this.i18n.l(def.options?.find((o) => o.value === v)?.label) || String(v);
      if (kind === 'bool') return this.i18n.t(v ? 'common.yes' : 'common.no');
      if (kind === 'range') return this.i18n.t(`engine.periods.${String(v)}`);
      if (kind === 'time') return formatTime12(String(v), { lang: this.i18n.lang(), arabicDigits: this.i18n.numerals() === 'arab' }) || String(v);
      return String(v);
    };
    let value = '';
    if (kind === 'm2o') value = r.m2oDisplay?.display ?? String(r.m2o.value ?? '');
    else if (kind !== 'none') {
      const v = r.value.value;
      if (r.op.value === 'between') value = `${show(v)} – ${show(r.value2.value)}`;
      else if (Array.isArray(v)) value = v.map(show).join('، ');
      else value = show(v);
    }
    return `${this.i18n.l(def.label)} ${op} ${value}`.trim();
  }

  protected apply(): void {
    const rows = this.rows();
    const leaves = rows.map((r) => this.leaf(r));
    if (leaves.some((l) => l === null)) return;
    const parts = leaves as Domain[];
    const all = this.matchIndex() === 0;
    const domain: Domain = parts.length === 1 ? parts[0]! : all ? { and: parts } : { or: parts };
    const joiner = ` ${this.i18n.t(all ? 'engine.custom.and' : 'engine.cp.or')} `;
    const text = rows.map((r) => this.describe(r)).join(joiner);
    this.ctx.close({ key: `custom:${Date.now().toString(36)}`, label: { ar: text, en: text }, domain });
  }
}
