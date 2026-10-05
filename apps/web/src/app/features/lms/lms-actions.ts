import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { TID, type ApiError, type LmsBulkRetryRequest, type LmsBulkRetryResult, type LmsSubscriptionRow } from '@ecms/shared';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { LmsApi } from './lms-api';
import { LmsStatusService } from './lms-status.service';

const codeOf = (e: unknown): string | undefined => (e as { error?: ApiError })?.error?.code;

/**
 * Staff actions on «اشتراكات المنصة» rows, shared by the student tab and the row form (texts from the `lms` i18n scope,
 * which the calling component provides):
 * - «إعادة المحاولة»: a row in doubt for too long (`retryNeedsConfirm`, or a 409 lms_confirm_in_doubt) asks first,
 *   because the retry uses a new idempotency key and may create a second subscription;
 * - «تخطي»: asks, then the row is excluded (`disabled`, reason skipped);
 * - «إعادة المحاولة للمتعثرة»: every row that needs attention in the current scope.
 * Each resolves to the server's answer, or null when cancelled or refused (a toast says why).
 */
@Injectable({ providedIn: 'root' })
export class LmsRowActions {
  private api = inject(LmsApi);
  private status = inject(LmsStatusService);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);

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
