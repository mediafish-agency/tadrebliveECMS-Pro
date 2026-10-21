import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { PORTAL_PRIVACY_NOTICE, PORTAL_TERMS_PATH, TID, renderPortalNotice } from '@ecms/shared';
import { AppContext } from '../../../core/context/app-context';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PortalApi } from '@ecms/client/portal/portal-api';
import { errorCode, portalMessage, type PortalMessage } from '@ecms/client/portal/portal-errors';
import { PortalSession } from '../portal-session';
import { PortalMessagePipe } from '../ui/portal-message.pipe';

/**
 * OWNER: W6 (Phase 4). «إشعار الخصوصية» — at a number's first sign-in, and again after a new version (PDPL 151/2020;
 * the text is @ecms/shared PORTAL_PRIVACY_NOTICE, P1's wording, `{{center}}` = the center's name). Until «موافق» no data
 * is asked for or shown: the shell draws this instead of any page while `PortalSession.noticeRequired()`, and the API
 * answers 403 `portal_notice_required` anyway. «موافق» posts the version the API requires (PortalMe.notice.required) and
 * the API records it (409 `portal_notice_outdated` when a newer version came meanwhile: `me` is read again and the
 * reader asked again); «تسجيل الخروج» leaves without accepting.
 */
@Component({
  selector: 'ecms-portal-notice',
  imports: [TranslocoDirective, TuiButton, TuiButtonLoading, TuiIcon, PortalMessagePipe, ...I18N_PIPES],
  template: `
    <article class="privacy" *transloco="let t" [attr.data-testid]="TID.portal.notice" aria-labelledby="portal-notice-title">
      <header class="head">
        <span class="ico" aria-hidden="true"><tui-icon icon="@tui.shield-check" /></span>
        <div>
          <h1 id="portal-notice-title">{{ title() }}</h1>
          <p class="lead">{{ t('portal.notice.lead') }}</p>
        </div>
      </header>
      <div class="text">
        @for (p of paragraphs(); track $index) {
          <p>{{ p }}</p>
        }
      </div>
      <p class="terms">
        <a [href]="termsUrl()" target="_blank" rel="noopener">{{ t('portal.notice.terms') }}</a>
        <span class="version">{{ t('portal.notice.version', { n: (version() | num) }) }}</span>
      </p>
      @if (error(); as err) {
        <p class="error" role="alert"><tui-icon icon="@tui.circle-alert" />{{ err | portalMessage }}</p>
      }
      <div class="btns">
        <button tuiButton type="button" appearance="accent" size="l" class="accept" [loading]="busy()" (click)="accept()"
                [attr.data-testid]="TID.portal.noticeAccept">{{ t('portal.notice.accept') }}</button>
        <button tuiButton type="button" appearance="flat" size="m" [disabled]="busy()" (click)="declined.emit()">{{ t('portal.logout') }}</button>
      </div>
    </article>
  `,
  styles: `
    :host { display: block; }
    .privacy {
      max-inline-size: 640px; margin-inline: auto; padding: 24px 20px; box-sizing: border-box; background: var(--ecms-surface);
      border-radius: var(--portal-card-radius, var(--ecms-radius-l)); box-shadow: var(--portal-card-shadow, var(--ecms-elevation-1));
    }
    .head { display: flex; gap: 12px; align-items: flex-start; }
    .ico { display: grid; place-items: center; flex: none; inline-size: 44px; block-size: 44px; border-radius: var(--ecms-radius-m);
      background: var(--portal-primary-tint, var(--ecms-surface-2)); color: var(--portal-primary-on-tint, var(--ecms-text)); tui-icon { font-size: 22px; } }
    h1 { margin: 0; font: var(--ecms-font-title); }
    .lead { margin: 4px 0 0; color: var(--ecms-text-2); }
    .text { margin-block: 16px; padding: 4px 16px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .text p { margin: 12px 0; line-height: 1.8; }
    .terms { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; margin: 0 0 16px; font-size: 13px; }
    .terms a { color: var(--ecms-link); }
    .version { color: var(--ecms-text-3); }
    .error { display: flex; align-items: center; gap: 8px; margin: 0 0 12px; padding: 10px 12px; border-radius: var(--ecms-radius-m);
      background: var(--ecms-bad-bg); color: var(--ecms-bad); tui-icon { font-size: 18px; flex: none; } }
    .btns { display: flex; flex-direction: column; align-items: stretch; gap: 8px; }
    @media (min-width: 600px) {
      .privacy { padding: 32px; }
      .btns { flex-direction: row-reverse; justify-content: flex-start; align-items: center; }
      .accept { min-inline-size: 160px; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalNotice {
  protected readonly TID = TID;
  private api = inject(PortalApi);
  private session = inject(PortalSession);
  private i18n = inject(I18nService);
  private ctx = inject(AppContext);

  readonly centerName = input.required<string>();
  /** «تسجيل الخروج» instead of accepting */
  readonly declined = output<void>();

  protected readonly busy = signal(false);
  protected readonly error = signal<PortalMessage | null>(null);
  protected readonly version = computed(() => this.session.me()?.notice.required ?? PORTAL_PRIVACY_NOTICE.version);
  protected readonly title = computed(() => this.i18n.l(PORTAL_PRIVACY_NOTICE.title));
  protected readonly paragraphs = computed(() => renderPortalNotice(PORTAL_PRIVACY_NOTICE, this.i18n.lang(), this.centerName()));
  /** the platform host's terms, keeping the scheme and port (as host-guards.ts platformUrl builds it) */
  protected readonly termsUrl = computed(() => {
    const port = location.port ? `:${location.port}` : '';
    return `${location.protocol}//${this.ctx.platformHost()}${port}${this.i18n.lang() === 'en' ? '/en' : ''}${PORTAL_TERMS_PATH}`;
  });

  protected async accept(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      this.session.me.set(await this.api.acceptNotice(this.version()));
    } catch (e) {
      this.error.set(portalMessage(e));
      // 409 portal_notice_outdated: a newer version since this page opened — read `me` again, ask again
      if (errorCode(e) === 'portal_notice_outdated') {
        try {
          this.session.me.set(await this.api.me());
        } catch {
          /* the message stands; «موافق» tries again */
        }
      }
    } finally {
      this.busy.set(false);
    }
  }
}
