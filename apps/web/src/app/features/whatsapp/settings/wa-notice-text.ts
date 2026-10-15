import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { renderWhatsappNotice, type WhatsappNotice } from '@ecms/shared';
import { I18nService } from '../../../core/i18n/i18n.service';

/**
 * OWNER: W1 (Phase 5). The text of WHATSAPP_PROCESSOR_NOTICE in the viewer's language with the center's name inserted
 * verbatim (renderWhatsappNotice: plain text, never HTML): its title and paragraphs, in a bordered scroll box.
 */
@Component({
  selector: 'ecms-wa-notice-text',
  template: `
    <div class="text" [id]="textId()" tabindex="0" role="document" [attr.aria-label]="title()">
      <h4 class="title">{{ title() }}</h4>
      @for (p of paragraphs(); track $index) { <p>{{ p }}</p> }
    </div>
  `,
  styles: `
    :host { display: block; }
    .text { max-block-size: 320px; overflow: auto; padding: var(--ecms-space-3) var(--ecms-space-4); border: 1px solid var(--ecms-border);
      border-radius: var(--ecms-radius-m); background: var(--ecms-surface); line-height: 1.8; }
    .text:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .title { margin: 0 0 var(--ecms-space-2); font: var(--ecms-font-label); font-weight: 600; }
    p { margin: 0 0 var(--ecms-space-2); color: var(--ecms-text); }
    p:last-child { margin-block-end: 0; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WaNoticeText {
  readonly notice = input.required<WhatsappNotice>();
  readonly centerName = input.required<string>();
  readonly textId = input('wa-notice-text');
  private i18n = inject(I18nService);
  protected readonly title = computed(() => this.i18n.l(this.notice().title));
  protected readonly paragraphs = computed(() => renderWhatsappNotice(this.notice(), this.i18n.lang(), this.centerName()));
}
