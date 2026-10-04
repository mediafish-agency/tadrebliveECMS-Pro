import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';
import { TuiIcon } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TID, type FieldDef } from '@ecms/shared';
import { LabelPipe } from '../../core/i18n/pipes';
import { StatusBadge } from '../../shared/ui/status-badge';
import { statusField } from '../domain/model-meta';
import { ListCell } from './list-cell';
import { ListStore } from './list-store';
import type { RowOpenEvent } from './list-table';

/** Phones (<600px): one card per record — display name, two secondary fields, the key amount and the status badge. */
@Component({
  selector: 'ecms-mobile-cards',
  imports: [TuiIcon, TuiSkeleton, LabelPipe, ListCell, StatusBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-2); padding-block-end: var(--ecms-space-4); }
    .card {
      position: relative; display: flex; align-items: center; gap: var(--ecms-space-3); inline-size: 100%;
      padding-block: 12px; padding-inline: 16px 10px; border-radius: var(--ecms-radius-l); text-align: start;
      background: var(--ecms-surface); border: 1px solid var(--ecms-border); color: inherit; font: inherit; cursor: pointer;
      transition: background var(--ecms-dur) var(--ecms-ease), box-shadow var(--ecms-dur) var(--ecms-ease);
    }
    .card::before {
      content: ''; position: absolute; inset-block: 14px; inset-inline-start: -1px; inline-size: 3px;
      border-start-end-radius: 3px; border-end-end-radius: 3px; background: transparent; transition: background var(--ecms-dur);
    }
    .card:active, .card:focus-visible { background: var(--ecms-surface-2); outline: none; }
    .card:active::before, .card:focus-visible::before { background: var(--ecms-signal); }
    .body { flex: 1; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .name { font-weight: 600; color: var(--ecms-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .line { display: flex; gap: 6px; min-inline-size: 0; color: var(--ecms-text-2); font-size: 13px; }
    .line .k { flex: none; color: var(--ecms-text-3); }
    .line ecms-cell { flex: 1; }
    .side { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; flex: none; max-inline-size: 45%; }
    .money { font-weight: 600; color: var(--ecms-text); font-variant-numeric: tabular-nums; }
    .chev { flex: none; font-size: 20px; color: var(--ecms-text-3); transform: scaleX(var(--tui-inline, 1)); }
    .skel { display: flex; flex-direction: column; gap: 8px; padding: 14px 16px; border-radius: var(--ecms-radius-l);
      background: var(--ecms-surface); border: 1px solid var(--ecms-border); }
    .skel span { display: block; block-size: 12px; border-radius: 6px; }
  `,
  template: `
    @if (store.firstLoad()) {
      @for (i of [0, 1, 2, 3, 4]; track i) {
        <div class="skel" aria-hidden="true">
          <span [tuiSkeleton]="true" [style.inline-size.%]="55 + (i * 13) % 30">&nbsp;</span>
          <span [tuiSkeleton]="true" [style.inline-size.%]="35 + (i * 7) % 20">&nbsp;</span>
        </div>
      }
    } @else {
      @for (rec of store.records(); track rec.id; let i = $index) {
        <button type="button" class="card" [attr.data-testid]="tid.list.row(i)" (click)="open.emit({ record: rec, ids: store.pageIds(), index: i })">
          <div class="body">
            <span class="name">
              @if (recDef(); as d) { <ecms-cell [def]="d" [value]="rec[store.meta()!.rec]" /> } @else { #{{ rec.id }} }
            </span>
            @for (f of secondary(); track f.key) {
              <span class="line"><span class="k">{{ f.def.label | l }}</span><ecms-cell [def]="f.def" [value]="rec[f.key]" /></span>
            }
          </div>
          @if (status() || money()) {
            <span class="side">
              @if (money(); as m) { <ecms-cell class="money" [def]="m.def" [value]="rec[m.key]" /> }
              @if (status(); as s) { <ecms-status-badge [value]="$any(rec[s.key])" [options]="s.def.options ?? []" /> }
            </span>
          }
          <tui-icon class="chev" icon="@font.chevron_right" aria-hidden="true" />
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
  /** the key amount of the row (the last money column: «الباقي», «عليه», «المبلغ») */
  protected readonly money = computed(() => {
    const m = this.store.meta();
    const key = m ? [...this.store.columns()].reverse().find((k) => m.fields[k]?.type === 'money') : undefined;
    return m && key ? { key, def: m.fields[key]! } : null;
  });
  protected readonly secondary = computed(() => {
    const m = this.store.meta();
    if (!m) return [];
    const skip = new Set([m.rec, this.status()?.key, this.money()?.key]);
    return this.store.columns().filter((k) => !skip.has(k)).slice(0, 2).map((key) => ({ key, def: m.fields[key]! }));
  });
}
