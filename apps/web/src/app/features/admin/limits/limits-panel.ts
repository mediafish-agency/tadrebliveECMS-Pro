import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiBadge } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { LIMIT_LABELS, LRN_TID, type LimitKey, type LimitSource, type ResolvedLimit, type TenantLimitsDto } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LabelPipe } from '../../../core/i18n/pipes';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { isMissingEndpoint } from '../admin-api';
import { PLATFORM_SCOPE } from '../platform-api';
import { PlatformAccess } from '../platform-access';
import { LimitsApi } from './limits-api';
import { LimitsDialog, type LimitsDialogData } from './limits.dialog';
import { LIMIT_GROUPS, addonSplit, formatLimit, sourceKey } from './limits.model';

/**
 * L-C1 — the center page's «الحدود» card (docs/PHASE9-LMS-PLAN.md §9.4): every limit's effective value and where it
 * comes from («حد خاص بالمركز» / «حسب الباقة» / «القيمة الافتراضية»), in two groups (the website's, «التعلّم»'s).
 * «تعديل الحدود» (subscription:override) opens LimitsDialog; reading needs tenant:read. Hidden when the endpoint is not
 * served (an older API). Phase 10: a value the center's packs raise reads «مع الحزم الإضافية» with its base and the
 * packs' part under it (ResolvedLimit `base` / `addon`, B2).
 */
@Component({
  selector: 'ecms-limits-panel',
  imports: [TranslocoPipe, LabelPipe, TuiBadge, TuiButton, TuiIcon],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!missing()) {
      <section class="card" [attr.data-testid]="TID.panel">
        <header class="section-header">
          <span class="section-icon"><tui-icon icon="@tui.gauge" /></span>
          <h2>{{ 'platform.limits.title' | transloco }}</h2>
          @if (canEdit() && limits()) {
            <div class="actions">
              <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.pencil" (click)="edit()" [attr.data-testid]="TID.edit">
                {{ 'platform.limits.edit' | transloco }}
              </button>
            </div>
          }
        </header>
        @if (limits(); as l) {
          @for (g of groups; track g.key) {
            <h3 class="group">{{ 'platform.limits.groups.' + g.key | transloco }}</h3>
            <dl class="kv">
              @for (k of g.keys; track k) {
                <dt>{{ labels[k] | l }}</dt>
                <dd class="value" [attr.data-testid]="TID.row(k)" [attr.data-source]="l.effective[k].source">
                  <span class="num">{{ format(k, l.effective[k].value) }}</span>
                  <span tuiBadge size="s" [appearance]="appearance(l.effective[k].source)">{{ sourceKey(l.effective[k].source) | transloco }}</span>
                  @if (split(l, k); as sp) {
                    <small class="split" [attr.data-testid]="TID.row(k) + '-split'">
                      {{ 'platform.limits.addonSplit' | transloco: { base: format(k, sp.base), source: (sourceKey(sp.baseSource) | transloco), packs: format(k, sp.packs) } }}
                    </small>
                  }
                </dd>
              }
            </dl>
          }
        } @else if (failed()) {
          <p class="muted">{{ 'errors.generic' | transloco }}</p>
        } @else {
          <span class="skeleton sk"></span>
        }
      </section>
    }
  `,
  styles: `
    .group { margin: var(--ecms-space-4) 0 var(--ecms-space-3); font: var(--ecms-font-subheading); &:first-of-type { margin-block-start: 0; } }
    .value { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; }
    .split { flex-basis: 100%; color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .muted { color: var(--ecms-text-2); margin: 0; }
    .sk { display: block; block-size: 120px; }
  `,
})
export class LimitsPanel {
  readonly tenantId = input.required<number>();
  readonly centerName = input('');
  protected readonly TID = LRN_TID.console.limits;
  protected readonly groups = LIMIT_GROUPS;
  protected readonly labels = LIMIT_LABELS;
  protected readonly sourceKey = sourceKey;
  private api = inject(LimitsApi);
  private access = inject(PlatformAccess);
  private dialogs = inject(EcmsDialogs);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private destroyRef = inject(DestroyRef);
  protected readonly limits = signal<TenantLimitsDto | null>(null);
  protected readonly missing = signal(false);
  protected readonly failed = signal(false);
  protected readonly canEdit = computed(() => this.access.can('subscription:override'));

  constructor() {
    effect(() => {
      const id = this.tenantId();
      untracked(() => void this.load(id));
    });
  }

  private async load(id: number): Promise<void> {
    this.failed.set(false);
    try {
      this.limits.set(await firstValueFrom(this.api.get(id)));
    } catch (e) {
      if (isMissingEndpoint(e)) this.missing.set(true);
      else this.failed.set(true);
    }
  }

  protected format(k: LimitKey, v: number): string {
    return formatLimit(k, v, this.i18n.lang());
  }

  protected appearance(s: LimitSource): string {
    return s === 'center' ? 'primary' : s === 'plan' ? 'info' : s === 'addon' ? 'positive' : 'neutral';
  }

  /** Phase 10: a value the packs raise — its base and the packs' part («5 جيجابايت حسب الباقة + 10 جيجابايت من الحزم») */
  protected split(l: TenantLimitsDto, k: LimitKey) {
    return addonSplit(l.effective[k] as ResolvedLimit);
  }

  protected async edit(): Promise<void> {
    const l = this.limits();
    if (!l) return;
    const dto = await this.dialogs.open<TenantLimitsDto | null, LimitsDialogData>(LimitsDialog, {
      label: this.i18n.t('platform.limits.edit'), size: 'm', destroyRef: this.destroyRef,
      data: { tenantId: this.tenantId(), centerName: this.centerName(), limits: l },
    });
    if (!dto) return;
    this.limits.set(dto);
    this.toast.success(this.i18n.t('platform.limits.saved'));
  }
}
