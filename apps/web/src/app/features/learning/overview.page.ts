import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiProgress } from '@taiga-ui/kit';
import { LRN_TID, type LrnSettingsDto, type LrnUsageDto, type LrnUsageMeter } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LearningApi } from './learning-api';
import { learningAccess } from './learning-access';
import { LEARNING_SCOPE } from './learning.scope';
import { LRN_FORM_STYLES } from './ui/lrn-styles';
import { LrnStorageUpsell } from './lrn-storage-upsell';

/** Bytes as «1.2 جيجابايت» / «1.2 GB». */
export function bytesText(n: number, lang: 'ar' | 'en'): string {
  const units = lang === 'ar' ? ['بايت', 'كيلوبايت', 'ميجابايت', 'جيجابايت', 'تيرابايت'] : ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${i ? v.toFixed(v < 10 ? 1 : 0) : v} ${units[i]}`;
}

/**
 * OWNER: L-W2. /learning «التعلّم» overview (docs/PHASE9-LMS-PLAN.md §9.1): storage used against its limit with the
 * limit's source («حسب الباقة» / «حد خاص بالمركز» / «الحد الافتراضي»), what learners see now (the switch, the portal),
 * and the next steps (a course, the bank, the settings). Video, processing and protection alerts come with P2.
 * Phase 10 (W1): the source «حسب الباقة + مساحة إضافية» (packs) and the upsell under the meter (lrn-storage-upsell.ts).
 */
@Component({
  selector: 'ecms-learning-overview-page',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiIcon, TuiLoader, TuiProgress, LrnStorageUpsell],
  providers: [LEARNING_SCOPE],
  styles: [LRN_FORM_STYLES, `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .meters { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: var(--ecms-space-4); }
    .meter { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .meter h2 { margin: 0; font: var(--ecms-font-heading); }
    .meter .nums { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .meter .src { font: var(--ecms-font-caption); color: var(--ecms-text-3); }
    .state { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--ecms-space-3); }
    .state > div { flex: 1 1 220px; min-inline-size: 0; }
    .state.on { color: var(--ecms-ok); }
    .state p { margin: 0; color: var(--ecms-text); }
    .state .go { margin-inline-start: auto; flex: none; }
    .links { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
  `],
  template: `
    <div [attr.data-testid]="TID.overview" class="stack">
      @if (!usage()) {
        <tui-loader size="l" [attr.aria-label]="'common.loading' | transloco" />
      } @else {
        @if (settings(); as s) {
          <section class="card state" [class.on]="s.enabled" [attr.data-testid]="TID.overviewState">
            <tui-icon [icon]="s.enabled ? '@tui.circle-check' : '@tui.circle-pause'" />
            <div>
              <p><strong>{{ (s.enabled ? 'learning.overview.on' : 'learning.overview.off') | transloco }}</strong></p>
              <p class="hint">{{ (s.enabled ? 'learning.overview.onHint' : 'learning.overview.offHint') | transloco }}</p>
            </div>
            @if (access().manage) {
              <a tuiButton size="s" appearance="secondary" class="go" routerLink="/learning/settings">{{ 'learning.nav.settings' | transloco }}</a>
            }
          </section>
        }
        <div class="meters">
          <section class="card meter" [attr.data-testid]="TID.overviewStorage">
            <h2>{{ 'learning.overview.storage' | transloco }}</h2>
            <progress tuiProgressBar size="m" [max]="usage()!.storage.limit" [value]="usage()!.storage.used + (usage()!.storage.reserved ?? 0)"
                      [attr.aria-label]="'learning.overview.storage' | transloco"></progress>
            <span class="nums">{{ meterText(usage()!.storage) }}</span>
            <span class="src">{{ 'learning.overview.source.' + usage()!.storage.source | transloco }}</span>
            <!-- Phase 10 (W1): the plan's and the packs' parts, the warning from 90 %, «زيادة المساحة» -->
            <ecms-lrn-storage-upsell [meter]="usage()!.storage" />
          </section>
        </div>
        @if (access().teach) {
          <section class="card stack" [attr.data-testid]="TID.overviewNext">
            <h2 class="lrn-title">{{ 'learning.overview.next' | transloco }}</h2>
            <div class="links">
              <a tuiButton size="m" appearance="accent" iconStart="@tui.book-open" routerLink="/learning/courses">{{ 'learning.nav.courses' | transloco }}</a>
              <a tuiButton size="m" appearance="secondary" iconStart="@tui.library" routerLink="/learning/bank">{{ 'learning.nav.bank' | transloco }}</a>
              <a tuiButton size="m" appearance="secondary" iconStart="@tui.list-checks" routerLink="/learning/quizzes">{{ 'learning.nav.quizzes' | transloco }}</a>
              <a tuiButton size="m" appearance="secondary" iconStart="@tui.folder-open" routerLink="/learning/media">{{ 'learning.nav.media' | transloco }}</a>
            </div>
          </section>
        }
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningOverviewPage {
  protected readonly TID = LRN_TID;
  private readonly i18n = inject(I18nService);
  private readonly api = inject(LearningApi);
  private readonly auth = inject(AuthService);
  protected readonly access = computed(() => learningAccess(this.auth.user()));
  protected readonly usage = signal<LrnUsageDto | null>(null);
  protected readonly settings = signal<LrnSettingsDto | null>(null);

  constructor() {
    this.api.usage().then((u) => this.usage.set(u), () => this.usage.set({
      storage: { used: 0, limit: 0, source: 'default' }, bandwidth: { used: 0, limit: 0, source: 'default' }, transcodeMinutes: { used: 0, limit: 0, source: 'default' }, queue: { items: 0, etaSec: null },
    }));
    this.api.settings().then((s) => this.settings.set(s), () => undefined);
  }

  protected meterText(m: LrnUsageMeter): string {
    const lang = this.i18n.lang();
    return this.i18n.t('learning.overview.used', { used: bytesText(m.used + (m.reserved ?? 0), lang), limit: bytesText(m.limit, lang) });
  }
}
