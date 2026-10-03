import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, groupModel } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '../../core/i18n/i18n.service';
import { FormStore } from '../../engine/form/form-store';
import { StatusBadge } from '../../shared/ui/status-badge';
import { openEnrollStudents } from './enroll-students.dialog';
import { GroupFormState } from './group-form.state';
import { GroupsApi, m2o, seatsInfo } from './groups-api';

const STATE_OPTIONS = groupModel.fields['state']?.options ?? [];

/** Group header: name, code, state, seats «18/25» and the actions «تسجيل طلاب» / «توليد الحصص». */
@Component({
  selector: 'ecms-group-header',
  imports: [MatButtonModule, MatIconModule, TranslocoDirective, StatusBadge, ...I18N_PIPES],
  template: `
    <div class="header" *transloco="let t">
      <div class="identity">
        <span class="swatch" [style.background]="color()" aria-hidden="true"><mat-icon>groups</mat-icon></span>
        <div>
          <h2 class="name">{{ name() || (state.groupId() ? '' : t('groups.header.newTitle')) }}</h2>
          <div class="sub">
            @if (code()) { <bdi dir="ltr" class="num">{{ code() }}</bdi> }
            @if (stateValue()) { <ecms-status-badge [value]="stateValue()" [options]="stateOptions">{{ stateLabel() }}</ecms-status-badge> }
            @if (seats(); as s) {
              <span class="seats" [class.full]="s.full"><mat-icon>event_seat</mat-icon><bdi class="num">{{ s.enrolled }}/{{ s.capacity }}</bdi></span>
            }
          </div>
        </div>
      </div>
      @if (state.groupId()) {
        <div class="actions">
          <button mat-flat-button type="button" (click)="enroll()" [disabled]="!canEnroll()" [attr.data-testid]="TID.group.enroll">
            <mat-icon>group_add</mat-icon>{{ t('groups.header.enroll') }}
          </button>
          <button mat-stroked-button type="button" (click)="generate()" [disabled]="generating()" [attr.data-testid]="TID.group.generateSessions">
            <mat-icon>{{ generating() ? 'hourglass_top' : 'event_repeat' }}</mat-icon>{{ t('groups.header.generate') }}
          </button>
        </div>
      }
    </div>
  `,
  styles: `
    .header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
    .identity { display: flex; align-items: center; gap: 12px; min-inline-size: 0; }
    .swatch { flex: none; display: grid; place-items: center; inline-size: 52px; block-size: 52px; border-radius: 14px;
      background: var(--mat-sys-primary-container); color: var(--mat-sys-on-primary-container); }
    .name { margin: 0; font-size: 1.3rem; overflow-wrap: anywhere; }
    .sub { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; color: var(--mat-sys-on-surface-variant); }
    .seats { display: inline-flex; align-items: center; gap: 4px; font-weight: 600; color: #2e7d32;
      mat-icon { font-size: 18px; inline-size: 18px; block-size: 18px; } }
    .seats.full { color: var(--mat-sys-error); }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GroupHeader {
  private store = inject(FormStore);
  private dialog = inject(MatDialog);
  private groups = inject(GroupsApi);
  private toast = inject(Toast);
  private auth = inject(AuthService);
  private i18n = inject(I18nService);
  protected state = inject(GroupFormState);
  protected readonly TID = TID;
  protected readonly stateOptions = STATE_OPTIONS;
  readonly generating = signal(false);

  private readonly record = computed(() => this.store.record());
  protected readonly name = computed(() => String(this.record()?.['name'] ?? ''));
  protected readonly code = computed(() => String(this.record()?.['code'] ?? ''));
  protected readonly color = computed(() => (this.record()?.['color'] as string | undefined) || null);
  protected readonly stateValue = computed(() => (this.record()?.['state'] as string | undefined) ?? null);
  protected readonly stateLabel = computed(() => {
    const o = STATE_OPTIONS.find((s) => s.value === this.stateValue());
    return o ? this.i18n.l(o.label) : '';
  });
  protected readonly seats = computed(() => (this.record() ? seatsInfo(this.record()!) : null));
  protected readonly canEnroll = computed(() => this.auth.can('enrollment:create'));

  enroll() {
    const id = this.state.groupId();
    if (!id) return;
    openEnrollStudents(this.dialog, {
      groupId: id,
      groupName: this.name() || null,
      defaultPlan: m2o(this.record()?.['defaultPlanId']),
      seatsLeft: this.seats()?.free ?? null,
    })
      .afterClosed()
      .subscribe((changed) => {
        if (!changed) return;
        this.state.refresh();
        void this.store.reload();
      });
  }

  generate() {
    const id = this.state.groupId();
    if (!id || this.generating()) return;
    this.generating.set(true);
    this.groups.generateSessions(id).subscribe({
      next: (r) => {
        this.generating.set(false);
        this.toast.success(r.created === null ? this.i18n.t('groups.sessions.generated') : this.i18n.t('groups.sessions.generatedN', { n: r.created }));
        this.state.refresh();
      },
      error: (e) => {
        this.generating.set(false);
        this.toast.error(e);
      },
    });
  }
}
