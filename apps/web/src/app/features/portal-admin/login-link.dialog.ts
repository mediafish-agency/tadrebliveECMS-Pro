import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, computed, inject } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TID } from '@ecms/shared';
import { I18nService } from '../../core/i18n/i18n.service';
import { AppDatePipe } from '../../core/i18n/pipes';
import { CopyButton } from '../../core/ui/copy-button';
import { dialogContext } from '../../core/ui/dialogs';
import { PORTAL_ADMIN_SCOPE } from './portal-admin.scope';
import { printCard, removePrintCard } from './portal-print';
import { portalQr } from './portal-qr';
import type { LoginLinkView } from './student-portal.model';

export interface LoginLinkDialogData {
  link: LoginLinkView;
  /** the number, masked, as the panel shows it */
  masked: string;
  centerName: string;
}

/**
 * «رابط الدخول إلى البوابة»: the one-time link (24 hours; a new one ends the number's earlier unused links — A6) as a QR
 * to scan from this screen or print, as text to copy,
 * and «إرسال عبر واتساب» — the existing wa.me flow: a plain link to https://wa.me/<number>?text=<the message with the
 * ABSOLUTE link> (WhatsApp opens in a new tab, or the system browser in the desktop app). Staff never open the link
 * themselves (it would sign THEM in to the portal and use it up), so there is no «فتح» here.
 */
@Component({
  selector: 'ecms-portal-login-link-dialog',
  imports: [TranslocoPipe, TuiButton, TuiIcon, AppDatePipe, CopyButton],
  providers: [PORTAL_ADMIN_SCOPE],
  template: `
    <div class="dialog-form">
      <p class="for">{{ 'portalAdmin.link.for' | transloco }}: <bdi dir="ltr" class="num">{{ ctx.data.masked }}</bdi></p>
      <div class="qr-wrap">
        <img class="qr" [src]="qr().src" [alt]="'portalAdmin.link.qrAlt' | transloco" width="216" height="216" [attr.data-testid]="TID.portalAdmin.linkQr" />
        <p class="scan">{{ 'portalAdmin.link.scan' | transloco }}</p>
      </div>
      <div class="url">
        <bdi dir="ltr" class="text" [attr.data-testid]="TID.portalAdmin.linkUrl">{{ link.url }}</bdi>
        <ecms-copy-button [value]="link.url" [testId]="TID.portalAdmin.linkCopy" />
      </div>
      <p class="note"><tui-icon icon="@tui.clock" />{{ 'portalAdmin.link.expires' | transloco: { at: (link.expiresAt | appDate: 'datetime') } }}</p>
      <p class="note"><tui-icon icon="@tui.refresh-cw" />{{ 'portalAdmin.link.replaces' | transloco }}</p>
      <p class="note warn"><tui-icon icon="@tui.triangle-alert" />{{ 'portalAdmin.link.warning' | transloco }}</p>
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" iconStart="@tui.printer" (click)="print()">{{ 'portalAdmin.link.print' | transloco }}</button>
        @if (link.waHref) {
          <a tuiButton appearance="accent" iconStart="@tui.message-circle" [href]="link.waHref" target="_blank" rel="noopener noreferrer"
             [attr.data-testid]="TID.portalAdmin.linkWhatsapp">{{ 'portalAdmin.link.whatsapp' | transloco }}</a>
        }
      </div>
    </div>
  `,
  styles: `
    .for { margin: 0; color: var(--ecms-text-2); }
    .num { color: var(--ecms-text); font-weight: 600; font-variant-numeric: tabular-nums; }
    .qr-wrap { display: flex; flex-direction: column; align-items: center; gap: var(--ecms-space-2); }
    .qr { inline-size: 216px; block-size: 216px; image-rendering: pixelated; border-radius: var(--ecms-radius-m); box-shadow: inset 0 0 0 1px var(--ecms-border); background: #fff; }
    .scan { margin: 0; text-align: center; color: var(--ecms-text-2); font: var(--ecms-font-caption); max-inline-size: 320px; }
    .url { display: flex; align-items: center; gap: var(--ecms-space-2); padding: var(--ecms-space-2) var(--ecms-space-3); border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .text { flex: 1; min-inline-size: 0; overflow-wrap: anywhere; font: var(--ecms-font-caption); text-align: start; }
    .note { display: flex; align-items: flex-start; gap: 6px; margin: 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); line-height: 1.6; }
    .note tui-icon { font-size: 16px; flex: none; margin-block-start: 2px; }
    .warn { color: var(--ecms-warn); }
    .dialog-actions { margin-block-start: var(--ecms-space-1); }
    @media (max-width: 479.98px) { .dialog-actions > * { flex: 1 1 100%; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalLoginLinkDialog {
  protected readonly TID = TID;
  protected readonly ctx = dialogContext<LoginLinkDialogData, void>();
  protected readonly link = this.ctx.data.link;
  protected readonly qr = computed(() => portalQr(this.link.url));
  private i18n = inject(I18nService);
  private doc = inject(DOCUMENT);
  private date = new AppDatePipe();

  constructor() {
    // a print card left behind (no afterprint) never reaches a later print
    inject(DestroyRef).onDestroy(() => removePrintCard(this.doc));
  }

  protected print(): void {
    const lang = this.i18n.lang();
    void printCard(this.doc, {
      dir: lang === 'ar' ? 'rtl' : 'ltr',
      lang,
      title: this.ctx.data.centerName,
      subtitle: this.ctx.data.masked,
      qrSrc: this.qr().src,
      qrAlt: this.i18n.t('portalAdmin.link.qrAlt'),
      lines: [
        this.i18n.t('portalAdmin.link.printTitle'),
        this.i18n.t('portalAdmin.link.printScan'),
        this.i18n.t('portalAdmin.link.expires', { at: this.date.transform(this.link.expiresAt, 'datetime') }),
        this.i18n.t('portalAdmin.link.printKeep'),
      ],
    });
  }
}
