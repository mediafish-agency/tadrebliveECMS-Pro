import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSwitch } from '@taiga-ui/kit';
import { LRN_TID, type L, type LrnBankDto } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { dialogContext } from '../../core/ui/dialogs';
import { BilingualText } from '../../shared/site-editor/bilingual-text';
import { LearningApi } from './learning-api';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

export interface BankDialogData {
  bank: LrnBankDto | null;
}

/** OWNER: L-W2. «بنك جديد» / a bank's title, «مشترك» (other teachers of the center may draw from it), «أرشفة». */
@Component({
  selector: 'ecms-learning-bank-dialog',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiSwitch, BilingualText],
  styles: [LRN_FORM_STYLES, `.archive { margin-inline-end: auto; }`],
  template: `
    <form ngNoForm class="dialog-form" (submit.prevent)="save()">
      <ecms-bilingual-text [label]="'learning.bank.title' | transloco" [value]="title()" [max]="200" [required]="true" path="bank.title"
                           [missing]="{ ar: touched() && !title().ar.trim(), en: false }" [testId]="TID.bank.bankTitle" (valueChange)="title.set($event)" />
      <label class="lrn-toggle">
        <input tuiSwitch type="checkbox" [ngModel]="shared()" (ngModelChange)="shared.set(!!$event)" />
        <span class="lrn-text"><span class="lrn-label">{{ 'learning.bank.shared' | transloco }}</span>
          <span class="lrn-hint">{{ 'learning.bank.sharedHint' | transloco }}</span></span>
      </label>
      <div class="dialog-actions">
        @if (ctx.data.bank) {
          <button tuiButton type="button" appearance="flat" iconStart="@tui.archive" class="archive" (click)="archive()">{{ 'common.archive' | transloco }}</button>
        }
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="submit" appearance="accent" [loading]="busy()" [attr.data-testid]="TID.bank.bankSave">{{ 'common.save' | transloco }}</button>
      </div>
    </form>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BankDialog {
  protected readonly ctx = dialogContext<BankDialogData, LrnBankDto>();
  protected readonly TID = LRN_TID;
  private readonly api = inject(LearningApi);
  private readonly toast = inject(Toast);
  protected readonly title = signal<L>(this.ctx.data.bank ? { ...this.ctx.data.bank.title } : { ar: '', en: '' });
  protected readonly shared = signal(this.ctx.data.bank?.shared ?? false);
  protected readonly touched = signal(false);
  protected readonly busy = signal(false);

  protected async save(archived = false): Promise<void> {
    this.touched.set(true);
    const t = this.title();
    if (!t.ar.trim() || this.busy()) return;
    this.busy.set(true);
    try {
      const w = { title: { ar: t.ar.trim(), en: t.en.trim() }, shared: this.shared(), ...(archived ? { archived: true } : {}) };
      this.ctx.close(this.ctx.data.bank ? await this.api.patchBank(this.ctx.data.bank.id, w) : await this.api.createBank(w));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  protected archive(): Promise<void> {
    return this.save(true);
  }
}
