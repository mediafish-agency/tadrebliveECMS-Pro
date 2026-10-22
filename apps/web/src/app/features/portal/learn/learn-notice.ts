import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { LEARNING_PRIVACY_NOTICE, LEARN_TID, renderPortalNotice } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PortalConfig } from '@ecms/client/portal/portal-config';
import { type PortalMessage } from '@ecms/client/portal/portal-errors';
import { PortalMessagePipe } from '../ui/portal-message.pipe';
import { learnMessage } from './learn-errors';
import { LearnState } from './learn-state';

/**
 * OWNER: L-W3. «إشعار خصوصية التعلّم» (@ecms/shared LEARNING_PRIVACY_NOTICE; L-P's wording, `{{center}}` = the center's
 * name): at an identity's first entry into «التعلّم» — the learner area or the guardian's tab — and again after a new
 * version. Until «موافق» no lesson, quiz or summary is asked for (the API answers 403 learn_notice_required anyway).
 * «موافق» posts the version LearnMe requires (409 learn_notice_outdated: `me` is read again and the reader asked again);
 * «ليس الآن» leaves (the learner area: back to /portal; the guardian's tab: the overview).
 */
@Component({
  selector: 'ecms-learn-notice',
  imports: [TranslocoDirective, TuiButton, TuiButtonLoading, TuiIcon, PortalMessagePipe, ...I18N_PIPES],
  template: `
    <article class="privacy" *transloco="let t" [attr.data-testid]="TID.notice.panel" aria-labelledby="learn-notice-title">
      <header class="head">
        <span class="ico" aria-hidden="true"><tui-icon icon="@tui.book-open-check" /></span>
        <div>
          @if (level() === 1) {
            <h1 id="learn-notice-title">{{ title() }}</h1>
          } @else {
            <h2 id="learn-notice-title">{{ title() }}</h2>
          }
          <p class="lead">{{ t('portal.learn.notice.lead') }}</p>
        </div>
      </header>
      <div class="text">
        @for (p of paragraphs(); track $index) {
          <p>{{ p }}</p>
        }
      </div>
      <p class="version">{{ t('portal.notice.version', { n: (version() | num) }) }}</p>
      @if (error(); as err) {
        <p class="error" role="alert"><tui-icon icon="@tui.circle-alert" />{{ err | portalMessage }}</p>
      }
      <div class="btns">
        <button tuiButton type="button" appearance="accent" size="l" class="accept" [loading]="busy()" (click)="accept()"
                [attr.data-testid]="TID.notice.accept">{{ t('portal.notice.accept') }}</button>
        <button tuiButton type="button" appearance="flat" size="m" [disabled]="busy()" (click)="declined.emit()">{{ t('portal.learn.notice.later') }}</button>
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
    h1, h2 { margin: 0; font: var(--ecms-font-title); }
    .lead { margin: 4px 0 0; color: var(--ecms-text-2); }
    .text { margin-block: 16px 8px; padding: 4px 16px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .text p { margin: 12px 0; line-height: 1.8; }
    .version { margin: 0 0 16px; font-size: 13px; color: var(--ecms-text-2); }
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
export class LearnNotice {
  protected readonly TID = LEARN_TID;
  private state = inject(LearnState);
  private i18n = inject(I18nService);
  private config = inject(PortalConfig).config;

  /** the heading's level: 1 as a page of its own, 2 inside the guardian's tab */
  readonly level = input<1 | 2>(1);
  /** «ليس الآن» */
  readonly declined = output<void>();

  protected readonly busy = signal(false);
  protected readonly error = signal<PortalMessage | null>(null);
  protected readonly version = computed(() => this.state.me()?.notice.required ?? LEARNING_PRIVACY_NOTICE.version);
  protected readonly title = computed(() => this.i18n.l(LEARNING_PRIVACY_NOTICE.title));
  private readonly centerName = computed(() => {
    const c = this.config()?.center;
    return c ? (this.i18n.lang() === 'en' && c.nameEn ? c.nameEn : c.nameAr) : '';
  });
  protected readonly paragraphs = computed(() => renderPortalNotice(LEARNING_PRIVACY_NOTICE, this.i18n.lang(), this.centerName()));

  protected async accept(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.state.accept();
    } catch (e) {
      this.error.set(learnMessage(e));
    } finally {
      this.busy.set(false);
    }
  }
}
