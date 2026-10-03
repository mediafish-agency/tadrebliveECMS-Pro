import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoDirective } from '@jsverse/transloco';
import { STUDENT_STATUS } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '../../core/i18n/i18n.service';
import { FormStore } from '../../engine/form/form-store';
import { StatusBadge } from '../../shared/ui/status-badge';
import { StudentFormState } from './student-form.state';

/** Two-letter initials of an Arabic/English name («محمد أحمد» → «م أ»). */
export function initials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map((p) => p.charAt(0)).join(' ') || '؟';
}

/** Student form header: avatar initials, name, code, status badge and stat buttons (groups · attendance % · dues). */
@Component({
  selector: 'ecms-student-header',
  imports: [MatIconModule, TranslocoDirective, StatusBadge, ...I18N_PIPES],
  template: `
    <div class="header" *transloco="let t">
      <div class="identity">
        <span class="avatar" aria-hidden="true">{{ avatar() }}</span>
        <div class="names">
          <h2 class="name">{{ name() || (state.studentId() ? '' : t('students.header.newTitle')) }}</h2>
          <div class="sub">
            @if (code()) { <bdi dir="ltr" class="code num">{{ code() }}</bdi> }
            @if (status()) { <ecms-status-badge [value]="status()" [options]="statusOptions">{{ statusLabel() }}</ecms-status-badge> }
          </div>
        </div>
      </div>
      @if (state.studentId()) {
        <div class="stats">
          <button type="button" class="stat" (click)="state.tab.set('groups')">
            <mat-icon>groups</mat-icon>
            <span class="v num">{{ groupsCount() | num }}</span>
            <span class="k">{{ t('students.header.groups') }}</span>
          </button>
          <button type="button" class="stat" (click)="state.tab.set('attendance')">
            <mat-icon>fact_check</mat-icon>
            <span class="v num"><bdi>{{ state.attendanceRate() === null ? '—' : (state.attendanceRate()! | num) + '%' }}</bdi></span>
            <span class="k">{{ t('students.header.attendance') }}</span>
          </button>
          <button type="button" class="stat" [class.bad]="due() > 0" (click)="state.tab.set('billing')">
            <mat-icon>account_balance_wallet</mat-icon>
            <span class="v num">{{ due() | money }}</span>
            <span class="k">{{ due() > 0 ? t('students.header.due') : t('students.header.noDue') }}</span>
          </button>
        </div>
      }
    </div>
  `,
  styles: `
    .header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
    .identity { display: flex; align-items: center; gap: 12px; min-inline-size: 0; }
    .avatar {
      flex: none; display: grid; place-items: center; inline-size: 56px; block-size: 56px; border-radius: 50%;
      background: var(--mat-sys-primary-container); color: var(--mat-sys-on-primary-container); font-size: 1.2rem; font-weight: 700;
    }
    .names { min-inline-size: 0; }
    .name { margin: 0; font-size: 1.3rem; overflow-wrap: anywhere; }
    .sub { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; color: var(--mat-sys-on-surface-variant); }
    .stats { display: flex; flex-wrap: wrap; gap: 8px; }
    .stat {
      display: grid; grid-template-columns: auto auto; grid-template-rows: auto auto; column-gap: 8px; align-items: center;
      padding: 6px 14px; border-radius: 12px; border: 1px solid var(--mat-sys-outline-variant); background: var(--mat-sys-surface);
      color: inherit; font: inherit; cursor: pointer; text-align: start; min-block-size: 48px;
      mat-icon { grid-row: span 2; color: var(--mat-sys-primary); }
      .v { font-weight: 700; font-size: 1.05rem; line-height: 1.2; }
      .k { font-size: .75rem; color: var(--mat-sys-on-surface-variant); }
      &:hover { border-color: var(--mat-sys-primary); }
      &.bad mat-icon, &.bad .v { color: var(--mat-sys-error); }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudentHeader {
  private store = inject(FormStore);
  private i18n = inject(I18nService);
  protected state = inject(StudentFormState);
  protected readonly statusOptions = STUDENT_STATUS;

  private readonly record = computed(() => this.store.record());
  protected readonly name = computed(() => String(this.record()?.['nameAr'] ?? ''));
  protected readonly code = computed(() => String(this.record()?.['code'] ?? ''));
  protected readonly status = computed(() => (this.record()?.['status'] as string | undefined) ?? null);
  protected readonly statusLabel = computed(() => {
    const o = STUDENT_STATUS.find((s) => s.value === this.status());
    return o ? this.i18n.l(o.label) : '';
  });
  protected readonly avatar = computed(() => initials(this.name()));
  protected readonly groupsCount = computed(() => Number(this.record()?.['groupsCount'] ?? 0));
  protected readonly due = computed(() => this.state.balance()?.dueNow ?? Number(this.record()?.['balanceDue'] ?? 0));
}
