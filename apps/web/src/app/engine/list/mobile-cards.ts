import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, type FieldDef, type GroupRow } from '@ecms/shared';
import { LabelPipe, MoneyPipe, NumPipe } from '../../core/i18n/pipes';
import { StatusBadge } from '../../shared/ui/status-badge';
import { statusField } from '../domain/model-meta';
import { DisplayFormats, type TextFormat } from '../display/display-formats';
import type { GroupedRow } from './group-tree';
import { ListCell } from './list-cell';
import { ListStore } from './list-store';
import { groupLabelOf, type RowOpenEvent } from './list-table';

/**
 * Phones (<600px): one card per record — display name, two secondary fields, the key amount and the status badge.
 * Grouped lists keep the cards: a tappable group header (label · count · sum), then the group's cards.
 */
@Component({
  selector: 'ecms-mobile-cards',
  host: { 'data-testid': 'list-cards' },
  imports: [NgTemplateOutlet, TuiButton, TuiButtonLoading, TuiIcon, TuiLoader, TuiSkeleton, TranslocoDirective, LabelPipe, MoneyPipe, NumPipe, ListCell, StatusBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-2); padding-block-end: var(--ecms-space-4); }
    .card {
      position: relative; display: flex; align-items: center; gap: var(--ecms-space-3); inline-size: 100%;
      padding-block: 12px; padding-inline: 16px 10px; border: 0; border-radius: var(--ecms-radius-l); text-align: start;
      background: var(--ecms-surface); box-shadow: var(--ecms-elevation-1); color: inherit; font: inherit; cursor: pointer;
      transition: background var(--ecms-dur) var(--ecms-ease), box-shadow var(--ecms-dur) var(--ecms-ease);
    }
    .card::before {
      content: ''; position: absolute; inset-block: 14px; inset-inline-start: 0; inline-size: 3px;
      border-start-end-radius: 3px; border-end-end-radius: 3px; background: transparent; transition: background var(--ecms-dur);
    }
    .card:active, .card:focus-visible { background: var(--ecms-surface-2); outline: none; }
    .card:active::before, .card:focus-visible::before { background: var(--ecms-signal); }
    .body { flex: 1; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .name { font-weight: 600; color: var(--ecms-text); min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .line { display: flex; gap: 6px; min-inline-size: 0; color: var(--ecms-text-2); font-size: 13px; }
    .line .k { flex: none; color: var(--ecms-text-3); }
    .line ecms-cell { flex: 1; }
    .side { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; flex: none; max-inline-size: 45%; }
    .money { font-weight: 600; color: var(--ecms-text); font-variant-numeric: tabular-nums; }
    .chev { flex: none; font-size: 18px; color: var(--ecms-text-3); transform: scaleX(var(--tui-inline, 1)); }
    .skel { display: flex; flex-direction: column; gap: 8px; padding: 14px 16px; border-radius: var(--ecms-radius-l);
      background: var(--ecms-surface); box-shadow: var(--ecms-elevation-1); }
    .skel span { display: block; block-size: 12px; border-radius: 6px; }

    /* grouped: header rows between the cards */
    .grp {
      display: flex; align-items: center; gap: var(--ecms-space-2); inline-size: 100%; min-block-size: 44px;
      padding-block: 8px; padding-inline: 12px; border: 0; border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface-2); color: var(--ecms-text); font: inherit; font-weight: 600; text-align: start; cursor: pointer;
      transition: background var(--ecms-dur) var(--ecms-ease);
    }
    .grp.nested { background: transparent; box-shadow: inset 0 0 0 1px var(--ecms-border); }
    .grp:hover, .grp:focus-visible { background: var(--ecms-surface-3); outline: none; }
    .grp:focus-visible { box-shadow: inset calc(3px * var(--tui-inline, 1)) 0 0 var(--ecms-ink); }
    .grp + .card, .card + .grp { margin-block-start: 2px; }
    .gchev { flex: none; font-size: 20px; color: var(--ecms-text-2); transform: scaleX(var(--tui-inline, 1)); transition: transform var(--ecms-dur) var(--ecms-ease); }
    .gchev.down { transform: rotate(90deg); }
    .gname { flex: 0 1 auto; }
    .count {
      flex: none; min-inline-size: 24px; padding-inline: 8px; border-radius: var(--ecms-radius-pill); background: var(--ecms-surface);
      box-shadow: inset 0 0 0 1px var(--ecms-border); color: var(--ecms-text-2); font-size: 12px; line-height: 20px; font-weight: 500;
      text-align: center; font-variant-numeric: tabular-nums;
    }
    .agg { margin-inline-start: auto; flex: none; font-variant-numeric: tabular-nums; }
    .err { flex: none; color: var(--ecms-bad); font-size: 18px; }
    .more { align-self: center; color: var(--ecms-link); }
  `,
  template: `
    <ng-container *transloco="let t">
      @if (store.firstLoad() || (store.grouped() && store.groups.loading() && !store.groups.rows().length)) {
        @for (i of [0, 1, 2, 3, 4]; track i) {
          <div class="skel" aria-hidden="true">
            <span [tuiSkeleton]="true" [style.inline-size.%]="55 + (i * 13) % 30">&nbsp;</span>
            <span [tuiSkeleton]="true" [style.inline-size.%]="35 + (i * 7) % 20">&nbsp;</span>
          </div>
        }
      } @else if (store.grouped()) {
        @for (r of store.groups.rows(); track $index) {
          @switch (r.kind) {
            @case ('group') {
              <button type="button" class="grp" [class.nested]="r.depth > 0" [attr.aria-expanded]="r.expanded"
                [style.margin-inline-start.px]="r.depth * 16" [attr.data-testid]="r.depth === 0 ? tid.list.group($index) : null"
                (click)="store.groups.toggle(r)">
                @if (r.loading) { <tui-loader size="xs" class="gchev" /> }
                @else { <tui-icon class="gchev" [class.down]="r.expanded" icon="@tui.chevron-right" aria-hidden="true" /> }
                <bdi class="gname trunc">{{ groupLabel(r.row) || t('engine.list.none') }}</bdi>
                <span class="count">{{ r.row.count | num }}</span>
                @if (money(); as m) {
                  @let s = sum(r.row, m.key);
                  @if (s !== null) { <bdi class="agg">{{ s | money }}</bdi> }
                }
                @if (r.error) { <tui-icon class="err" icon="@tui.circle-alert" role="img" [attr.aria-label]="t('engine.list.error')" /> }
              </button>
            }
            @case ('record') {
              <ng-container *ngTemplateOutlet="card; context: { $implicit: r.record, ids: r.ids, index: r.index, testid: null }" />
            }
            @case ('more') {
              <button tuiButton type="button" appearance="flat" size="s" class="more" iconStart="@tui.chevron-down" [loading]="r.loading" (click)="more(r)">
                {{ t('engine.list.loadMore', { loaded: r.loaded, total: r.total }) }}
              </button>
            }
          }
        }
      } @else {
        @for (rec of store.records(); track rec.id; let i = $index) {
          <ng-container *ngTemplateOutlet="card; context: { $implicit: rec, ids: store.pageIds(), index: i, testid: tid.list.row(i) }" />
        }
      }

      <ng-template #card let-rec let-ids="ids" let-index="index" let-testid="testid">
        <button type="button" class="card" [attr.data-testid]="testid" (click)="open.emit({ record: rec, ids: ids, index: index })">
          <div class="body">
            <span class="name">
              @if (title(); as tt) { <ecms-cell [def]="tt.def" [value]="rec[tt.key]" [fmt]="tt.fmt" [record]="rec" /> } @else { #{{ rec.id }} }
            </span>
            @for (f of secondary(); track f.key) {
              <span class="line"><span class="k">{{ f.def.label | l }}</span><ecms-cell [def]="f.def" [value]="rec[f.key]" [fmt]="f.fmt" [record]="rec" /></span>
            }
          </div>
          @if (status() || money()) {
            <span class="side">
              @if (money(); as m) { <ecms-cell class="money" [def]="m.def" [value]="rec[m.key]" /> }
              @if (status(); as s) { <ecms-status-badge [value]="$any(rec[s.key])" [options]="s.def.options ?? []" /> }
            </span>
          }
          <tui-icon class="chev" icon="@tui.chevron-right" aria-hidden="true" />
        </button>
      </ng-template>
    </ng-container>
  `,
})
export class MobileCards {
  protected readonly store = inject(ListStore);
  private readonly formats = inject(DisplayFormats);
  protected readonly tid = TID;
  readonly open = output<RowOpenEvent>();
  private readonly fmtOf = (key: string): TextFormat | null => this.formats.text(this.store.meta()?.name, key);

  /**
   * Card title: the model's display field; models without one (rec: 'id', e.g. enrollments) use their first
   * many2one column (the student on a group's enrollments) instead of «#16».
   */
  protected readonly title = computed<{ key: string; def: FieldDef; fmt: TextFormat | null } | null>(() => {
    const m = this.store.meta();
    if (!m) return null;
    if (m.fields[m.rec]) return { key: m.rec, def: m.fields[m.rec]!, fmt: this.fmtOf(m.rec) };
    const key = this.store.columns().find((k) => m.fields[k]?.type === 'many2one');
    return key ? { key, def: m.fields[key]!, fmt: this.fmtOf(key) } : null;
  });
  protected readonly status = computed(() => {
    const m = this.store.meta();
    const k = m ? statusField(m) : null;
    return m && k ? { key: k, def: m.fields[k]! } : null;
  });
  /** the key amount of the row (the last money column: «الباقي», «المستحق», «المبلغ») */
  protected readonly money = computed(() => {
    const m = this.store.meta();
    const key = m ? [...this.store.columns()].reverse().find((k) => m.fields[k]?.type === 'money') : undefined;
    return m && key ? { key, def: m.fields[key]! } : null;
  });
  protected readonly secondary = computed(() => {
    const m = this.store.meta();
    if (!m) return [];
    const skip = new Set([this.title()?.key, this.status()?.key, this.money()?.key]);
    return this.store.columns().filter((k) => !skip.has(k)).slice(0, 2).map((key) => ({ key, def: m.fields[key]!, fmt: this.fmtOf(key) }));
  });

  protected groupLabel(row: GroupRow): string {
    return groupLabelOf(row, this.store, this.formats);
  }

  protected sum(row: GroupRow, key: string): number | null {
    const v = row.sums?.[key];
    return typeof v === 'number' ? v : null;
  }

  protected more(row: Extract<GroupedRow, { kind: 'more' }>): void {
    const g = this.store.groups.findGroup(row.path);
    if (g) void this.store.groups.more(row, g.row, g.depth);
  }
}

