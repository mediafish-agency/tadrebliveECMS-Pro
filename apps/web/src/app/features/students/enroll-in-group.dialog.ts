import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import type { Domain, EnrollResponse, L } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '../../core/i18n/i18n.service';
import { GroupsApi, m2o, seatsInfo } from '../groups/groups-api';
import { RecordPicker, type PickedRecord } from './record-picker';

export interface EnrollInGroupData { studentId: number; studentName?: string | null }

export function openEnrollInGroup(dialog: MatDialog, data: EnrollInGroupData) {
  return dialog.open<EnrollInGroupDialog, EnrollInGroupData, boolean>(EnrollInGroupDialog, { data, width: '560px', maxWidth: '96vw' });
}

const OPEN_GROUPS: Domain = ['state', '!=', 'closed'];

/** «إضافة لمجموعة»: pick a group (shows subject · teacher · seats «18/25»), waitlist when full → POST /api/groups/:id/enroll. */
@Component({
  selector: 'ecms-enroll-in-group-dialog',
  imports: [MatButtonModule, MatCheckboxModule, MatDialogModule, MatIconModule, MatProgressBarModule, TranslocoDirective, RecordPicker, ...I18N_PIPES],
  providers: [provideTranslocoScope('students')],
  template: `
    <ng-container *transloco="let t">
      <h2 mat-dialog-title>{{ t('students.enroll.title') }}</h2>
      <mat-dialog-content class="content">
        @if (data.studentName) { <p class="muted">{{ data.studentName }}</p> }
        <ecms-record-picker model="group" [domain]="domain"
          [fields]="['name', 'code', 'subjectId', 'teacherId', 'capacity', 'enrolledCount', 'seatsLeft', 'state']"
          [label]="t('students.enroll.group')" [subtitle]="subtitle" [(value)]="group" required />

        @if (seats(); as s) {
          <p class="seats" [class.full]="s.full">
            <mat-icon>{{ s.full ? 'event_busy' : 'event_seat' }}</mat-icon>
            {{ s.full ? t('students.enroll.full', { capacity: s.capacity }) : t('students.enroll.seats', { enrolled: s.enrolled, capacity: s.capacity, free: s.free }) }}
          </p>
          @if (s.full) {
            <mat-checkbox [checked]="waitlist()" (change)="waitlist.set($event.checked)">{{ t('students.enroll.waitlist') }}</mat-checkbox>
          }
        }
        @if (errors().length) {
          <ul class="errors" role="alert">
            @for (m of errors(); track $index) { <li>{{ m | l }}</li> }
          </ul>
        }
        @if (busy()) { <mat-progress-bar mode="indeterminate" /> }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close>{{ t('common.cancel') }}</button>
        <button mat-flat-button type="button" (click)="submit()" [disabled]="!canSubmit()">
          <mat-icon>group_add</mat-icon>{{ t('students.enroll.submit') }}
        </button>
      </mat-dialog-actions>
    </ng-container>
  `,
  styles: `
    .content { display: flex; flex-direction: column; gap: 10px; padding-block-start: 8px; }
    .muted { margin: 0; color: var(--mat-sys-on-surface-variant); }
    .seats { display: flex; align-items: center; gap: 6px; margin: 0; color: #2e7d32; font-weight: 600; }
    .seats.full { color: var(--mat-sys-error); }
    .errors { margin: 0; padding: 8px 12px; padding-inline-start: 28px; border-radius: 10px; color: var(--mat-sys-error);
      background: color-mix(in srgb, var(--mat-sys-error) 10%, transparent); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EnrollInGroupDialog {
  protected data = inject<EnrollInGroupData>(MAT_DIALOG_DATA);
  private ref = inject(MatDialogRef<EnrollInGroupDialog, boolean>);
  private groups = inject(GroupsApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly domain = OPEN_GROUPS;

  readonly group = signal<PickedRecord | null>(null);
  readonly waitlist = signal(false);
  readonly busy = signal(false);
  readonly errors = signal<L[]>([]);
  readonly seats = computed(() => (this.group() ? seatsInfo(this.group()!) : null));
  readonly canSubmit = computed(() => !!this.group() && !this.busy() && (!this.seats()?.full || this.waitlist()));

  protected subtitle = (r: PickedRecord): string | null => {
    const s = seatsInfo(r);
    const parts = [m2o(r['subjectId'])?.display, m2o(r['teacherId'])?.display, `${s.enrolled}/${s.capacity}`].filter(Boolean);
    return parts.join(' · ') + (s.full ? ` · ${this.i18n.lang() === 'ar' ? 'كاملة' : 'full'}` : '');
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
        this.ref.close(true);
      },
      error: (e) => {
        this.busy.set(false);
        this.toast.error(e);
      },
    });
  }
}
