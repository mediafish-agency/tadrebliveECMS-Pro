import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatTabsModule } from '@angular/material/tabs';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, groupModel, type FormSection, type ScheduleSlot } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { FieldWidget } from '../../engine/form/field';
import { FormStore } from '../../engine/form/form-store';
import { ListView } from '../../engine/list/list-view';
import { GroupFormState } from './group-form.state';
import { ScheduleEditor, normalizeSchedule } from './schedule-editor';

const SCHEDULE = 'schedule';

/** Group form body: registry sections (schedule via ScheduleEditor) + enrolled students / upcoming sessions once saved. */
@Component({
  selector: 'ecms-group-body',
  imports: [ReactiveFormsModule, MatIconModule, MatTabsModule, TranslocoDirective, FieldWidget, ListView, ScheduleEditor, ...I18N_PIPES],
  template: `
    <ng-container *transloco="let t">
      <div class="sections">
        @for (section of sections(); track $index) {
          <fieldset class="section">
            @if (section.label) { <legend>{{ section.label | l }}</legend> }
            <div class="grid">
              @for (f of section.fields; track f) {
                @if (f === SCHEDULE) {
                  @if (scheduleCtrl(); as ctrl) { <ecms-schedule-editor class="wide" [formControl]="ctrl" [attr.data-testid]="TID.form.field(SCHEDULE)" /> }
                } @else {
                  <ecms-field [name]="f" />
                }
              }
            </div>
          </fieldset>
        }
      </div>

      @if (state.groupId()) {
        <mat-tab-group class="tabs" mat-stretch-tabs="false" animationDuration="150ms">
          <mat-tab>
            <ng-template mat-tab-label><span [attr.data-testid]="TID.form.tab('students')">{{ t('groups.tabs.students') }}</span></ng-template>
            <div class="pane">
              @for (v of [state.version()]; track v) {
                <ecms-list-view model="enrollment" [embedded]="true" [domain]="state.enrollmentDomain()"
                  [columns]="['studentId', 'state', 'startDate']" [defaults]="{ groupId: state.groupId() }" />
              }
            </div>
          </mat-tab>
          <mat-tab>
            <ng-template mat-tab-label><span [attr.data-testid]="TID.form.tab('sessions')">{{ t('groups.tabs.sessions') }}</span></ng-template>
            <div class="pane">
              @for (v of [state.version()]; track v) {
                <ecms-list-view model="session" [embedded]="true" [domain]="state.upcomingSessionsDomain()"
                  [columns]="['date', 'startTime', 'endTime', 'state', 'presentCount', 'absentCount']" />
              }
            </div>
          </mat-tab>
        </mat-tab-group>
      } @else {
        <p class="hint"><mat-icon>info</mat-icon>{{ t('groups.saveFirst') }}</p>
      }
    </ng-container>
  `,
  styles: `
    :host { display: block; }
    .sections { display: flex; flex-direction: column; gap: 12px; padding-block: 8px; }
    .section { border: 0; margin: 0; padding: 0;
      legend { padding: 0; margin-block-end: 8px; font-weight: 700; font-size: .95rem; color: var(--mat-sys-primary); } }
    .section + .section { border-block-start: 1px solid var(--mat-sys-outline-variant); padding-block-start: 12px; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 16px; }
    .wide { grid-column: 1 / -1; }
    @media (max-width: 720px) { .grid { grid-template-columns: 1fr; } }
    .tabs { margin-block-start: 16px; }
    .pane { padding-block: 12px; }
    .hint { display: flex; align-items: center; gap: 6px; color: var(--mat-sys-on-surface-variant); font-size: .85rem; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GroupBody {
  private store = inject(FormStore);
  protected state = inject(GroupFormState);
  protected readonly TID = TID;
  protected readonly SCHEDULE = SCHEDULE;

  protected readonly sections = computed<FormSection[]>(() => this.store.meta()?.form ?? groupModel.form ?? []);
  /** the FormStore's `schedule` control (created here when the generic builder does not provide one) */
  protected readonly scheduleCtrl = signal<FormControl<ScheduleSlot[] | null> | null>(null);

  constructor() {
    effect(() => {
      // re-evaluate whenever the store (re)loads: the engine may rebuild its controls
      const record = this.store.record();
      if (this.store.loading()) return;
      untracked(() => {
        const form = this.store.form;
        if (!form.contains(SCHEDULE)) form.addControl(SCHEDULE, new FormControl<ScheduleSlot[] | null>(normalizeSchedule(record?.[SCHEDULE])));
        const ctrl = form.get(SCHEDULE) as FormControl<ScheduleSlot[] | null>;
        if (this.scheduleCtrl() !== ctrl) this.scheduleCtrl.set(ctrl);
      });
    });
  }
}
