import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TuiButton, TuiCheckbox, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, type FieldDef, type GroupRow } from '@ecms/shared';
import { LabelPipe, MoneyPipe, NumPipe } from '../../core/i18n/pipes';
import { DisplayFormats, type TextFormat } from '../display/display-formats';
import type { GroupedRow } from './group-tree';
import { ListCell } from './list-cell';
import { ListStore, type ListRecord } from './list-store';

export interface RowOpenEvent {
  record: ListRecord;
  /** ids of the rows around it (record pager) */
  ids: number[];
  index: number;
}

interface Column { key: string; def: FieldDef; end: boolean; sortable: boolean; sort: 'asc' | 'desc' | null; sortIndex: number; fmt: TextFormat | null }

const END_ALIGNED = new Set(['money', 'int', 'decimal']);

/** Native <table class="ecms-table">: sticky header, sortable headers (shift = multi), Taiga checkboxes, grouped rows with counts/sums. */
@Component({
  selector: 'ecms-list-table',
  imports: [
    FormsModule, TuiButton, TuiButtonLoading, TuiCheckbox, TuiIcon, TuiLoader, TuiSkeleton, TranslocoDirective, LabelPipe, MoneyPipe, NumPipe, ListCell,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './list-table.scss',
  templateUrl: './list-table.html',
})
export class ListTable {
  protected readonly store = inject(ListStore);
  private readonly formats = inject(DisplayFormats);
  protected readonly tid = TID;
  readonly open = output<RowOpenEvent>();
  protected readonly skeleton = Array.from({ length: 8 }, (_, i) => i);

  protected readonly cols = computed<Column[]>(() => {
    const m = this.store.meta();
    if (!m) return [];
    const order = this.store.order();
    return this.store.columns().map((key) => {
      const def = m.fields[key]!;
      const i = order.findIndex((o) => o.field === key);
      return {
        key, def, end: END_ALIGNED.has(def.type), sortable: !!def.sort, sort: i >= 0 ? order[i]!.dir : null, sortIndex: order.length > 1 && i >= 0 ? i + 1 : 0,
        fmt: this.formats.text(m.name, key),
      };
    });
  });

  protected readonly selectable = computed(() => !this.store.embedded() || this.store.can('delete') || this.store.can('update'));
  /** select-all checkbox: checked · indeterminate (null) · unchecked */
  protected readonly pageState = computed<boolean | null>(() =>
    this.store.pageFullySelected() ? true : this.store.selection().size > 0 ? null : false,
  );

  protected sort(c: Column, e: MouseEvent): void {
    if (c.sortable) this.store.sortBy(c.key, e.shiftKey);
  }

  protected ariaSort(c: Column): 'ascending' | 'descending' | 'none' | null {
    if (!c.sortable) return null;
    return c.sort === 'asc' ? 'ascending' : c.sort === 'desc' ? 'descending' : 'none';
  }

  protected openFlat(record: ListRecord, index: number): void {
    this.open.emit({ record, ids: this.store.pageIds(), index });
  }

  protected openGrouped(row: Extract<GroupedRow, { kind: 'record' }>): void {
    this.open.emit({ record: row.record, ids: row.ids, index: row.index });
  }

  /** Enter/Space on a focused row activates it (not when the key comes from a checkbox inside). */
  protected activateKey(e: KeyboardEvent): boolean {
    const hit = (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') && (e.target as HTMLElement).tagName === 'TR';
    if (hit) e.preventDefault();
    return hit;
  }

  protected groupLabel(row: GroupRow): string {
    return groupLabelOf(row, this.store, this.formats);
  }

  protected more(row: Extract<GroupedRow, { kind: 'more' }>): void {
    const g = this.store.groups.findGroup(row.path);
    if (g) void this.store.groups.more(row, g.row, g.depth);
  }

  protected sum(row: GroupRow, key: string): number | null {
    const v = row.sums?.[key];
    return typeof v === 'number' ? v : null;
  }
}

/** A group's header: the server's label, or the words of the grouped field's display format for its raw key. */
export function groupLabelOf(
  row: GroupRow, store: { meta: () => { name: string } | null; groupBy: () => readonly { field: string }[] }, formats: DisplayFormats,
): string {
  const level = row.key.length - 1;
  const fmt = formats.text(store.meta()?.name, store.groupBy()[level]?.field);
  const key = row.key[level];
  const text = fmt && key !== null && key !== undefined && key !== '' ? formats.plain(fmt(key, {})) : null;
  return text ?? row.labels[row.labels.length - 1] ?? '';
}
