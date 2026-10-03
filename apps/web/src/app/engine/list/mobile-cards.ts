import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TID, type FieldDef } from '@ecms/shared';
import { LabelPipe } from '../../core/i18n/pipes';
import { StatusBadge } from '../../shared/ui/status-badge';
import { statusField } from '../domain/model-meta';
import { ListCell } from './list-cell';
import { ListStore } from './list-store';
import type { RowOpenEvent } from './list-table';

/** Phones (<600px): one card per record — display name, two secondary fields and the status badge. */
@Component({
  selector: 'ecms-mobile-cards',
  imports: [MatIconModule, LabelPipe, ListCell, StatusBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: flex; flex-direction: column; gap: 8px; padding-inline: 12px; padding-block-end: 16px; }
    .card { display: flex; align-items: center; gap: 12px; padding: 12px; border-radius: 14px; text-align: start; inline-size: 100%;
      background: var(--mat-sys-surface); border: 1px solid var(--mat-sys-outline-variant); color: inherit; font: inherit; cursor: pointer; }
    .card:active { background: var(--mat-sys-surface-container); }
    .card:focus-visible { outline: 2px solid var(--mat-sys-primary); }
    .body { flex: 1; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .name { font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .line { display: flex; gap: 6px; color: var(--mat-sys-on-surface-variant); font-size: 13px; min-inline-size: 0; }
    .line .k { flex: none; }
    .line ecms-cell { flex: 1; }
    .chev { color: var(--mat-sys-outline); flex: none; }
    .skel { block-size: 72px; border-radius: 14px; background: var(--mat-sys-surface-container-high); animation: pulse 1.2s ease-in-out infinite; }
    @keyframes pulse { 50% { opacity: .45; } }
  `,
  template: `
    @if (store.firstLoad()) {
      @for (i of [0, 1, 2, 3, 4]; track i) { <div class="skel" aria-hidden="true"></div> }
    } @else {
      @for (rec of store.records(); track rec.id; let i = $index) {
        <button type="button" class="card" [attr.data-testid]="tid.list.row(i)" (click)="open.emit({ record: rec, ids: store.pageIds(), index: i })">
          <div class="body">
            <span class="name">
              @if (recDef(); as d) { <ecms-cell [def]="d" [value]="rec[store.meta()!.rec]" /> } @else { #{{ rec.id }} }
            </span>
            @for (f of secondary(); track f.key) {
              <span class="line"><span class="k">{{ f.def.label | l }}:</span><ecms-cell [def]="f.def" [value]="rec[f.key]" /></span>
            }
          </div>
          @if (status(); as s) { <ecms-status-badge [value]="$any(rec[s.key])" [options]="s.def.options ?? []" /> }
          <mat-icon class="chev rtl-flip" aria-hidden="true">chevron_right</mat-icon>
        </button>
      }
    }
  `,
})
export class MobileCards {
  protected readonly store = inject(ListStore);
  protected readonly tid = TID;
  readonly open = output<RowOpenEvent>();

  protected readonly recDef = computed<FieldDef | null>(() => {
    const m = this.store.meta();
    return m?.fields[m.rec] ?? null;
  });
  protected readonly status = computed(() => {
    const m = this.store.meta();
    const k = m ? statusField(m) : null;
    return m && k ? { key: k, def: m.fields[k]! } : null;
  });
  protected readonly secondary = computed(() => {
    const m = this.store.meta();
    if (!m) return [];
    const skip = new Set([m.rec, this.status()?.key]);
    return this.store.columns().filter((k) => !skip.has(k)).slice(0, 2).map((key) => ({ key, def: m.fields[key]! }));
  });
}
