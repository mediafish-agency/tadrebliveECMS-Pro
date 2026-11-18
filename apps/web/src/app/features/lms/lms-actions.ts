import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  TID, type ApiError, type LmsBulkRetryRequest, type LmsBulkRetryResult, type LmsStudentLms, type LmsSubscriptionRow,
} from '@ecms/shared';
import { ModelApi } from '../../core/api/model-api.service';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { openHoldDialog } from './hold.dialog';
import { LmsApi } from './lms-api';
import { LmsStatusService } from './lms-status.service';
import { inUseStudentIds } from './lms-summary';

const codeOf = (e: unknown): string | undefined => (e as { error?: ApiError })?.error?.code;
const detailsOf = (e: unknown): Record<string, unknown> | undefined => (e as { error?: ApiError })?.error?.details;

/**
 * Staff actions on «اشتراكات المنصة» rows, shared by the student tab and the row form (texts from the `lms` i18n scope,
 * which the calling component provides):
 * - «إعادة المحاولة»: a row in doubt for too long (`retryNeedsConfirm`, or a 409 lms_confirm_in_doubt) asks first,
 *   because the retry uses a new idempotency key and may create a second subscription;
 * - «تخطي»: asks, then the row is excluded (`disabled`, reason skipped);
 * - «إعادة المحاولة للمتعثرة»: every row that needs attention in the current scope;
 * - «إيقاف مؤقت»: a dialog says what it does and takes an optional reason, then the row's course is held for the
 *   student (every month of that course follows, so the caller reloads the student's rows);
 * - «استئناف»: asks, then the hold is lifted;
 * - «رقم حساب المنصة»: a number another student already holds (409 lms_account_in_use) names them and asks before
 *   saving it anyway (`force`).
 * Each resolves to the server's answer, or null when cancelled or refused (a toast says why).
 */
@Injectable({ providedIn: 'root' })
export class LmsRowActions {
  private api = inject(LmsApi);
  private status = inject(LmsStatusService);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private models = inject(ModelApi);
  private dialogs = inject(EcmsDialogs);

  /**
   * PUT API.lms.studentAccount (null clears). When the number is already another student's, the confirm dialog names
   * them and «استخدامه رغم ذلك» sends it again with `force`. Resolves to the student's LMS data, or null.
   */
  async setAccount(studentId: number, accountNumber: string | null): Promise<LmsStudentLms | null> {
    try {
      return this.accountSaved(await firstValueFrom(this.api.setAccount(studentId, { accountNumber })), accountNumber);
    } catch (e) {
      if (codeOf(e) !== 'lms_account_in_use' || !accountNumber) {
        this.toast.error(e);
        return null;
      }
      const names = await this.studentNames(inUseStudentIds(detailsOf(e)));
      const ok = await this.confirm.ask({
        title: this.i18n.t('lms.account.inUseTitle'),
        message: [this.i18n.t('lms.account.inUseMessage', { account: `\u2066${accountNumber}\u2069` }), ...names.map((n) => `• ${n}`), this.i18n.t('lms.account.inUseHint')]
          .join('\n'),
        confirmText: this.i18n.t('lms.account.useAnyway'),
        icon: 'users',
      });
      if (!ok) return null;
      try {
        return this.accountSaved(await firstValueFrom(this.api.setAccount(studentId, { accountNumber, force: true })), accountNumber);
      } catch (e2) {
        this.toast.error(e2);
        return null;
      }
    }
  }

  private accountSaved(r: LmsStudentLms, accountNumber: string | null): LmsStudentLms {
    this.toast.success(this.i18n.t(accountNumber ? 'lms.student.accountSaved' : 'lms.student.accountCleared'));
    void this.status.reload();
    return r;
  }

  /** «الاسم (الكود)» of the students holding a number (the engine's student list), «طالب رقم n» when unreadable. */
  private async studentNames(ids: number[]): Promise<string[]> {
    if (!ids.length) return [];
    try {
      const r = await firstValueFrom(this.models.search('student', { domain: ['id', 'in', ids], fields: ['nameAr', 'code'], limit: 10 }));
      // names and codes as bidi isolates: an Arabic name and a Latin code keep their own order in either language
      const byId = new Map(r.records.map((s) => [s.id as number, `\u2068${String(s['nameAr'] ?? '')}\u2069${s['code'] ? ` (\u2066${String(s['code'])}\u2069)` : ''}`]));
      return ids.slice(0, 10).map((id) => byId.get(id) ?? this.i18n.t('lms.account.studentNo', { id }));
    } catch {
      return ids.slice(0, 10).map((id) => this.i18n.t('lms.account.studentNo', { id }));
    }
  }

  async retry(row: Pick<LmsSubscriptionRow, 'id'> & Partial<Pick<LmsSubscriptionRow, 'retryNeedsConfirm'>>): Promise<LmsSubscriptionRow | null> {
    let confirmInDoubt = false;
    if (row.retryNeedsConfirm) {
      if (!(await this.askInDoubt())) return null;
      confirmInDoubt = true;
    }
    try {
      return this.done(await firstValueFrom(this.api.retry(row.id, confirmInDoubt ? { confirmInDoubt } : {})), 'lms.actions.retried');
    } catch (e) {
      if (codeOf(e) === 'lms_confirm_in_doubt' && !confirmInDoubt && (await this.askInDoubt())) {
        try {
          return this.done(await firstValueFrom(this.api.retry(row.id, { confirmInDoubt: true })), 'lms.actions.retried');
        } catch (e2) {
          this.toast.error(e2);
          return null;
        }
      }
      if (codeOf(e) !== 'lms_confirm_in_doubt') this.toast.error(e);
      return null;
    }
  }

  async skip(row: Pick<LmsSubscriptionRow, 'id'>, what?: string): Promise<LmsSubscriptionRow | null> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('lms.actions.skipTitle'),
      message: [what, this.i18n.t('lms.actions.skipMessage')].filter(Boolean).join('\n'),
      confirmText: this.i18n.t('lms.actions.skip'),
      icon: 'skip-forward',
    });
    if (!ok) return null;
    try {
      return this.done(await firstValueFrom(this.api.skip(row.id)), 'lms.actions.skipped');
    } catch (e) {
      this.toast.error(e);
      return null;
    }
  }

  /** «إيقاف مؤقت» (HoldDialog: the reason, the request and its refusals); `what` = «الشهر · الدورة». */
  async hold(row: Pick<LmsSubscriptionRow, 'id'>, what?: string): Promise<LmsSubscriptionRow | null> {
    const held = await openHoldDialog(this.dialogs, { rowId: row.id, what: what || null });
    return held ? this.done(held, 'lms.actions.held') : null;
  }

  /** «استئناف»: asks, then POST API.lms.subscriptionRelease. */
  async release(row: Pick<LmsSubscriptionRow, 'id'>, what?: string): Promise<LmsSubscriptionRow | null> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('lms.actions.releaseTitle'),
      message: [what, this.i18n.t('lms.actions.releaseMessage')].filter(Boolean).join('\n'),
      confirmText: this.i18n.t('lms.actions.release'),
      icon: 'circle-play',
    });
    if (!ok) return null;
    try {
      return this.done(await firstValueFrom(this.api.release(row.id)), 'lms.actions.released');
    } catch (e) {
      this.toast.error(e);
      return null;
    }
  }

  async retryMany(body: LmsBulkRetryRequest, count: number): Promise<LmsBulkRetryResult | null> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('lms.actions.retryManyTitle'),
      message: this.i18n.t('lms.actions.retryManyMessage', { count }),
      confirmText: this.i18n.t('lms.actions.retryMany'),
      icon: 'rotate-cw',
    });
    if (!ok) return null;
    try {
      const r = await firstValueFrom(this.api.retryMany(body));
      this.toast.success(this.i18n.t('lms.actions.retriedMany', { queued: r.queued }));
      if (r.skipped) this.toast.info(this.i18n.t('lms.actions.skippedInDoubt', { count: r.skipped }));
      void this.status.reload();
      return r;
    } catch (e) {
      this.toast.error(e);
      return null;
    }
  }

  private done(row: LmsSubscriptionRow, key: string): LmsSubscriptionRow {
    this.toast.success(this.i18n.t(key));
    void this.status.reload();
    return row;
  }

  private askInDoubt(): Promise<boolean> {
    return this.confirm.ask({
      title: this.i18n.t('lms.actions.inDoubtTitle'),
      message: this.i18n.t('lms.actions.inDoubtMessage'),
      confirmText: this.i18n.t('lms.actions.inDoubtConfirm'),
      danger: true,
      confirmTestId: TID.lms.subscriptions.confirmInDoubt,
    });
  }
}
