import { ChangeDetectionStrategy, Component, DestroyRef, Injector, afterNextRender, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatStepper, MatStepperModule } from '@angular/material/stepper';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { AuthService } from '../../core/auth/auth.service';
import { EmptyState } from '../../shared/ui/empty-state';
import { ImportStore } from './import-store';
import { ImportStepDone } from './step-done';
import { ImportStepMapping } from './step-mapping';
import { ImportStepReview } from './step-review';
import { ImportStepUpload } from './step-upload';

/**
 * /m/:model/import — Excel/CSV import wizard (linear mat-stepper):
 *   1 رفع الملف → 2 ربط الأعمدة → 3 المراجعة (dry run) → 4 تم
 */
@Component({
  selector: 'ecms-import-wizard',
  imports: [
    RouterLink, MatButtonModule, MatIconModule, MatStepperModule, TranslocoDirective, EmptyState,
    ImportStepUpload, ImportStepMapping, ImportStepReview, ImportStepDone, ...I18N_PIPES,
  ],
  providers: [ImportStore, provideTranslocoScope('import')],
  template: `
    <section class="page" *transloco="let t">
      <header class="head">
        <a mat-icon-button [routerLink]="['/m', model()]" [attr.aria-label]="t('common.back')"><mat-icon class="rtl-flip">arrow_back</mat-icon></a>
        <div>
          <h1>{{ t('import.title', { model: (store.meta()?.label?.many | l) }) }}</h1>
          <p class="muted">{{ t('import.subtitle') }}</p>
        </div>
      </header>

      @if (!store.meta()?.importable) {
        <ecms-empty-state icon="block" [title]="t('import.notImportable')" [message]="''" />
      } @else if (!canImport()) {
        <ecms-empty-state icon="lock" [title]="t('import.noPerm')" [message]="''" />
      } @else {
        <mat-stepper class="stepper" [linear]="true" [orientation]="narrow() ? 'vertical' : 'horizontal'" labelPosition="bottom"
                     (selectionChange)="store.step.set($event.selectedIndex)">
          <mat-step [completed]="!!store.upload()" [editable]="!store.result()">
            <ng-template matStepLabel>{{ t('import.steps.upload') }}</ng-template>
            <ecms-import-step-upload />
          </mat-step>
          <mat-step [completed]="!!store.validation()" [editable]="!store.result()">
            <ng-template matStepLabel>{{ t('import.steps.mapping') }}</ng-template>
            <ecms-import-step-mapping />
          </mat-step>
          <mat-step [completed]="!!store.result()" [editable]="!store.result()">
            <ng-template matStepLabel>{{ t('import.steps.review') }}</ng-template>
            <ecms-import-step-review />
          </mat-step>
          <mat-step [completed]="!!store.result()">
            <ng-template matStepLabel>{{ t('import.steps.done') }}</ng-template>
            <ecms-import-step-done />
          </mat-step>
        </mat-stepper>
      }
    </section>
  `,
  styles: `
    .page { padding: 16px; max-inline-size: 1100px; margin-inline: auto; }
    .head { display: flex; align-items: flex-start; gap: 8px; margin-block-end: 8px; }
    h1 { margin: 0; font-size: 1.35rem; }
    .muted { margin: 0; color: var(--mat-sys-on-surface-variant); }
    .stepper { background: transparent; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportWizardPage {
  protected store = inject(ImportStore);
  private auth = inject(AuthService);

  /** route param */
  readonly model = input.required<string>();
  readonly canImport = computed(() => this.auth.can(`${this.model()}:import`));
  readonly narrow = signal(false);
  private readonly stepper = viewChild(MatStepper);

  constructor() {
    // Drive the (linear) stepper from the store. Applied after render so the steps' [completed] flags are already
    // updated — otherwise the linear stepper would refuse to move forward.
    const injector = inject(Injector);
    effect(() => {
      const index = this.store.step();
      const stepper = this.stepper();
      if (!stepper) return;
      afterNextRender(() => {
        if (stepper.selectedIndex !== index) stepper.selectedIndex = index;
      }, { injector });
    });

    effect(() => {
      const model = this.model();
      untracked(() => {
        if (this.store.model() !== model) {
          this.store.reset();
          this.store.model.set(model);
        }
      });
    });

    const mq = typeof matchMedia === 'function' ? matchMedia('(max-width: 720px)') : null;
    if (mq) {
      this.narrow.set(mq.matches);
      const onChange = (e: MediaQueryListEvent) => this.narrow.set(e.matches);
      mq.addEventListener('change', onChange);
      inject(DestroyRef).onDestroy(() => mq.removeEventListener('change', onChange));
    }
  }
}
