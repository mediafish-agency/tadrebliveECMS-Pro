import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiDataList, TuiDropdown, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiChip, TuiSelect, TuiSkeleton } from '@taiga-ui/kit';
import { TID, canReadAccounts, type AccReportQuery, type AgingReport } from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { AuthService } from '../../../core/auth/auth.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES, ltrNumber } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { ACC_STYLES } from '../acc-ui';
import { AccountingApi, saveBlob } from '../accounting-api';

type Kind = 'ap' | 'ar';
interface Opt { id: number; name: string }

/**
 * /accounting/aging?kind=ap|ar «أعمار الديون» (ACC-2; acc:read): what the center owes its vendors (open bills by days past
 * their due date, not due yet apart, the vendor's advances beside) and what its students owe it (due charges by days past
 * due — filtered by group, teacher or grade — the student's credit beside), each with its totals against the ledger
 * (2101; 1105 − 2103), «تصدير Excel» and «طباعة». Today's open items, aged as of today.
 */
@Component({
  selector: 'ecms-acc-aging-page',
  imports: [
    FormsModule, RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiChevron, TuiChip, TuiDataList, TuiDropdown, TuiLabel, TuiNotification, TuiSelect,
    TuiSkeleton, TuiTextfield, PageHeader, EmptyState, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('accounting')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.acc.aging">
      <ecms-page-header [title]="t('accounting.aging.title')" [subtitle]="t('accounting.aging.subtitle')">
        @if (canRead() && report()) {
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.file-spreadsheet" class="no-print" [loading]="exporting()" (click)="exportXlsx()"
                  [attr.data-testid]="TID.acc.agingExport">{{ t('accounting.common.export') }}</button>
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.printer" class="no-print" (click)="print()" [attr.data-testid]="TID.acc.agingPrint">
            {{ t('accounting.common.print') }}</button>
        }
      </ecms-page-header>

      @if (!canRead()) {
        <div class="card" [attr.data-testid]="TID.acc.notAllowed"><ecms-empty-state icon="ban" [title]="t('accounting.common.notAllowed')" [message]="t('accounting.common.notAllowedHint')" /></div>
      } @else {
        <div class="tabs no-print" role="tablist" [attr.aria-label]="t('accounting.aging.title')">
          @for (k of kinds; track k) {
            <button tuiChip type="button" size="s" role="tab" class="tab" [attr.aria-selected]="k === kind()" [appearance]="k === kind() ? 'primary' : 'neutral'"
                    (click)="pick(k)" [attr.data-testid]="TID.acc.agingTab(k)">{{ t('accounting.aging.kind.' + k) }}</button>
          }
        </div>
        @if (kind() === 'ar') {
          <form class="filters card no-print" (submit)="$event.preventDefault()">
            <tui-textfield tuiChevron [stringify]="label(groups())">
              <label tuiLabel>{{ t('accounting.aging.group') }}</label>
              <input tuiSelect name="group" [ngModel]="groupId()" (ngModelChange)="groupId.set($event)" [attr.data-testid]="TID.acc.agingGroup" />
              <tui-data-list *tuiDropdown>
                <button tuiOption type="button" [value]="0">{{ t('accounting.aging.all') }}</button>
                @for (g of groups(); track g.id) { <button tuiOption type="button" [value]="g.id">{{ g.name }}</button> }
              </tui-data-list>
            </tui-textfield>
            <tui-textfield tuiChevron [stringify]="label(teachers())">
              <label tuiLabel>{{ t('accounting.aging.teacher') }}</label>
              <input tuiSelect name="teacher" [ngModel]="teacherId()" (ngModelChange)="teacherId.set($event)" [attr.data-testid]="TID.acc.agingTeacher" />
              <tui-data-list *tuiDropdown>
                <button tuiOption type="button" [value]="0">{{ t('accounting.aging.all') }}</button>
                @for (x of teachers(); track x.id) { <button tuiOption type="button" [value]="x.id">{{ x.name }}</button> }
              </tui-data-list>
            </tui-textfield>
            <tui-textfield tuiChevron [stringify]="label(grades())">
              <label tuiLabel>{{ t('accounting.aging.grade') }}</label>
              <input tuiSelect name="grade" [ngModel]="gradeId()" (ngModelChange)="gradeId.set($event)" [attr.data-testid]="TID.acc.agingGrade" />
              <tui-data-list *tuiDropdown>
                <button tuiOption type="button" [value]="0">{{ t('accounting.aging.all') }}</button>
                @for (x of grades(); track x.id) { <button tuiOption type="button" [value]="x.id">{{ x.name }}</button> }
              </tui-data-list>
            </tui-textfield>
          </form>
        }
        <div class="card report">
          <h2 class="print-only print-title">{{ t('accounting.aging.kind.' + kind()) }} — {{ report()?.asOf ?? '' }}</h2>
          @if (res.isLoading() && !report()) {
            <span class="sk" [tuiSkeleton]="true">—</span>
          } @else if (res.error() && !report()) {
            <div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('accounting.common.loadFailed') }}</div>
          } @else if (report(); as r) {
            @if (r.ledger !== null) {
              <p class="state" [class.ok]="r.ledger === r.totals.net" [class.bad]="r.ledger !== r.totals.net" [attr.data-testid]="TID.acc.agingLedger">
                {{ r.ledger === r.totals.net ? t('accounting.aging.matches') : t('accounting.aging.differs', { ledger: (r.ledger | money) }) }}</p>
            }
            @if (!r.rows.length) { <p class="muted">{{ t('accounting.aging.empty.' + r.kind) }}</p> } @else {
              <div class="table-wrap">
                <table class="rep">
                  <thead><tr>
                    <th>{{ r.kind === 'ar' ? t('accounting.aging.student') : t('accounting.vendors.vendor') }}</th>
                    @for (b of r.buckets; track b) { <th class="n" [class.hide-s]="b !== 'd90' && b !== 'd0_30'">{{ t('accounting.aging.bucket.' + b) }}</th> }
                    <th class="n">{{ t('accounting.common.total') }}</th>
                    <th class="n hide-s">{{ r.kind === 'ar' ? t('accounting.aging.credit') : t('accounting.vendors.advance') }}</th>
                    <th class="n">{{ t('accounting.aging.net') }}</th>
                  </tr></thead>
                  <tbody>
                    @for (x of r.rows; track x.id; let i = $index) {
                      <tr [attr.data-testid]="TID.acc.agingRow(i)">
                        <td>@if (r.kind === 'ar') { <a [routerLink]="['/m/student', x.id]"><bdi>{{ x.name }}</bdi></a> @if (x.code) { <br /><small><bdi dir="ltr" class="num">{{ x.code }}</bdi></small> } }
                          @else { <a [routerLink]="['/accounting/vendors', x.id]"><bdi>{{ x.name }}</bdi></a> }</td>
                        @for (b of r.buckets; track b) { <td class="n" [class.hide-s]="b !== 'd90' && b !== 'd0_30'" [class.bad]="b === 'd90' && x.buckets[b] > 0">{{ z(x.buckets[b]) }}</td> }
                        <td class="n">{{ x.total | money }}</td>
                        <td class="n hide-s">{{ z(x.credit) }}</td>
                        <td class="n" [class.neg]="x.net < 0">{{ x.net | money }}</td>
                      </tr>
                    }
                  </tbody>
                  <tfoot><tr [attr.data-testid]="TID.acc.agingTotal">
                    <th>{{ t('accounting.common.total') }}</th>
                    @for (b of r.buckets; track b) { <th class="n" [class.hide-s]="b !== 'd90' && b !== 'd0_30'">{{ r.totals.buckets[b] | money }}</th> }
                    <th class="n">{{ r.totals.total | money }}</th><th class="n hide-s">{{ r.totals.credit | money }}</th><th class="n">{{ r.totals.net | money }}</th>
                  </tr></tfoot>
                </table>
              </div>
              @if (r.truncated) { <p class="muted">{{ t('accounting.reports.truncated') }}</p> }
              <p class="muted small">{{ t('accounting.aging.hint.' + r.kind) }}</p>
            }
          }
        </div>
      }
    </section>
  `,
  styles: [ACC_STYLES, `
    .tabs { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .tab { cursor: pointer; }
    .filters { flex-direction: row; flex-wrap: wrap; align-items: flex-end; gap: var(--ecms-space-3); }
    .filters tui-textfield { inline-size: 14rem; }
    .state { margin: 0; font-weight: 700; }
    .small { font-size: 12.5px; }
    .print-title { margin: 0; font: var(--ecms-font-heading); }
    @media (max-width: 599.98px) { .hide-s { display: none; } .filters tui-textfield { inline-size: 100%; } }
    @media print { .report { border: none; padding: 0; } .rep { font-size: 11px; } .hide-s { display: table-cell; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgingPage {
  private api = inject(AccountingApi);
  private models = inject(ModelApi);
  private auth = inject(AuthService);
  private router = inject(Router);
  private toast = inject(Toast);
  protected i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly kinds: readonly Kind[] = ['ap', 'ar'];

  readonly kindParam = input<string | undefined>(undefined, { alias: 'kind' });
  readonly kind = computed<Kind>(() => (this.kindParam() === 'ar' ? 'ar' : 'ap'));
  readonly canRead = computed(() => canReadAccounts(this.auth.user()));
  readonly groupId = signal(0);
  readonly teacherId = signal(0);
  readonly gradeId = signal(0);

  private readonly query = computed<AccReportQuery>(() => (this.kind() === 'ar'
    ? { ...(this.groupId() ? { groupId: this.groupId() } : {}), ...(this.teacherId() ? { teacherId: this.teacherId() } : {}), ...(this.gradeId() ? { gradeId: this.gradeId() } : {}) }
    : {}));
  protected readonly res = rxResource({
    params: () => (this.canRead() ? { kind: this.kind(), q: this.query(), lang: this.i18n.lang() } : undefined),
    stream: ({ params }) => this.api.report<AgingReport>(params.kind === 'ar' ? 'ar-aging' : 'ap-aging', params.q),
  });
  readonly report = computed(() => (this.res.hasValue() ? this.res.value() : null));

  private options(model: string, field: string) {
    return rxResource({
      params: () => (this.canRead() && this.kind() === 'ar' ? { lang: this.i18n.lang() } : undefined),
      stream: () => this.models.search<Record<string, unknown>>(model, { fields: [field], order: `${field} asc`, limit: 200 })
        .pipe(map((r) => r.records.map((x) => ({ id: x['id'] as number, name: String(x[field] ?? '') })))),
    });
  }
  private readonly groupsRes = this.options('group', 'name');
  private readonly teachersRes = this.options('teacher', 'nameAr');
  private readonly gradesRes = this.options('grade', 'nameAr');
  readonly groups = computed<Opt[]>(() => (this.groupsRes.hasValue() ? this.groupsRes.value() : []));
  readonly teachers = computed<Opt[]>(() => (this.teachersRes.hasValue() ? this.teachersRes.value() : []));
  readonly grades = computed<Opt[]>(() => (this.gradesRes.hasValue() ? this.gradesRes.value() : []));
  protected readonly label = (list: Opt[]) => (id: number): string => (id ? list.find((x) => x.id === id)?.name ?? '' : this.i18n.t('accounting.aging.all'));

  /** an empty cell instead of 0.00 */
  protected z(v: number): string {
    if (!v) return '';
    const s = new Intl.NumberFormat(this.i18n.locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
    return this.i18n.lang() === 'ar' ? ltrNumber(s) : s;
  }

  pick(k: Kind) {
    void this.router.navigate([], { queryParams: { kind: k }, replaceUrl: true });
  }

  readonly exporting = signal(false);
  async exportXlsx() {
    if (this.exporting()) return;
    this.exporting.set(true);
    try {
      saveBlob(await firstValueFrom(this.api.exportReport(this.kind() === 'ar' ? 'ar-aging' : 'ap-aging', this.query())));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.exporting.set(false);
    }
  }

  print() {
    window.print();
  }
}
