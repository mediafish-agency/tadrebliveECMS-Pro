import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { LRN_DOC_LIMITS, LRN_TID } from '@ecms/shared';
import { dialogContext } from '../../core/ui/dialogs';
import { safeHref } from '../learning-content/lrn-render';

export interface LrnLinkDialogData {
  href: string | null;
}
/** the new href, or '' = remove the link */
export type LrnLinkDialogResult = string;

/** «رابط» (L-W1): an https address only (safeHref, ≤ 500); «إزالة الرابط» for an existing link. */
@Component({
  selector: 'ecms-lrn-link-dialog',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiError, TuiInput, TuiLabel, TuiTextfield],
  styles: `.actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); justify-content: flex-end; } .actions .danger { margin-inline-end: auto; }
    .danger[data-appearance='secondary-destructive'] { color: var(--ecms-bad); }`,
  template: `
    <form ngNoForm class="dialog-form" (submit.prevent)="apply()">
      <div class="field">
        <tui-textfield iconStart="@tui.link" [invalid]="shown() && !valid()">
          <label tuiLabel for="lrn-link-url">{{ 'learning.editor.link.url' | transloco }}</label>
          <input tuiInput id="lrn-link-url" name="href" type="url" dir="ltr" inputmode="url" autocomplete="off" spellcheck="false" [maxLength]="max"
                 [ngModel]="href()" (ngModelChange)="href.set($event)" (blur)="touched.set(true)" [attr.data-testid]="TID.editor.root + '-link-url'" />
        </tui-textfield>
        @if (shown() && !valid()) { <tui-error [error]="'learning.editor.link.invalid' | transloco" /> }
        @else { <small class="field-hint">{{ 'learning.editor.link.hint' | transloco }}</small> }
      </div>
      <div class="actions">
        @if (data.href) {
          <button tuiButton type="button" size="m" appearance="secondary-destructive" class="danger" iconStart="@tui.unlink" (click)="ctx.close('')">{{ 'learning.editor.link.remove' | transloco }}</button>
        }
        <button tuiButton type="button" size="m" appearance="secondary" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="submit" size="m" appearance="accent" [disabled]="!valid()" [attr.data-testid]="TID.editor.root + '-link-apply'">{{ 'learning.editor.link.apply' | transloco }}</button>
      </div>
    </form>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LrnLinkDialog {
  protected readonly ctx = dialogContext<LrnLinkDialogData, LrnLinkDialogResult>();
  protected readonly data = this.ctx.data;
  protected readonly TID = LRN_TID;
  protected readonly max = LRN_DOC_LIMITS.linkMax;
  protected readonly href = signal(this.data.href ?? 'https://');
  protected readonly touched = signal(false);
  protected readonly valid = computed(() => !!safeHref(this.href().trim()));
  protected readonly shown = computed(() => this.touched() && this.href().trim() !== 'https://');

  protected apply(): void {
    this.touched.set(true);
    const href = safeHref(this.href().trim());
    if (href) this.ctx.close(href);
  }
}
