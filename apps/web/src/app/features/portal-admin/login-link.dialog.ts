import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, computed, inject, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { TID, WA_TID, type ApiError } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe } from '../../core/i18n/pipes';
import { CopyButton } from '../../core/ui/copy-button';
import { dialogContext } from '../../core/ui/dialogs';
import { WaSendService } from '../whatsapp/wa-send.service';
import { WaStatusChip } from '../whatsapp/wa-status-chip';
import { PortalAdminApi } from './portal-admin-api';
import { PORTAL_ADMIN_SCOPE } from './portal-admin.scope';
import { printCard, removePrintCard } from './portal-print';
import { portalQr } from './portal-qr';
import { loginLinkView, type LoginLinkView } from './student-portal.model';

export interface LoginLinkDialogData {
  link: LoginLinkView;
  /** the number, masked, as the panel shows it */
  masked: string;
  centerName: string;
  /** Phase 5: the student the link is for — «إرسال عبر واتساب» may then send it through the center's number (send: true) */
  studentId?: number;
}

/** The status chip's key of a login link sent through the center's number (one per student and number). */
export const loginLinkKey = (studentId: number, phone: string): string => `portal_link:${studentId}:${phone}`;

/**
 * «رابط الدخول إلى البوابة»: the one-time link (24 hours; a new one ends the number's earlier unused links — A6) as a QR
 * to scan from this screen or print, as text to copy,
 * and «إرسال عبر واتساب» — the existing wa.me flow: a plain link to https://wa.me/<number>?text=<the message with the
 * ABSOLUTE link> (WhatsApp opens in a new tab, or the system browser in the desktop app). Staff never open the link
 * themselves (it would sign THEM in to the portal and use it up), so there is no «فتح» here.
 */
@Component({
  selector: 'ecms-portal-login-link-dialog',
  imports: [TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, AppDatePipe, CopyButton, WaStatusChip],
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
      @if (direct()) {
        <!-- Phase 5: sent through the center's WhatsApp Business number (a NEW link: it replaces the one above) -->
        @if (wa.chip(waKey()); as c) {
          <div class="sent-row">
            <ecms-wa-status [state]="c" [at]="wa.delivery(waKey())?.at ?? null" (resend)="sendDirect()" [testId]="WA_TID.status(waKey())" />
            <span class="note">{{ wt('whatsapp.link.sent') }}</span>
          </div>
        }
        @if (notSent()) { <p class="note warn" role="status"><tui-icon icon="@tui.info" />{{ wt('whatsapp.link.notSent') }}</p> }
      }
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" iconStart="@tui.printer" (click)="print()">{{ 'portalAdmin.link.print' | transloco }}</button>
        @if (direct()) {
          @if (link.waHref) {
            <a tuiButton [appearance]="notSent() ? 'accent' : 'flat'" iconStart="@tui.external-link" [href]="link.waHref" target="_blank" rel="noopener noreferrer"
               data-wa-send="link" [attr.data-testid]="TID.portalAdmin.linkWhatsapp + '-open'">{{ wt('whatsapp.link.open') }}</a>
          }
          @if (!notSent()) {
            <button tuiButton type="button" [appearance]="wa.chip(waKey()) ? 'secondary' : 'accent'" iconStart="@tui.message-circle" [loading]="sending()"
                    (click)="sendDirect()" data-wa-send="api"
                    [attr.data-testid]="TID.portalAdmin.linkWhatsapp">{{ wt('whatsapp.link.send') }}</button>
          }
        } @else if (link.waHref) {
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
    .sent-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .sent-row .note { flex: 1 1 200px; }
    @media (max-width: 479.98px) { .dialog-actions > * { flex: 1 1 100%; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalLoginLinkDialog {
  protected readonly TID = TID;
  protected readonly WA_TID = WA_TID;
  protected readonly ctx = dialogContext<LoginLinkDialogData, void>();
  /** the link shown: the panel's, or the new one a direct send made (it replaces the earlier ones) */
  private readonly view = signal<LoginLinkView>(this.ctx.data.link);
  protected get link(): LoginLinkView {
    return this.view();
  }
  protected readonly qr = computed(() => portalQr(this.view().url));
  private i18n = inject(I18nService);
  private doc = inject(DOCUMENT);
  private date = new AppDatePipe();
  protected readonly wa = inject(WaSendService);
  private api = inject(PortalAdminApi);
  private app = inject(AppContext);
  private toast = inject(Toast);

  /** the chip of this student's number */
  protected readonly waKey = computed(() => loginLinkKey(this.ctx.data.studentId ?? 0, this.view().phone));
  /** Phase 5: the portal link is sent through the center's number (`portal_link` in `api` mode); wa.me otherwise */
  protected readonly direct = computed(() => this.ctx.data.studentId != null && this.wa.mode({ key: this.waKey(), kind: 'portal_link' }) === 'api');
  protected readonly sending = signal(false);
  /** the API did not send it (PortalLoginLinkResponse.sent null): «فتح واتساب» carries the new link */
  protected readonly notSent = signal(false);

  constructor() {
    // a print card left behind (no afterprint) never reaches a later print
    inject(DestroyRef).onDestroy(() => removePrintCard(this.doc));
    if (this.direct()) void this.wa.texts();
  }

  /** A text of the `whatsapp` scope (loaded by WaSendService only while WhatsApp is available). */
  protected wt(key: string): string {
    return this.i18n.t(key);
  }

  /**
   * «إرسال عبر واتساب» through the center's number: a NEW link made with `send: true` (it ends the earlier unused ones,
   * so the QR and the text above follow it). Not sent (the kind went back to `link`, or Meta refused before accepting)
   * → «فتح واتساب» carries the new link's message, exactly the wa.me flow; a number that asked to stop: said, nothing
   * opened.
   */
  protected async sendDirect(): Promise<void> {
    const studentId = this.ctx.data.studentId;
    if (studentId == null || this.sending()) return;
    const phone = this.view().phone;
    this.sending.set(true);
    this.ctx.busy(true);
    try {
      const res = await firstValueFrom(this.api.createLink({ studentId, phone, send: true }));
      const next = loginLinkView(res, phone, this.doc.location.origin, this.app.displayName().ar);
      if (next) this.view.set(next);
      if (res.sent) {
        this.wa.track(this.waKey(), res.sent);
        this.notSent.set(false);
      } else {
        this.notSent.set(true);
      }
    } catch (e) {
      const code = (e as { error?: Partial<ApiError> } | null)?.error?.code;
      if (code !== 'wa_opted_out') this.notSent.set(true);
      this.toast.error(e);
    } finally {
      this.sending.set(false);
      this.ctx.busy(false);
    }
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
