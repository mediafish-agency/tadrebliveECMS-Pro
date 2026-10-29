import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiDataList, TuiDropdown, TuiError, TuiInput, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiSelect, TuiSkeleton, TuiSwitch } from '@taiga-ui/kit';
import { STAFF_PAYMENT_METHODS, TID, canPostJournal, isTeacherLimited, parseMoney, userCan, type AccSettings } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { BillingApi } from '../../payments/billing-api';
import { ACC_STYLES } from '../acc-ui';
import { AccountingApi } from '../accounting-api';

/**
 * /accounting/settings «إعدادات الحسابات» (acc:journal or settings:center; never a teacher-limited user): where each payment
 * method's money goes (a treasury per method the center takes; cash taken during a shift always goes to its drawer),
 * «يشترط فتح وردية لتحصيل النقدية» (off by default), the reception's expense limit (above it a cashier's expense waits for
 * approval), the categories (accounts of the chart marked as expense / income categories: «شجرة الحسابات»), and — while
 * the center's history is not posted yet — the backfill's state.
 */
@Component({
  selector: 'ecms-acc-settings-page',
  imports: [
    FormsModule, RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiChevron, TuiDataList, TuiDropdown, TuiError, TuiInput, TuiLabel,
    TuiNotification, TuiSelect, TuiSkeleton, TuiSwitch, TuiTextfield, PageHeader, EmptyState, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('accounting')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page narrow enter" *transloco="let t" [attr.data-testid]="TID.acc.settings">
      <ecms-page-header [title]="t('accounting.settings.title')" [subtitle]="t('accounting.settings.subtitle')" />
      @if (!allowed()) {
        <div class="card" [attr.data-testid]="TID.acc.notAllowed"><ecms-empty-state icon="ban" [title]="t('accounting.common.notAllowed')" [message]="t('accounting.common.notAllowedHint')" /></div>
      } @else if (res.isLoading() && !settings()) {
        <div class="card"><span class="sk" [tuiSkeleton]="true">—</span></div>
      } @else if (res.error() && !settings()) {
        <div class="card"><div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('accounting.common.loadFailed') }}</div></div>
      } @else if (settings(); as s) {
        @if (!s.live) {
          <div tuiNotification appearance="warning" size="m" icon="@tui.hourglass" [attr.data-testid]="TID.acc.settingsBackfill">
            {{ t('accounting.settings.notLive') }}
            @if (s.backfill; as b) { <br /><small>{{ t('accounting.settings.backfill.' + b.state) }}@if (b.step) { · {{ b.step }} {{ b.done | num }}/{{ b.total | num }} }</small> }
          </div>
        }
        <form class="card" (submit)="$event.preventDefault(); save()" novalidate>
          <h2 class="card-title">{{ t('accounting.settings.methods') }}</h2>
          <p class="muted">{{ t('accounting.settings.methodsHint') }}</p>
          <div class="grid-form">
            @for (m of methods(); track m.value) {
              <tui-textfield tuiChevron [stringify]="treasuryLabel">
                <label tuiLabel>{{ m.label | l }}</label>
                <input tuiSelect [name]="'m-' + m.value" [ngModel]="map()[m.value] ?? null" (ngModelChange)="setMethod(m.value, $event)"
                       [attr.data-testid]="TID.acc.settingsMethod(m.value)" />
                <tui-data-list *tuiDropdown>
                  @for (tr of treasuries(); track tr.id) { <button tuiOption type="button" [value]="tr.id">{{ tr.name | l }}</button> }
                </tui-data-list>
              </tui-textfield>
            }
          </div>

          <h2 class="card-title">{{ t('accounting.settings.shifts') }}</h2>
          <label class="switch">
            <input tuiSwitch type="checkbox" name="requireShift" [(ngModel)]="requireShift" [attr.data-testid]="TID.acc.settingsRequireShift" />
            {{ t('accounting.settings.requireShift') }}
          </label>
          <p class="muted">{{ t('accounting.settings.requireShiftHint') }}</p>

          <h2 class="card-title">{{ t('accounting.settings.expenses') }}</h2>
          <tui-textfield class="limit">
            <label tuiLabel>{{ t('accounting.settings.expenseLimit') }}</label>
            <input tuiInput name="limit" inputmode="decimal" dir="ltr" autocomplete="off" [ngModel]="limitText()" (ngModelChange)="limitText.set($event)"
                   [attr.data-testid]="TID.acc.settingsLimit" />
          </tui-textfield>
          <p class="muted">{{ t('accounting.settings.expenseLimitHint') }}</p>
          <p class="muted">{{ t('accounting.settings.categoriesHint') }} <a routerLink="/accounting/chart">{{ t('accounting.chart.title') }}</a></p>
          @if (s.lockDate) { <p class="muted">{{ t('accounting.settings.lockDate', { date: (s.lockDate | appDate) }) }}</p> }

          <tui-error [error]="tried() && limit() === null ? t('accounting.settings.invalidLimit') : null" />
          <div class="actions">
            <button tuiButton type="submit" appearance="accent" size="m" iconStart="@tui.check" [loading]="saving()" [attr.data-testid]="TID.acc.settingsSave">
              {{ t('accounting.common.save') }}</button>
          </div>
        </form>
      }
    </section>
  `,
  styles: [ACC_STYLES, `
    .switch { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; }
    .limit { max-inline-size: 16rem; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccSettingsPage {
  private api = inject(AccountingApi);
  private billing = inject(BillingApi);
  private auth = inject(AuthService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;

  readonly allowed = computed(() => {
    const u = this.auth.user();
    return canPostJournal(u) || (!!u && !isTeacherLimited(u) && userCan(u, 'settings:center'));
  });
  protected readonly res = rxResource({ params: () => (this.allowed() ? true : undefined), stream: () => this.api.settings() });
  protected readonly optsRes = rxResource({ params: () => (this.allowed() ? { lang: this.i18n.lang() } : undefined), stream: () => this.api.options() });
  readonly settings = signal<AccSettings | null>(null);
  readonly treasuries = computed(() => (this.optsRes.hasValue() ? this.optsRes.value().treasuries : []));
  private readonly center = toSignal(this.billing.centerSettings(), { initialValue: null });
  /** the methods the center takes (staff methods), else every staff method */
  readonly methods = computed(() => {
    const on = this.center()?.paymentMethods;
    const list = on?.length ? STAFF_PAYMENT_METHODS.filter((m) => on.includes(m.value)) : STAFF_PAYMENT_METHODS;
    return list.length ? list : STAFF_PAYMENT_METHODS;
  });

  readonly map = signal<Record<string, number>>({});
  protected requireShift = false;
  readonly limitText = signal('');
  readonly limit = computed(() => {
    const v = parseMoney(this.limitText());
    return v !== null && v >= 0 ? v : null;
  });
  readonly saving = signal(false);
  readonly tried = signal(false);

  constructor() {
    effect(() => {
      if (!this.res.hasValue()) return;
      const s = this.res.value();
      this.settings.set(s);
      this.map.set({ ...s.methodAccounts });
      this.requireShift = s.requireShift;
      this.limitText.set(String(s.expenseLimit));
    });
  }

  protected readonly treasuryLabel = (id: number | null): string => {
    const tr = this.treasuries().find((x) => x.id === id);
    return tr ? this.i18n.l(tr.name) : '';
  };

  setMethod(method: string, id: number | null) {
    if (!id) return;
    this.map.update((m) => ({ ...m, [method]: id }));
  }

  async save() {
    this.tried.set(true);
    const limit = this.limit();
    if (limit === null || this.saving()) return;
    this.saving.set(true);
    try {
      const s = await firstValueFrom(this.api.saveSettings({ requireShift: this.requireShift, expenseLimit: limit, methodAccounts: this.map() }));
      this.settings.set(s);
      this.toast.success(this.i18n.t('accounting.settings.saved'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.saving.set(false);
    }
  }
}
