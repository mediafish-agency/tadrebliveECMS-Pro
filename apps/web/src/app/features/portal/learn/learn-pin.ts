import { ChangeDetectionStrategy, Component, inject, output, signal } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { LEARN_TID, LRN_PIN_RULES } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { type PortalMessage } from '@ecms/client/portal/portal-errors';
import { PortalMessagePipe } from '../ui/portal-message.pipe';
import { LearnApi } from './learn-api';
import { learnMessage } from './learn-errors';

const PIN_RE = new RegExp(`^\\d{${LRN_PIN_RULES.minDigits},${LRN_PIN_RULES.maxDigits}}$`);

/**
 * OWNER: L-W3. «تغيير الرقم السري» of a center-issued student code (LEARN_SIGN_IN_PATHS.pin): the current PIN, the new
 * one twice (6–8 digits; the API refuses a run, a repeat or the code itself: learn_pin_weak). The PIN cannot be
 * recovered: a forgotten one is reset by the center.
 */
@Component({
  selector: 'ecms-learn-pin',
  imports: [TranslocoDirective, TuiButton, TuiButtonLoading, TuiIcon, TuiInput, TuiLabel, TuiTextfield, PortalMessagePipe, ...I18N_PIPES],
  template: `
    <form class="form" *transloco="let t" (submit)="$event.preventDefault(); save()" novalidate [attr.data-testid]="TID.pin.form">
      @if (done()) {
        <p class="note ok" role="status"><tui-icon icon="@tui.circle-check" />{{ t('portal.learn.pin.done') }}</p>
        <button tuiButton type="button" appearance="secondary" size="m" (click)="closed.emit()">{{ t('portal.learn.close') }}</button>
      } @else {
        <p class="hint">{{ t('portal.learn.pin.hint', { min: (rules.minDigits | num), max: (rules.maxDigits | num) }) }}</p>
        <tui-textfield>
          <label tuiLabel for="learn-pin-current">{{ t('portal.learn.pin.current') }}</label>
          <input tuiInput id="learn-pin-current" type="password" inputmode="numeric" autocomplete="current-password" dir="ltr" [maxLength]="rules.maxDigits"
                 [value]="current()" (input)="current.set($any($event.target).value)" />
        </tui-textfield>
        <tui-textfield>
          <label tuiLabel for="learn-pin-next">{{ t('portal.learn.pin.next') }}</label>
          <input tuiInput id="learn-pin-next" type="password" inputmode="numeric" autocomplete="new-password" dir="ltr" [maxLength]="rules.maxDigits"
                 [value]="next()" (input)="next.set($any($event.target).value)" />
        </tui-textfield>
        <tui-textfield>
          <label tuiLabel for="learn-pin-again">{{ t('portal.learn.pin.again') }}</label>
          <input tuiInput id="learn-pin-again" type="password" inputmode="numeric" autocomplete="new-password" dir="ltr" [maxLength]="rules.maxDigits"
                 [value]="again()" (input)="again.set($any($event.target).value)" />
        </tui-textfield>
        @if (error(); as err) {
          <p class="note bad" role="alert"><tui-icon icon="@tui.circle-alert" />{{ err | portalMessage }}</p>
        }
        <div class="btns">
          <button tuiButton type="submit" appearance="accent" size="m" [loading]="busy()">{{ t('portal.learn.pin.save') }}</button>
          <button tuiButton type="button" appearance="flat" size="m" [disabled]="busy()" (click)="closed.emit()">{{ t('portal.cancel') }}</button>
        </div>
      }
    </form>
  `,
  styles: `
    .form { display: flex; flex-direction: column; gap: 12px; }
    .hint { margin: 0; color: var(--ecms-text-2); font-size: 13px; line-height: 1.7; }
    input { font-variant-numeric: tabular-nums; letter-spacing: .2em; }
    .note { display: flex; align-items: flex-start; gap: 8px; margin: 0; padding: 10px 12px; border-radius: var(--ecms-radius-m); font-size: 13px; line-height: 1.6;
      tui-icon { flex: none; font-size: 18px; } }
    .note.bad { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    .note.ok { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .btns { display: flex; flex-wrap: wrap; gap: 8px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearnPin {
  protected readonly TID = LEARN_TID;
  protected readonly rules = LRN_PIN_RULES;
  private api = inject(LearnApi);
  readonly closed = output<void>();

  protected readonly current = signal('');
  protected readonly next = signal('');
  protected readonly again = signal('');
  protected readonly busy = signal(false);
  protected readonly done = signal(false);
  protected readonly error = signal<PortalMessage | null>(null);

  protected async save(): Promise<void> {
    if (this.busy()) return;
    this.error.set(null);
    const current = this.current().trim();
    const next = this.next().trim();
    if (!PIN_RE.test(current)) return this.error.set({ kind: 'key', key: 'portal.learn.pin.currentInvalid', code: 'pin_current' });
    if (!PIN_RE.test(next)) {
      return this.error.set({ kind: 'key', key: 'portal.learn.pin.nextInvalid', params: { min: this.rules.minDigits, max: this.rules.maxDigits }, code: 'pin_next' });
    }
    if (next !== this.again().trim()) return this.error.set({ kind: 'key', key: 'portal.learn.pin.mismatch', code: 'pin_mismatch' });
    this.busy.set(true);
    try {
      await this.api.changePin({ current, next });
      this.done.set(true);
    } catch (e) {
      this.error.set(learnMessage(e));
    } finally {
      this.busy.set(false);
    }
  }
}
