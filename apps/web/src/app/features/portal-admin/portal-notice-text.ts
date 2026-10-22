import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { renderPortalNotice, type PortalNotice } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';

/**
 * OWNER: W7 (Phase 4). One of the portal's versioned legal texts (portal-notices.ts: the processor notice the owner
 * accepts, the privacy notice guardians accept) in the reader's language, `{{center}}` filled — the exact text of
 * that version, never edited here.
 */
@Component({
  selector: 'ecms-portal-notice-text',
  template: `
    <article class="notice-text" [attr.lang]="lang()" [attr.id]="textId()">
      <h4>{{ title() }}</h4>
      @for (p of paragraphs(); track $index) { <p>{{ p }}</p> }
    </article>
  `,
  styles: `
    :host { display: block; }
    .notice-text {
      max-block-size: 320px; overflow-y: auto; padding: var(--ecms-space-3) var(--ecms-space-4); border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface-2); border: 1px solid var(--ecms-border); color: var(--ecms-text); line-height: 1.75;
    }
    h4 { margin: 0 0 var(--ecms-space-2); font: var(--ecms-font-subheading); font-weight: 600; }
    p { margin: 0; }
    p + p { margin-block-start: var(--ecms-space-2); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalNoticeText {
  readonly notice = input.required<PortalNotice>();
  readonly centerName = input.required<string>();
  readonly textId = input<string | null>(null);
  private i18n = inject(I18nService);
  protected readonly lang = computed(() => this.i18n.lang());
  protected readonly title = computed(() => this.i18n.l(this.notice().title));
  protected readonly paragraphs = computed(() => renderPortalNotice(this.notice(), this.lang(), this.centerName()));
}
