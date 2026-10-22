import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiInput, TuiLabel, TuiLink, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { LEARN_TID, LRN_PIN_RULES } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { type PortalMessage } from '@ecms/client/portal/portal-errors';
import { PortalSession } from '../portal-session';
import { PortalMessagePipe } from '../ui/portal-message.pipe';
import { LearnApi } from './learn-api';
import { learnMessage } from './learn-errors';

/**
 * OWNER: L-W3. «الدخول بكود الطالب» on /portal/login (while PortalAuthConfig.learning.code): the student code and the
 * PIN on the slip the center handed over (`?code=` from the slip's QR fills the code). One answer for a wrong code or PIN
 * (learn_code_invalid), a pause after many tries (learn_code_locked), the way unavailable (learn_code_off). Signed in,
 * the shell takes the student on (to /portal, which sends a code to «التعلّم»).
 */
@Component({
  selector: 'ecms-learn-code-login',
  imports: [TranslocoDirective, TuiButton, TuiButtonLoading, TuiIcon, TuiInput, TuiLabel, TuiLink, TuiTextfield, PortalMessagePipe],
  template: `
    <form class="form" *transloco="let t" (submit)="$event.preventDefault(); submit()" novalidate>
      <p class="sub">{{ t('portal.learn.code.sub') }}</p>
      <tui-textfield iconStart="@tui.id-card" [invalid]="!!error()">
        <label tuiLabel for="learn-code">{{ t('portal.learn.code.code') }}</label>
        <input tuiInput id="learn-code" dir="ltr" autocomplete="username" autocapitalize="characters" spellcheck="false" maxlength="40"
               [value]="code()" (input)="code.set($any($event.target).value)" [attr.data-testid]="TID.codeLogin.code" />
      </tui-textfield>
      <tui-textfield iconStart="@tui.key-round" [invalid]="!!error()">
        <label tuiLabel for="learn-pin">{{ t('portal.learn.code.pin') }}</label>
        <input tuiInput id="learn-pin" type="password" dir="ltr" inputmode="numeric" autocomplete="current-password" [maxLength]="rules.maxDigits"
               [value]="pin()" (input)="pin.set($any($event.target).value)" [attr.data-testid]="TID.codeLogin.pin" aria-describedby="learn-pin-hint" />
      </tui-textfield>
      <small class="hint" id="learn-pin-hint">{{ t('portal.learn.code.pinHint') }}</small>
      @if (error(); as err) {
        <p class="note bad" role="alert" [attr.data-testid]="TID.codeLogin.error" [attr.data-code]="err.code"><tui-icon icon="@tui.circle-alert" />{{ err | portalMessage }}</p>
      }
      <button tuiButton type="submit" appearance="accent" size="l" class="primary" [loading]="busy()" [attr.data-testid]="TID.codeLogin.submit">
        {{ t('portal.login.signIn') }}</button>
      <p class="hint help">{{ t('portal.learn.code.help') }}</p>
      <button tuiLink type="button" class="back" (click)="back.emit()">{{ t('portal.learn.code.byPhone') }}</button>
    </form>
  `,
  styles: `
    :host { display: block; }
    .form { display: flex; flex-direction: column; gap: 10px; }
    .sub { margin: 0 0 10px; text-align: center; color: var(--ecms-text-2); }
    input { font-size: 16px; font-variant-numeric: tabular-nums; letter-spacing: .02em; }
    :host-context([dir='rtl']) [tuiInput][dir='ltr'] { text-align: end; }
    .primary { inline-size: 100%; margin-block-start: 6px; border-radius: var(--portal-btn-radius, var(--ecms-radius-m)); }
    .hint { display: block; color: var(--ecms-text-3); font-size: 12px; line-height: 1.6; }
    .help { margin: 8px 0 0; text-align: center; font-size: 13px; }
    .back { align-self: center; font-size: 14px; }
    .note { display: flex; align-items: flex-start; gap: 8px; margin: 4px 0; padding: 10px 12px; border-radius: var(--ecms-radius-m); font-size: 13px; line-height: 1.6;
      tui-icon { flex: none; font-size: 18px; margin-block-start: 1px; } }
    .note.bad { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearnCodeLogin {
  protected readonly TID = LEARN_TID;
  protected readonly rules = LRN_PIN_RULES;
  private api = inject(LearnApi);
  private session = inject(PortalSession);
  private i18n = inject(I18nService);

  /** the code from the slip's QR (`?code=`) */
  readonly prefill = input<string | null>(null);
  /** «الدخول برقم المحمول» */
  readonly back = output<void>();

  protected readonly code = signal('');
  protected readonly pin = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<PortalMessage | null>(null);

  constructor() {
    effect(() => {
      const p = this.prefill();
      if (p) untracked(() => this.code.set(p));
    });
  }

  protected async submit(): Promise<void> {
    if (this.busy()) return;
    const code = this.code().trim();
    const pin = this.pin().trim();
    this.error.set(null);
    if (!code || !/^\d+$/.test(pin)) {
      this.error.set({ kind: 'key', key: 'portal.learn.code.missing', code: 'missing' });
      return;
    }
    this.busy.set(true);
    try {
      this.session.signIn(await this.api.codeSignIn({ code, pin, lang: this.i18n.lang() }));
    } catch (e) {
      this.pin.set('');
      this.error.set(learnMessage(e));
    } finally {
      this.busy.set(false);
    }
  }
}
