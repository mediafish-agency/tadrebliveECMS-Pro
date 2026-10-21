import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TuiButton, TuiCheckbox, TuiIcon, TuiLabel, TuiNotification } from '@taiga-ui/core';
import { TuiAvatar, TuiButtonLoading, TuiProgress } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import type { Domain, EnrollResponse, L } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs, dialogContext } from '../../core/ui/dialogs';
import { GroupsApi, m2o, seatsInfo } from '../groups/groups-api';
import { initials } from './student-header';
import { RecordPicker, type PickedRecord } from './record-picker';

export interface EnrollInGroupData { studentId: number; studentName?: string | null }

/** Opens «إضافة لمجموعة»; resolves true when the student was enrolled (or wait-listed). `label` is the translated title. */
export async function openEnrollInGroup(dialogs: EcmsDialogs, label: string, data: EnrollInGroupData): Promise<boolean> {
  return (await dialogs.open<boolean, EnrollInGroupData>(EnrollInGroupDialog, { data, label, size: 'm' })) === true;
}

const OPEN_GROUPS: Domain = ['state', '!=', 'closed'];

/** «إضافة لمجموعة»: pick a group (shows subject · teacher · seats «18/25»), waitlist when full → POST /api/groups/:id/enroll. */
@Component({
  selector: 'ecms-enroll-in-group-dialog',
  imports: [
    FormsModule, TuiAvatar, TuiButton, TuiButtonLoading, TuiCheckbox, TuiIcon, TuiLabel, TuiNotification, TuiProgress, TranslocoDirective,
    RecordPicker, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('students')],
  template: `
    <div class="content" *transloco="let t">
      @if (data.studentName) {
        <div class="who">
          <span tuiAvatar size="s" class="avatar" aria-hidden="true">{{ initial }}</span>
          <strong>{{ data.studentName }}</strong>
        </div>
      }
      <ecms-record-picker model="group" [domain]="domain"
        [fields]="['name', 'code', 'subjectId', 'teacherId', 'capacity', 'enrolledCount', 'seatsLeft', 'state']"
        [label]="t('students.enroll.group')" [subtitle]="subtitle" [(value)]="group" required />

      @if (seats(); as s) {
        <div class="seats" [class.full]="s.full">
          <div class="seats-row">
            <tui-icon [icon]="s.full ? '@tui.calendar-x' : '@tui.armchair'" aria-hidden="true" />
            <span>{{ s.full ? t('students.enroll.full', { capacity: s.capacity }) : t('students.enroll.seats', { enrolled: s.enrolled, capacity: s.capacity, free: s.free }) }}</span>
          </div>
          @if (s.capacity > 0) { <progress tuiProgressBar size="xs" [max]="s.capacity" [value]="s.enrolled" class="meter"></progress> }
        </div>
        @if (s.full) {
          <label tuiLabel class="check">
            <input tuiCheckbox type="checkbox" [ngModel]="waitlist()" (ngModelChange)="waitlist.set($event)" />
            {{ t('students.enroll.waitlist') }}
          </label>
        }
      }
      @if (errors().length) {
        <div tuiNotification appearance="negative" size="m" icon="@tui.circle-alert" role="alert">
          <ul class="errors">@for (m of errors(); track $index) { <li>{{ m | l }}</li> }</ul>
        </div>
      }

      <footer class="actions">
        <button tuiButton appearance="secondary" type="button" (click)="ctx.dismiss()" [disabled]="busy()">{{ t('common.cancel') }}</button>
        <button tuiButton appearance="accent" type="button" iconStart="@tui.user-plus" [loading]="busy()" (click)="submit()" [disabled]="!canSubmit()">
          {{ t('students.enroll.submit') }}
        </button>
      </footer>
    </div>
  `,
  styles: `
    .content { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .who { display: flex; align-items: center; gap: var(--ecms-space-2); padding: var(--ecms-space-2) var(--ecms-space-3);
      border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .avatar { background: var(--ecms-ink); color: var(--ecms-on-ink); font-weight: 600; }
    .seats { display: flex; flex-direction: column; gap: var(--ecms-space-2); padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m);
      background: var(--ecms-ok-bg); color: var(--ecms-ok); font-weight: 500; }
    .seats.full { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    .seats-row { display: flex; align-items: center; gap: var(--ecms-space-2); tui-icon { font-size: 22px; } }
    .meter { inline-size: 100%; color: currentColor; }
    .check { display: flex; align-items: center; gap: var(--ecms-space-2); }
    .errors { margin: 0; padding-inline-start: 18px; }
    .actions { display: flex; justify-content: flex-end; gap: var(--ecms-space-2); padding-block-start: var(--ecms-space-2); }
    @media (max-width: 599.98px) { .actions { flex-direction: column-reverse; button { inline-size: 100%; } } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EnrollInGroupDialog {
  protected readonly ctx = dialogContext<EnrollInGroupData, boolean>();
  protected readonly data = this.ctx.data;
  private groups = inject(GroupsApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly domain = OPEN_GROUPS;
  protected readonly initial = initials(this.data.studentName);

  readonly group = signal<PickedRecord | null>(null);
  readonly waitlist = signal(false);
  readonly busy = signal(false);
  readonly errors = signal<L[]>([]);
  readonly seats = computed(() => (this.group() ? seatsInfo(this.group()!) : null));
  readonly canSubmit = computed(() => !!this.group() && !this.busy() && (!this.seats()?.full || this.waitlist()));

  protected subtitle = (r: PickedRecord): string | null => {
    const s = seatsInfo(r);
    const parts = [m2o(r['subjectId'])?.display, m2o(r['teacherId'])?.display, `${s.enrolled}/${s.capacity}`].filter(Boolean);
    return parts.join(' · ') + (s.full ? ` · ${this.i18n.lang() === 'ar' ? 'مكتملة' : 'full'}` : '');
  };

  submit() {
    const g = this.group();
    if (!g || !this.canSubmit()) return;
    this.busy.set(true);
    this.errors.set([]);
    this.groups.enroll(g.id, { studentIds: [this.data.studentId], waitlist: this.waitlist() }).subscribe({
      next: (r: EnrollResponse) => {
        this.busy.set(false);
        if (r.errors.length) {
          this.errors.set(r.errors.map((e) => e.message));
          return;
        }
        for (const w of r.warnings) this.toast.info(this.i18n.l(w.message));
        this.toast.success(this.i18n.t(r.waitlisted.length ? 'students.enroll.waitlisted' : 'students.enroll.done'));
        this.ctx.close(true);
      },
      error: (e) => {
        this.busy.set(false);
        this.toast.error(e);
      },
    });
  }
}
