import { ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiButton } from '@taiga-ui/core';
import { TuiStepper } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TID } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { AuthService } from '../../core/auth/auth.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EmptyState } from '../../shared/ui/empty-state';
import { ImportStore } from './import-store';
import { ImportStepDone } from './step-done';
import { ImportStepMapping } from './step-mapping';
import { ImportStepReview } from './step-review';
import { ImportStepUpload } from './step-upload';

/**
 * /m/:model/import — Excel/CSV import wizard (Taiga stepper, driven by ImportStore.step):
 *   1 رفع الملف → 2 ربط الأعمدة → 3 المراجعة (dry run) → 4 تم
 * A step is reachable once the previous one is complete; after the commit only «تم» stays open.
 */
@Component({
  selector: 'ecms-import-wizard',
  imports: [
    RouterLink, TuiButton, TuiStepper, TranslocoDirective, EmptyState,
    ImportStepUpload, ImportStepMapping, ImportStepReview, ImportStepDone, ...I18N_PIPES,
  ],
  providers: [ImportStore, provideTranslocoScope('import')],
  template: `
    <section class="wizard ecms-canvas" *transloco="let t">
      <div class="inner enter">
        <header class="head">
          <a tuiIconButton appearance="flat" size="s" class="back" iconStart="@tui.arrow-left" [routerLink]="['/m', model()]">{{ t('common.back') }}</a>
          <div class="titles">
            <h1 class="signal-title">{{ t('import.title', { model: modelLabel() }) }}</h1>
            <p class="subtitle">{{ t('import.subtitle') }}</p>
          </div>
        </header>

        @if (!store.meta()?.importable) {
          <div class="panel"><ecms-empty-state icon="ban" [title]="t('import.notImportable')" [message]="''" /></div>
        } @else if (!canImport()) {
          <div class="panel"><ecms-empty-state icon="lock" [title]="t('import.noPerm')" [message]="''" /></div>
        } @else {
          <tui-stepper class="stepper" [activeItemIndex]="store.step()" (activeItemIndexChange)="go($event)" [attr.data-testid]="TID.import.stepper">
            @for (s of steps; track s; let i = $index) {
              <button tuiStep type="button" [stepState]="i < reachable() || (i === 3 && !!store.result()) ? 'pass' : 'normal'"
                      [disabled]="!canOpen(i)">{{ t('import.steps.' + s) }}</button>
            }
          </tui-stepper>

          <div class="panel step" [attr.aria-label]="t('import.steps.' + steps[store.step()])">
            @switch (store.step()) {
              @case (0) { <ecms-import-step-upload /> }
              @case (1) { <ecms-import-step-mapping /> }
              @case (2) { <ecms-import-step-review /> }
              @case (3) { <ecms-import-step-done /> }
            }
          </div>
        }
      </div>
    </section>
  `,
  styles: `
    :host { display: block; }
    .wizard { min-block-size: 100%; padding: var(--ecms-space-5); }
    .inner { max-inline-size: 1100px; margin-inline: auto; display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .head { display: flex; align-items: flex-start; gap: var(--ecms-space-2); }
    .back { flex: none; margin-block-start: 2px; }
    .back::before { transform: scaleX(var(--tui-inline, 1)); }
    .titles { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    h1 { margin: 0; overflow-wrap: anywhere; }
    .subtitle { margin: 0; color: var(--ecms-text-2); font: var(--tui-typography-body-s); }
    .stepper { padding-block: var(--ecms-space-1); }
    /* the current step is the one red signal of the stepper */
    .stepper ::ng-deep [tuiStep]._active [tuiAvatar] { background: var(--ecms-signal); color: var(--ecms-on-signal); }
    .stepper ::ng-deep [tuiStep]:not(._active) { color: var(--ecms-text-2); }
    .stepper ::ng-deep [tuiStep]:not(._active):not(:disabled):hover { color: var(--ecms-text); }
    .stepper ::ng-deep [tuiStep]:disabled { opacity: 1; color: var(--ecms-text-3); }
    .panel {
      background: var(--ecms-surface); border-radius: var(--ecms-radius-l); box-shadow: var(--ecms-elevation-1);
      padding: var(--ecms-space-5);
    }
    @media (max-width: 599.98px) {
      .wizard { padding: var(--ecms-space-4) var(--ecms-space-3); }
      .panel { padding: var(--ecms-space-4) var(--ecms-space-3); }
      /* phones: keep the numbered circles, show only the current step's label */
      .stepper ::ng-deep [tuiStep]:not(._active) { font-size: 0; gap: 0; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportWizardPage {
  protected store = inject(ImportStore);
  private auth = inject(AuthService);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly steps = ['upload', 'mapping', 'review', 'done'] as const;

  /** route param */
  readonly model = input.required<string>();
  readonly canImport = computed(() => this.auth.can(`${this.model()}:import`));
  /** «Import students from Excel»: sentence case in English, like the other titles */
  protected readonly modelLabel = computed(() => {
    const name = this.i18n.l(this.store.meta()?.label?.many);
    return this.i18n.lang() === 'en' ? name.toLowerCase() : name;
  });
  /** highest step index the user may open (completed steps + the next one) */
  protected readonly reachable = computed(() => (this.store.result() ? 3 : this.store.validation() ? 2 : this.store.upload() ? 1 : 0));

  constructor() {
    effect(() => {
      const model = this.model();
      untracked(() => {
        if (this.store.model() !== model) {
          this.store.reset();
          this.store.model.set(model);
        }
      });
    });
  }

  protected canOpen(i: number): boolean {
    if (this.store.result()) return i === 3;
    return i <= this.reachable() && i < 3;
  }

  protected go(i: number) {
    if (this.canOpen(i)) this.store.step.set(i);
  }
}
