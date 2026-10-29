import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiAvatar, TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective } from '@jsverse/transloco';
import { CHAT_ROUTE, CHAT_TID, STUDENT_STATUS, TID, canReadChat, canSeeBalances, type PermUser } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { FormStore } from '../../engine/form/form-store';
import { StatusBadge } from '../../shared/ui/status-badge';
import { cardsUrl } from '../pos/cards/card-layout';
import { StudentFormState } from './student-form.state';

/** Two-letter initials of an Arabic/English name («محمد أحمد» → «م أ»). */
export function initials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map((p) => p.charAt(0)).join(' ') || '؟';
}

/**
 * The dues stat of the header: what the student owes, for users who may see balances (canSeeBalances: never a teacher-
 * limited user — the API refuses them the money fields too); null = no dues stat at all. The billing account's figure
 * first, else the record's «المستحق» (a user who reads balances but not the account).
 */
export function headerDue(user: PermUser | null | undefined, accountDue: number | null | undefined, recordDue: unknown): number | null {
  if (!canSeeBalances(user)) return null;
  return accountDue ?? Number(recordDue ?? 0);
}

/**
 * Student form header: avatar initials, name, code, status badge, «طباعة بطاقة الطالب» (student:read; a new tab),
 * «محادثة واتساب» (Phase 5: the inbox's «محادثة جديدة» for this student — only while the center's inbox is on, for
 * canReadChat users) and stat chips (groups · attendance % · dues — dues only for users who may see balances).
 */
@Component({
  selector: 'ecms-student-header',
  imports: [RouterLink, TuiAvatar, TuiButton, TuiIcon, TuiSkeleton, TranslocoDirective, StatusBadge, ...I18N_PIPES],
  template: `
    <div class="header" *transloco="let t" [attr.data-testid]="TID.student.header">
      <div class="identity">
        <span tuiAvatar size="l" class="avatar" [class.new]="!state.studentId()" aria-hidden="true">
          @if (state.studentId()) { {{ avatar() }} } @else { <tui-icon icon="@tui.user-plus" /> }
        </span>
        <div class="names">
          <h2 class="name" [tuiSkeleton]="loading()">{{ name() || (state.studentId() ? '—' : t('students.header.newTitle')) }}</h2>
          <div class="sub">
            @if (code()) { <bdi dir="ltr" class="code num">{{ code() }}</bdi> }
            @if (status()) { <ecms-status-badge [value]="status()" [options]="statusOptions" /> }
            @if (cardLink(); as href) {
              <a tuiButton appearance="flat" size="xs" iconStart="@tui.id-card" class="print-card" [href]="href" target="_blank" rel="noopener"
                 [attr.data-testid]="TID.cards.printStudent">{{ t('students.header.printCard') }}</a>
            }
            @if (chatStudent(); as sid) {
              <a tuiButton appearance="flat" size="xs" iconStart="@tui.message-circle" class="print-card" [routerLink]="CHAT_ROUTE" [queryParams]="{ student: sid }"
                 [attr.data-testid]="CHAT_TID.fromStudent">{{ t('students.header.chat') }}</a>
            }
          </div>
        </div>
      </div>
      @if (state.studentId()) {
        <div class="stats stagger">
          <button type="button" class="stat" [class.on]="state.tab() === 'groups'" (click)="state.tab.set('groups')">
            <span class="stat-icon" aria-hidden="true"><tui-icon icon="@tui.users" /></span>
            <span class="stat-body">
              <span class="v num">{{ groupsCount() | num }}</span>
              <span class="k">{{ t('students.header.groups') }}</span>
            </span>
          </button>
          <button type="button" class="stat" [class.on]="state.tab() === 'attendance'" (click)="state.tab.set('attendance')">
            <span class="stat-icon" aria-hidden="true"><tui-icon icon="@tui.clipboard-check" /></span>
            <span class="stat-body">
              <span class="v num" [tuiSkeleton]="state.attendance.isLoading()"><bdi dir="ltr">{{ state.attendanceRate() === null ? '—' : (state.attendanceRate()! | num: 2 : 'percent') }}</bdi></span>
              <span class="k">{{ t('students.header.attendance') }}</span>
            </span>
          </button>
          @let d = due();
          @if (d !== null) {
            <button type="button" class="stat" [class.signal]="d > 0" [class.on]="state.tab() === 'billing'" (click)="state.tab.set('billing')"
                    [attr.data-testid]="TID.student.due">
              <span class="stat-icon" aria-hidden="true"><tui-icon icon="@tui.wallet" /></span>
              <span class="stat-body">
                <span class="v num" [tuiSkeleton]="state.account.isLoading() && !state.account.hasValue()">{{ d | money }}</span>
                <span class="k">{{ d > 0 ? t('students.header.due') : t('students.header.noDue') }}</span>
              </span>
            </button>
          }
        </div>
      }
    </div>
  `,
  styles: `
    .header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--ecms-space-4); }
    .identity { display: flex; align-items: center; gap: var(--ecms-space-3); min-inline-size: 0; flex: 1 1 260px; }
    .avatar { flex: none; background: var(--ecms-ink); color: var(--ecms-on-ink); font-weight: 600; letter-spacing: 0.02em; }
    .avatar.new { background: var(--ecms-ink-soft); color: var(--ecms-text-2); tui-icon { font-size: 28px; } }
    .names { min-inline-size: 0; display: flex; flex-direction: column; gap: 4px; }
    .name { margin: 0; font: var(--tui-typography-heading-h5); font-weight: 600; letter-spacing: -0.01em; overflow-wrap: anywhere; }
    .sub { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); color: var(--ecms-text-2); }
    .code {
      font: var(--tui-typography-ui-s); font-weight: 500; letter-spacing: 0.04em; padding: 1px 8px; border-radius: 6px;
      background: var(--ecms-surface-2); color: var(--ecms-text-2);
    }
    .stats { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .stat {
      display: flex; align-items: center; gap: var(--ecms-space-2); min-block-size: 52px; min-inline-size: 132px;
      padding-block: 6px; padding-inline: 8px 14px; border-radius: var(--ecms-radius-m);
      border: 1px solid var(--ecms-border); background: var(--ecms-surface);
      color: inherit; font: inherit; cursor: pointer; text-align: start;
      transition: border-color var(--ecms-dur) var(--ecms-ease), box-shadow var(--ecms-dur) var(--ecms-ease);
      &:hover { border-color: var(--ecms-border-strong); box-shadow: var(--ecms-elevation-1); }
      &.on { border-color: var(--ecms-ink); }
    }
    .stat-icon {
      display: grid; place-items: center; inline-size: 36px; block-size: 36px; border-radius: var(--ecms-radius-s); flex: none;
      background: var(--ecms-ink-soft); color: var(--ecms-text-2);
      tui-icon { font-size: 20px; }
    }
    .stat-body { display: flex; flex-direction: column; min-inline-size: 0; }
    .v { font-weight: 600; font-size: 17px; line-height: 1.25; font-variant-numeric: tabular-nums; }
    .k { font: var(--tui-typography-ui-s); color: var(--ecms-text-2); white-space: nowrap; }
    /* money due: the red signal */
    .stat.signal .v { color: var(--ecms-signal); }
    .stat.signal .stat-icon { background: var(--ecms-signal-soft); color: var(--ecms-signal); }
    @media (max-width: 599.98px) {
      .stats { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); inline-size: 100%; }
      .stat { flex-direction: column; align-items: flex-start; min-inline-size: 0; padding: var(--ecms-space-2); gap: 6px; }
      .stat-icon { inline-size: 28px; block-size: 28px; tui-icon { font-size: 18px; } }
      .k { white-space: normal; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudentHeader {
  private store = inject(FormStore);
  private auth = inject(AuthService);
  private app = inject(AppContext);
  protected state = inject(StudentFormState);
  protected readonly statusOptions = STUDENT_STATUS;
  protected readonly TID = TID;
  protected readonly CHAT_TID = CHAT_TID;
  protected readonly CHAT_ROUTE = CHAT_ROUTE;

  private readonly record = computed(() => this.store.record());
  protected readonly loading = computed(() => this.store.loading() && !this.record());
  /** live form value first, so a new student's header follows what is typed */
  protected readonly name = computed(() => String(this.store.values()['nameAr'] ?? this.record()?.['nameAr'] ?? '').trim());
  protected readonly code = computed(() => String(this.record()?.['code'] ?? ''));
  protected readonly status = computed(() => (this.record()?.['status'] as string | undefined) ?? null);
  protected readonly avatar = computed(() => initials(this.name()));
  protected readonly groupsCount = computed(() => Number(this.record()?.['groupsCount'] ?? 0));
  /** null: no dues stat (the user may not see balances) */
  protected readonly due = computed(() => headerDue(this.auth.user(), this.state.balance()?.dueNow, this.record()?.['balanceDue']));
  /**
   * «محادثة واتساب» → /chat?student=<id> (the inbox opens «محادثة جديدة» for the student): only while the center's inbox
   * is on (BootResponse.whatsapp.chat — absent for a center without WhatsApp Business) and for canReadChat users (never
   * a teacher-limited one) — the inbox route's own rule (chat.routes.ts chatOpenGuard); null = no button.
   */
  protected readonly chatStudent = computed(() => {
    const id = this.state.studentId();
    return id && this.app.whatsapp()?.chat === true && canReadChat(this.auth.user()) ? id : null;
  });
  /** «طباعة بطاقة الطالب»: the cards page of this student (student:read), in a new tab */
  protected readonly cardLink = computed(() => {
    const id = this.state.studentId();
    return id && this.auth.can('student:read') ? cardsUrl({ ids: [id] }) : null;
  });
}
