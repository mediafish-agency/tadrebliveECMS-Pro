import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TuiButton, TuiIcon, TuiTitle } from '@taiga-ui/core';
import { TuiButtonLoading, TuiProgress } from '@taiga-ui/kit';
import { TuiCardLarge, TuiHeader } from '@taiga-ui/layout';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { API, TID, type OnboardingState, type OnboardingStepKey } from '@ecms/shared';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { TourService } from '../../core/tour/tour.service';

/** Where a step's link goes, and the verbal noun on it (docs/ARABIC-STYLE.md rule 2). */
export interface OnboardingLink {
  path: string;
  query: Record<string, string> | null;
  action: string;
}

/**
 * A step's link: the screen that does it. The group / cards steps open the group the API names (the one with the most
 * members), else «مجموعة جديدة» / the students list (cards are printed from a group or from students). Pure
 * (onboarding-checklist.spec.ts).
 */
export function onboardingLink(key: OnboardingStepKey, groupId: number | null): OnboardingLink {
  switch (key) {
    case 'logo':
      return { path: '/settings/center/identity', query: null, action: 'logo' };
    case 'teacher':
      return { path: '/m/teacher/new', query: null, action: 'teacher' };
    case 'students':
      return { path: '/m/student/import', query: null, action: 'students' };
    case 'group':
      return groupId ? { path: `/m/group/${groupId}`, query: null, action: 'groupOpen' } : { path: '/m/group/new', query: null, action: 'group' };
    case 'cards':
      return groupId ? { path: '/print/cards', query: { groupId: String(groupId) }, action: 'cards' } : { path: '/m/student', query: null, action: 'cards' };
    case 'attendance':
      return { path: '/attendance', query: null, action: 'attendance' };
    case 'payment':
      return { path: '/pos', query: null, action: 'payment' };
  }
}

/**
 * «ابدأ مركزك خطوة بخطوة» (@ecms/shared onboarding.ts; the copy deck docs/design/copy/signup.md): the new center
 * owner's checklist at the top of the home page, where the signup handoff lands (docs/SAAS-DESIGN.md §5.4). Imported
 * by the home page only when the API says it is visible, so neither the initial bundle nor an established center's
 * home page carries it. Every step is detected by the API from the center's data — a step is a link to the screen that
 * does it; the first one left is the current step (red, `aria-current="step"`). «إخفاء القائمة» asks first, hides it
 * for good (POST API.onboarding.dismiss) and hands the new state back (`changed`). «أرني كيف» beside a step left starts
 * its task tour (core/tour: `task-<key>`), which opens the screen and walks the owner through the real task.
 */
@Component({
  selector: 'ecms-onboarding-checklist',
  imports: [RouterLink, TuiButton, TuiButtonLoading, TuiCardLarge, TuiHeader, TuiIcon, TuiProgress, TuiTitle, TranslocoDirective, ...I18N_PIPES],
  providers: [provideTranslocoScope('dashboard')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section tuiCardLarge class="onb" *transloco="let t" aria-labelledby="onb-title" [attr.data-testid]="TID.onboarding.card">
      <header tuiHeader class="head">
        <hgroup tuiTitle class="ttl">
          <h2 id="onb-title">{{ t('dashboard.onboarding.title') }}</h2>
          <p tuiSubtitle class="lead">{{ t('dashboard.onboarding.lead') }}</p>
        </hgroup>
        <div tuiAccessories class="count" [class.some]="doneCount() > 0" aria-hidden="true">{{ t('dashboard.onboarding.progress', { done: (doneCount() | num), total: (total() | num) }) }}</div>
      </header>

      <progress tuiProgressBar size="s" class="bar" [max]="total()" [value]="doneCount()"
                [attr.aria-label]="t('dashboard.onboarding.progressLabel')"
                [attr.aria-valuetext]="t('dashboard.onboarding.progress', { done: doneCount(), total: total() })"></progress>

      <ol class="steps stagger">
        @for (s of state().steps; track s.key; let i = $index) {
          @let link = links()[i]!;
          <li class="item" [class.done]="s.done" [class.current]="s.key === current()">
            <a class="step nudge-chevron" [routerLink]="link.path" [queryParams]="link.query" [attr.data-testid]="TID.onboarding.step(s.key)"
               [attr.aria-current]="s.key === current() ? 'step' : null">
              <span class="mark" aria-hidden="true">
                @if (s.done) { <tui-icon icon="@tui.check" /> } @else { {{ i + 1 | num }} }
              </span>
              <span class="body">
                <span class="title">{{ t('dashboard.onboarding.step.' + s.key) }}</span>
                @if (s.done) {
                  <span class="state ok"><tui-icon icon="@tui.circle-check" aria-hidden="true" />{{ t('dashboard.onboarding.done') }}</span>
                } @else {
                  <span class="state">
                    @if (s.key === current()) { <span class="sr-only">{{ t('dashboard.onboarding.next') }}: </span> }
                    {{ t('dashboard.onboarding.action.' + link.action) }}<span class="chevron" aria-hidden="true"></span>
                  </span>
                }
              </span>
            </a>
            @if (!s.done) {
              <button type="button" class="show-me" (click)="showMe(s.key)" [attr.data-testid]="TID.onboarding.showMe(s.key)"
                      [attr.aria-label]="t('dashboard.onboarding.showMeLabel', { step: t('dashboard.onboarding.step.' + s.key) })">
                <tui-icon icon="@tui.circle-play" aria-hidden="true" />{{ t('dashboard.onboarding.showMe') }}
              </button>
            }
          </li>
        }
      </ol>

      <div class="foot">
        <button tuiButton type="button" appearance="flat" size="s" iconStart="@tui.eye-off" [loading]="busy()" (click)="dismiss()"
                [attr.data-testid]="TID.onboarding.dismiss">
          {{ t('dashboard.onboarding.dismiss') }}
        </button>
      </div>
    </section>
  `,
  styles: `
    :host { display: block; }
    .onb { font: var(--ecms-font-body); background: var(--ecms-surface); display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .head { align-items: flex-start; }
    .ttl h2 { margin: 0; font: var(--ecms-font-heading); }
    .lead { margin: 2px 0 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .count {
      flex: none; padding: 2px 10px; border-radius: var(--ecms-radius-pill); background: var(--ecms-ink-soft); color: var(--ecms-text);
      font: var(--ecms-font-label); font-weight: 600; white-space: nowrap;
    }
    .count.some { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .bar { inline-size: 100%; color: var(--ecms-ok); }

    .steps {
      list-style: none; margin: 0; padding: 0; display: grid; gap: var(--ecms-space-2);
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 176px), 1fr));
    }
    .item { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    .show-me {
      align-self: flex-start; display: inline-flex; align-items: center; gap: 6px; min-block-size: 32px; padding-inline: var(--ecms-space-2);
      border: 0; border-radius: var(--ecms-radius-s); background: transparent; color: var(--ecms-link); font: var(--ecms-font-caption);
      font-weight: 600; cursor: pointer;
      tui-icon { font-size: 16px; }
    }
    .show-me:hover { background: var(--ecms-surface-2); }
    .show-me:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .step {
      flex: 1; display: flex; align-items: flex-start; gap: var(--ecms-space-3); min-inline-size: 0; min-block-size: 44px;
      padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m); color: inherit; text-decoration: none;
      box-shadow: inset 0 0 0 1px var(--ecms-border);
      transition: background-color var(--ecms-dur) var(--ecms-ease), box-shadow var(--ecms-dur) var(--ecms-ease);
    }
    .step:hover { background: var(--ecms-surface-2); }
    .step:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .current .step { box-shadow: inset 0 0 0 1px var(--ecms-border-strong), var(--ecms-elevation-1); }
    .mark {
      flex: none; display: grid; place-items: center; inline-size: 28px; block-size: 28px; border-radius: 50%;
      background: var(--ecms-surface-2); color: var(--ecms-text-2); box-shadow: inset 0 0 0 1px var(--ecms-border);
      font: var(--ecms-font-label); font-weight: 600; font-variant-numeric: tabular-nums;
      tui-icon { font-size: 16px; }
    }
    .current .mark { background: var(--ecms-signal); color: var(--ecms-on-signal); box-shadow: none; }
    .done .mark { background: var(--ecms-ok-bg); color: var(--ecms-ok); box-shadow: none; }
    .body { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; padding-block-start: 3px; }
    .title { font-weight: 600; overflow-wrap: anywhere; }
    .done .title { color: var(--ecms-text-2); font-weight: 500; }
    .state {
      display: inline-flex; align-items: center; gap: 6px; color: var(--ecms-text-2); font: var(--ecms-font-caption);
      .chevron { font-size: 9px; }
      tui-icon { font-size: 14px; }
    }
    .current .state { color: var(--ecms-link); font-weight: 600; }
    .state.ok { color: var(--ecms-ok); }

    .foot { display: flex; justify-content: flex-end; margin-block-start: calc(-1 * var(--ecms-space-1)); }
    .foot button { color: var(--ecms-text-2); }

    @media (max-width: 599.98px) {
      .head { flex-wrap: wrap; }
      .steps { gap: 0; }
      /* a list on phones: one row per step, the hairline between them */
      .step { box-shadow: none; border-radius: var(--ecms-radius-s); padding-inline: var(--ecms-space-2); }
      .item + .item .step { border-block-start: 1px solid var(--ecms-border); border-radius: 0; }
      .current .step { box-shadow: none; background: var(--ecms-surface-2); border-radius: var(--ecms-radius-s); }
      .show-me { min-block-size: 44px; margin-inline-start: calc(28px + var(--ecms-space-3)); }
      .foot { justify-content: stretch; }
      .foot button { inline-size: 100%; }
    }
  `,
})
export class OnboardingChecklist {
  protected readonly TID = TID;
  private http = inject(HttpClient);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private tours = inject(TourService);

  readonly state = input.required<OnboardingState>();
  /**
   * Called with the state after «إخفاء القائمة» (hidden). A callback input, not an output: the home page creates this
   * card with NgComponentOutlet (a lazy import), which binds inputs only.
   */
  readonly changed = input<(s: OnboardingState) => void>();

  readonly busy = signal(false);
  readonly total = computed(() => this.state().steps.length);
  readonly doneCount = computed(() => this.state().steps.filter((s) => s.done).length);
  /** the first step left: the current one */
  readonly current = computed<OnboardingStepKey | null>(() => this.state().steps.find((s) => !s.done)?.key ?? null);
  readonly links = computed(() => this.state().steps.map((s) => onboardingLink(s.key, this.state().groupId)));

  /** «أرني كيف»: the step's task tour */
  showMe(key: OnboardingStepKey): void {
    void this.tours.startTask(key, { groupId: this.state().groupId });
  }

  async dismiss(): Promise<void> {
    if (this.busy()) return;
    const ok = await this.confirm.ask({
      title: this.i18n.t('dashboard.onboarding.dismissTitle'), message: this.i18n.t('dashboard.onboarding.dismissMessage'),
      confirmText: this.i18n.t('dashboard.onboarding.dismissConfirm'), icon: 'eye-off',
    });
    if (!ok) return;
    this.busy.set(true);
    try {
      const next = await firstValueFrom(this.http.post<OnboardingState>(API.onboarding.dismiss, {}));
      this.toast.success(this.i18n.t('dashboard.onboarding.dismissed'));
      this.changed()?.(next);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
    }
  }
}
