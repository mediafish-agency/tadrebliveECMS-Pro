import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { TuiNotification } from '@taiga-ui/core';
import { TuiTabs } from '@taiga-ui/kit';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, groupModel, type FormSection, type ScheduleSlot } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { FieldWidget } from '../../engine/form/field';
import { FormStore } from '../../engine/form/form-store';
import { ListView } from '../../engine/list/list-view';
import { GroupExams } from '../marks/group-exams';
import { GroupFormState } from './group-form.state';
import { ScheduleEditor, normalizeSchedule } from './schedule-editor';

const SCHEDULE = 'schedule';
type GroupTab = 'students' | 'sessions' | 'exams';

/** Group form body: registry sections (schedule via ScheduleEditor) + enrolled students / upcoming sessions once saved. */
@Component({
  selector: 'ecms-group-body',
  imports: [ReactiveFormsModule, TuiNotification, TuiTabs, TranslocoDirective, FieldWidget, ListView, ScheduleEditor, GroupExams, ...I18N_PIPES],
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
        <section class="related">
          <tui-tabs class="tabs tabs-wrap" role="tablist" [activeItemIndex]="tabIndex()" (activeItemIndexChange)="tab.set(tabs()[$event] ?? 'students')">
            <button tuiTab type="button" role="tab" id="group-tab-students" [attr.aria-selected]="tab() === 'students'" aria-controls="group-tabpanel"
              iconStart="@tui.users" [attr.data-testid]="TID.form.tab('students')">{{ t('groups.tabs.students') }}</button>
            <button tuiTab type="button" role="tab" id="group-tab-sessions" [attr.aria-selected]="tab() === 'sessions'" aria-controls="group-tabpanel"
              iconStart="@tui.calendar-clock" [attr.data-testid]="TID.form.tab('sessions')">{{ t('groups.tabs.sessions') }}</button>
            @if (canExams()) {
              <button tuiTab type="button" role="tab" id="group-tab-exams" [attr.aria-selected]="tab() === 'exams'" aria-controls="group-tabpanel"
                iconStart="@tui.file-pen-line" [attr.data-testid]="TID.form.tab('exams')">{{ t('groups.tabs.exams') }}</button>
            }
          </tui-tabs>
          <div class="pane" id="group-tabpanel" role="tabpanel" [attr.aria-labelledby]="'group-tab-' + tab()">
            @if (tab() === 'students') {
              <ecms-list-view model="enrollment" [embedded]="true" [domain]="state.enrollmentDomain()" [refresh]="state.version()"
                [columns]="['studentId', 'state', 'startDate']" [defaults]="{ groupId: state.groupId() }" [createAction]="false" />
            } @else if (tab() === 'exams') {
              <!-- «الاختبارات»: the group's exams and «اختبار جديد» (features/marks) -->
              <ecms-group-exams [groupId]="state.groupId()!" [groupName]="groupName()" [closed]="groupClosed()" />
            } @else {
              <ecms-list-view model="session" [embedded]="true" [domain]="state.upcomingSessionsDomain()" [refresh]="state.version()"
                [columns]="['date', 'startTime', 'endTime', 'lessonNo', 'topic', 'state', 'presentCount', 'absentCount']" />
            }
          </div>
        </section>
      } @else {
        <div tuiNotification appearance="neutral" size="s" icon="@tui.info" class="hint">{{ t('groups.saveFirst') }}</div>
      }
    </ng-container>
  `,
  styles: `
    :host { display: block; }
    .sections { display: flex; flex-direction: column; gap: var(--ecms-space-4); padding-block: var(--ecms-space-2); }
    .section { border: 0; margin: 0; padding: 0; min-inline-size: 0;
      legend { padding: 0; margin-block-end: var(--ecms-space-3); font: var(--ecms-font-subheading); color: var(--ecms-text); } }
    .section + .section { border-block-start: 1px solid var(--ecms-border); padding-block-start: var(--ecms-space-4); }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-1) var(--ecms-space-4); }
    .wide { grid-column: 1 / -1; }
    @media (max-width: 720px) { .grid { grid-template-columns: minmax(0, 1fr); } }
    .related { margin-block-start: var(--ecms-space-5); }
    .tabs { box-shadow: inset 0 -1px 0 var(--ecms-border); }
    .pane { padding-block: var(--ecms-space-4); }
    .hint { margin-block-start: var(--ecms-space-4); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GroupBody {
  private store = inject(FormStore);
  private auth = inject(AuthService);
  protected state = inject(GroupFormState);
  protected readonly TID = TID;
  protected readonly SCHEDULE = SCHEDULE;
  /** «الاختبارات» for exam readers */
  protected readonly canExams = computed(() => this.auth.can('exam:read'));
  protected readonly tabs = computed<readonly GroupTab[]>(() => (this.canExams() ? ['students', 'sessions', 'exams'] : ['students', 'sessions']));
  protected readonly tab = signal<GroupTab>('students');
  protected readonly tabIndex = computed(() => this.tabs().indexOf(this.tab()));
  protected readonly groupName = computed(() => (this.store.record()?.['name'] as string | undefined) ?? null);
  /** a closed or archived group takes no new exam */
  protected readonly groupClosed = computed(() => this.store.record()?.['state'] === 'closed' || this.store.record()?.['active'] === false);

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
