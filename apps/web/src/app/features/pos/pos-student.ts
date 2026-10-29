import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { STUDENT_STATUS, TID, type PosStudentCard } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';

/** «A» from «أحمد محمد» → «أم»: the avatar's initials (the reception screen and its candidates list). */
export function initials(name: string): string {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w.charAt(0)).join('');
}

/** The status chip of a student: «مستمر» / «موقوف» / … or «مؤرشف» (archived). */
export function studentStatusText(i18n: I18nService, status: string, active: boolean, archived: string): string {
  if (!active) return archived;
  const o = STUDENT_STATUS.find((x) => x.value === status);
  return o ? i18n.l(o.label) : status;
}

/**
 * The student on the reception screen (inline-start of /pos, presentational): avatar, name, code (LTR), grade, the
 * status chip, then — only when the card carries money (canSeeBalances) — what is due now, overdue, the credit and the
 * last receipt; the guardian's and the student's mobiles; the groups with their enrollment state.
 */
@Component({
  selector: 'ecms-pos-student',
  imports: [TranslocoDirective, ...I18N_PIPES],
  host: { role: 'complementary' },
  template: `
    @let c = card();
    <ng-container *transloco="let t; read: 'pos.card'">
      <div class="who">
        <span class="avatar" aria-hidden="true">{{ initials(c.student.name) }}</span>
        <div class="who-text">
          <h2 class="name" [attr.data-testid]="TID.pos.cardName"><bdi>{{ c.student.name }}</bdi></h2>
          <p class="sub">
            <bdi dir="ltr" class="code" [attr.data-testid]="TID.pos.cardCode">{{ c.student.code }}</bdi>
            @if (c.student.grade) { <span aria-hidden="true">·</span> <span>{{ c.student.grade }}</span> }
          </p>
        </div>
      </div>
      <div class="badges">
        <span class="badge" [attr.data-tone]="!c.student.active ? 'muted' : c.student.status === 'active' ? 'ok' : 'warn'"
              [attr.data-testid]="TID.pos.cardStatus">{{ status(t('archived')) }}</span>
      </div>

      @if (c.money; as money) {
        <dl class="money">
          <div class="due" [class.bad]="money.balance.dueNow > 0">
            <dt>{{ t('dueNow') }}</dt>
            <dd [attr.data-testid]="TID.pos.due">{{ money.balance.dueNow | money }}</dd>
          </div>
          @if (money.balance.overdue > 0) {
            <div><dt>{{ t('overdue') }}</dt><dd>{{ money.balance.overdue | money }}</dd></div>
          }
          <div><dt>{{ t('credit') }}</dt><dd [attr.data-testid]="TID.pos.credit">{{ money.balance.credit | money }}</dd></div>
          @if (money.lastPayment; as p) {
            <div class="last">
              <dt>{{ t('lastPayment') }}</dt>
              <dd><bdi dir="ltr">{{ p.receiptNo }}</bdi> · {{ p.amount | money }} · {{ p.paymentDate | appDate }}</dd>
            </div>
          }
        </dl>
      }

      @if (c.student.guardianPhone || c.student.phone) {
        <dl class="contact">
          @if (c.student.guardianPhone) {
            <div><dt>{{ t('guardian') }}@if (c.student.guardianName) { · <bdi>{{ c.student.guardianName }}</bdi> }</dt><dd><bdi dir="ltr">{{ c.student.guardianPhone | phone }}</bdi></dd></div>
          }
          @if (c.student.phone) {
            <div><dt>{{ t('phone') }}</dt><dd><bdi dir="ltr">{{ c.student.phone | phone }}</bdi></dd></div>
          }
        </dl>
      }

      <div class="groups">
        <h3>{{ t('groups') }}</h3>
        @for (g of c.groups; track g.id) {
          <span class="chip" [attr.data-state]="g.enrollmentState">
            <bdi class="trunc">{{ g.name }}</bdi>
            @if (g.enrollmentState === 'waitlist') { <small>{{ t('waitlist') }}</small> }
            @if (g.enrollmentState === 'suspended') { <small>{{ t('suspendedGroup') }}</small> }
          </span>
        } @empty {
          <p class="none">{{ t('noGroups') }}</p>
        }
      </div>
    </ng-container>
  `,
  styles: `
    :host {
      min-block-size: 0; overflow: auto; display: flex; flex-direction: column; gap: var(--ecms-space-4);
      padding: var(--ecms-space-5); background: var(--ecms-surface); border-radius: var(--ecms-radius-l); box-shadow: var(--ecms-elevation-1);
    }
    .who { display: flex; align-items: center; gap: var(--ecms-space-3); min-inline-size: 0; }
    .avatar {
      flex: none; display: grid; place-items: center; inline-size: 56px; block-size: 56px; border-radius: 50%;
      background: var(--ecms-ink); color: var(--ecms-on-ink); font-weight: 600; font-size: 20px;
    }
    .who-text { min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .name { margin: 0; font: var(--ecms-font-title); overflow-wrap: anywhere; }
    .sub { margin: 0; color: var(--ecms-text-2); display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px; }
    .code { font-size: 16px; font-weight: 600; color: var(--ecms-text); letter-spacing: 0.02em; font-variant-numeric: tabular-nums; }
    .badges { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .badge {
      display: inline-flex; align-items: center; min-block-size: 28px; padding-inline: 10px; border-radius: var(--ecms-radius-pill);
      font: var(--ecms-font-label); background: var(--ecms-muted-bg); color: var(--ecms-muted);
      &[data-tone='ok'] { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
      &[data-tone='warn'] { background: var(--ecms-warn-bg); color: var(--ecms-warn); }
    }
    dl { margin: 0; display: grid; gap: var(--ecms-space-2); }
    dl div { display: flex; justify-content: space-between; align-items: baseline; gap: var(--ecms-space-3); }
    dt { color: var(--ecms-text-2); }
    dd { margin: 0; font-weight: 600; text-align: end; }
    .money {
      padding: var(--ecms-space-3) var(--ecms-space-4); border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2);
      .due dd { font: var(--ecms-font-kpi); font-size: 24px; }
      .due.bad dd { color: var(--ecms-bad); }
      .last { flex-direction: column; align-items: flex-start; gap: 0; dd { text-align: start; font-weight: 500; font-size: 13px; } }
    }
    .groups {
      display: flex; flex-wrap: wrap; gap: var(--ecms-space-2);
      h3 { flex-basis: 100%; margin: 0; font: var(--ecms-font-label); color: var(--ecms-text-2); }
    }
    .chip {
      display: inline-flex; align-items: center; gap: 6px; max-inline-size: 100%; min-block-size: 32px; padding-inline: 12px;
      border-radius: var(--ecms-radius-pill); background: var(--ecms-ink-soft); font: var(--ecms-font-label);
      small { color: var(--ecms-warn); }
      &[data-state='suspended'], &[data-state='waitlist'] { background: var(--ecms-warn-bg); }
    }
    .none { margin: 0; color: var(--ecms-text-2); }
    /* a phone or a narrow tablet: a mobile number never breaks across lines, a long guardian name wraps beside it */
    @media (max-width: 860px) { :host { overflow: visible; } .contact dd { white-space: nowrap; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PosStudent {
  private readonly i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly initials = initials;
  readonly card = input.required<PosStudentCard>();

  protected status(archived: string): string {
    const s = this.card().student;
    return studentStatusText(this.i18n, s.status, s.active, archived);
  }
}
