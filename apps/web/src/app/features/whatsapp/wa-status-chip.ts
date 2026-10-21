import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiHint, TuiIcon } from '@taiga-ui/core';
import { AppDatePipe } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { chipView, type WaChipState } from './wa-send.model';
import { WHATSAPP_SCOPE } from './whatsapp.scope';

/**
 * OWNER: W1 (Phase 5). The status of a message sent through the center's number: «في قائمة الإرسال» / «قيد الإرسال» /
 * «تم الإرسال» / «تم التسليم» / «تمت القراءة» / «تعذّر الإرسال» (+ «إعادة الإرسال») or «طلب إيقاف الرسائل», with the time
 * it was sent. `compact` (the attendance and exam sheets' small links): the icon alone, its text as the hint and the
 * accessible name; a failed message is then the resend button itself. Announced politely as it moves (role="status").
 */
@Component({
  selector: 'ecms-wa-status',
  imports: [TranslocoPipe, TuiButton, TuiHint, TuiIcon, AppDatePipe],
  providers: [WHATSAPP_SCOPE],
  template: `
    @let v = view();
    @if (compact()) {
      @if (v.canResend) {
        <button tuiIconButton type="button" size="xs" appearance="flat" class="compact-resend" [iconStart]="v.icon" [attr.data-tone]="v.tone"
                [attr.data-wa-state]="v.state" [tuiHint]="hint()" (click)="resend.emit()" [attr.data-testid]="testId()">{{ hint() }}</button>
      } @else {
        <span class="chip compact" role="status" [attr.data-wa-state]="v.state" [attr.data-tone]="v.tone" [attr.aria-label]="hint()" [tuiHint]="hint()"
              [attr.data-testid]="testId()"><tui-icon [icon]="v.icon" /></span>
      }
    } @else {
      <span class="chip" role="status" [attr.data-wa-state]="v.state" [attr.data-tone]="v.tone" [attr.data-testid]="testId()">
        <tui-icon [icon]="v.icon" />
        <span class="label">{{ v.labelKey | transloco }}</span>
        @if (at(); as when) { <span class="at">· {{ when | appDate: 'time' }}</span> }
      </span>
      @if (v.canResend && resendable()) {
        <button tuiButton type="button" size="xs" appearance="flat" iconStart="@tui.rotate-cw" class="resend" (click)="resend.emit()"
                [attr.data-testid]="testId() ? testId() + '-resend' : null">{{ 'whatsapp.send.resend' | transloco }}</button>
      }
    }
  `,
  styles: `
    :host { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px; min-inline-size: 0; }
    .chip {
      display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: var(--ecms-radius-pill); min-block-size: 24px;
      box-sizing: border-box; font: var(--ecms-font-caption); font-weight: 500; white-space: nowrap; background: var(--ecms-surface-2); color: var(--ecms-text-2);
      tui-icon { font-size: 14px; flex: none; }
    }
    .chip[data-tone='ok'] { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .chip[data-tone='info'] { background: var(--ecms-info-bg); color: var(--ecms-info); }
    .chip[data-tone='bad'] { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    .chip[data-tone='warn'] { background: var(--ecms-warn-bg); color: var(--ecms-warn); }
    .at { color: inherit; opacity: .8; font-variant-numeric: tabular-nums; }
    .chip.compact { padding: 0; inline-size: 24px; justify-content: center; }
    .compact-resend { color: var(--ecms-bad); }
    .resend { color: var(--ecms-bad); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WaStatusChip {
  readonly state = input.required<WaChipState>();
  /** when it was sent (ISO), shown as a time */
  readonly at = input<string | null>(null);
  readonly compact = input(false);
  /** a failed message offers «إعادة الإرسال» here (false: the screen's own send button says it already) */
  readonly resendable = input(true);
  readonly testId = input<string | null>(null);
  /** «إعادة الإرسال» of a failed message */
  readonly resend = output<void>();

  private i18n = inject(I18nService);
  protected readonly view = computed(() => chipView(this.state()));
  /** the compact chip's hint and accessible name: «حالة الرسالة: تم التسليم» (a failed one adds «إعادة الإرسال») */
  protected readonly hint = computed(() => {
    const v = this.view();
    const status = this.i18n.t(v.labelKey);
    const text = this.i18n.t('whatsapp.send.chip', { status });
    return v.canResend ? `${text} · ${this.i18n.t('whatsapp.send.resend')}` : text;
  });
}
