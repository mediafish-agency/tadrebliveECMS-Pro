import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiInput, TuiLabel, TuiLink, TuiRadio, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSkeleton } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import {
  APP_WEB_TID, DESKTOP_PATHS, PC_LIMITS, PC_PROFILES, formatPcCode, type PcApprovalCreateRequest, type PcApprovalCreateResponse, type PcDeviceDto,
  type PcListResponse, type PcProfile,
} from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { AppDatePipe } from '../../../core/i18n/pipes';
import { CopyButton } from '../../../core/ui/copy-button';
import { SETTINGS_SCOPE } from './center-section.base';
import { SettingsSection } from './settings-section';

/**
 * OWNER: D1 (desktop release). Settings → «أجهزة الكمبيوتر» (center/extra-sections.ts `pcs`; pc:manage, never a teacher-limited
 * user): a one-time approval code for a named PC, the PCs with their last contact and version, revoking. The text says it
 * plainly: in D1 approval gates nothing online. The routes are DESKTOP_PATHS (modules/pcs on the API).
 */
@Component({
  selector: 'ecms-pcs-section',
  imports: [
    ReactiveFormsModule, RouterLink, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiInput, TuiLabel, TuiLink, TuiRadio, TuiSkeleton, TuiTextfield,
    AppDatePipe, CopyButton, SettingsSection,
  ],
  providers: [SETTINGS_SCOPE],
  template: `
    <ecms-settings-section icon="monitor" [title]="'settings.center.sections.pcs' | transloco" [hint]="'settings.center.hints.pcs' | transloco"
                           [savable]="false" [attr.data-testid]="TID.section">
      <p class="intro">{{ 'settings.center.pcs.intro' | transloco }}</p>
      <div class="notice" [attr.data-testid]="TID.notice"><tui-icon icon="@tui.info" /><span>{{ 'settings.center.pcs.notice' | transloco }}</span></div>

      <h3>{{ 'settings.center.pcs.newTitle' | transloco }}</h3>
      <form class="new" [formGroup]="form" (ngSubmit)="create()">
        <tui-textfield class="name">
          <label tuiLabel>{{ 'settings.center.pcs.name' | transloco }}</label>
          <input tuiInput formControlName="name" [maxlength]="LIMITS.nameMax" [placeholder]="'settings.center.pcs.namePlaceholder' | transloco" [attr.data-testid]="TID.name" />
        </tui-textfield>
        <fieldset class="profiles" [attr.data-testid]="TID.profile">
          <legend>{{ 'settings.center.pcs.profile' | transloco }}</legend>
          @for (p of PROFILES; track p) {
            <label class="profile"><input tuiRadio type="radio" formControlName="profile" [value]="p" /><span>{{ 'settings.center.pcs.' + p | transloco }}</span></label>
          }
        </fieldset>
        <button tuiButton type="submit" appearance="accent" size="m" iconStart="@tui.key-round" [disabled]="form.invalid" [loading]="creating()" [attr.data-testid]="TID.create">
          {{ 'settings.center.pcs.create' | transloco }}
        </button>
      </form>

      @if (fresh(); as c) {
        <div class="code-box" role="status" [attr.data-testid]="TID.code">
          <strong>{{ 'settings.center.pcs.codeTitle' | transloco: { name: c.name } }}</strong>
          <p class="code"><bdi dir="ltr">{{ pretty(c.code) }}</bdi><ecms-copy-button [value]="c.code" /></p>
          <p class="muted">{{ 'settings.center.pcs.codeHint' | transloco: { minutes: LIMITS.codeTtlMin } }}</p>
          <button tuiButton type="button" appearance="secondary" size="s" (click)="fresh.set(null)">{{ 'settings.center.pcs.done' | transloco }}</button>
        </div>
      }

      @if (data(); as d) {
        @if (d.approvals.length) {
          <h3>{{ 'settings.center.pcs.openCodes' | transloco }}</h3>
          <ul class="rows" role="list">
            @for (a of d.approvals; track a.id) {
              <li class="row" [attr.data-testid]="TID.approval">
                <span class="row-ico" aria-hidden="true"><tui-icon icon="@tui.key-round" /></span>
                <div class="row-text">
                  <strong><bdi>{{ a.name }}</bdi></strong>
                  <span>{{ 'settings.center.pcs.' + a.profile | transloco }} · {{ 'settings.center.pcs.until' | transloco: { time: (a.expiresAt | appDate: 'datetime') } }}</span>
                </div>
                <button tuiButton type="button" appearance="flat" size="s" [disabled]="busy() !== null" (click)="cancel(a.id)" [attr.data-testid]="TID.cancel">{{ 'settings.center.pcs.cancelCode' | transloco }}</button>
              </li>
            }
          </ul>
        }

        <h3>{{ 'settings.center.pcs.pcsTitle' | transloco }}</h3>
        @if (!d.devices.length) {
          <p class="muted" [attr.data-testid]="TID.empty">
            {{ 'settings.center.pcs.empty' | transloco }}
            <a tuiLink routerLink="/download">{{ 'settings.center.pcs.download' | transloco }}</a>
          </p>
        } @else {
          <ul class="rows" role="list">
            @for (p of d.devices; track p.id) {
              <li class="row" [class.off]="p.revokedAt" [attr.data-testid]="TID.row" [attr.data-device-no]="p.deviceNo">
                <span class="row-ico" aria-hidden="true"><tui-icon icon="@tui.monitor" /></span>
                <div class="row-text">
                  <strong><bdi>{{ p.name }}</bdi></strong>
                  <span>{{ 'settings.center.pcs.deviceNo' | transloco: { no: p.deviceNo } }} · {{ 'settings.center.pcs.' + p.profile | transloco }}
                    @if (p.appVersion) { · {{ 'settings.center.pcs.version' | transloco }} <bdi dir="ltr" class="num">{{ p.appVersion }}</bdi> }
                  </span>
                  @if (p.revokedAt) {
                    <span class="revoked">{{ 'settings.center.pcs.revoked' | transloco }} · <bdi>{{ p.revokedAt | appDate: 'datetime' }}</bdi></span>
                  } @else {
                    <span>{{ 'settings.center.pcs.lastContact' | transloco }}:
                      @if (p.lastSeenAt) { <bdi>{{ p.lastSeenAt | appDate: 'datetime' }}</bdi> } @else { {{ 'settings.center.pcs.never' | transloco }} }
                    </span>
                  }
                </div>
                @if (!p.revokedAt) {
                  <button tuiButton type="button" appearance="secondary-destructive" size="s" [loading]="busy() === p.id" [disabled]="busy() !== null" (click)="revoke(p)" [attr.data-testid]="TID.revoke">
                    {{ 'settings.center.pcs.revoke' | transloco }}
                  </button>
                }
              </li>
            }
          </ul>
        }
      } @else {
        <div class="rows" aria-busy="true">
          @for (i of [0, 1]; track i) { <span class="sk" [tuiSkeleton]="true"></span> }
        </div>
      }
    </ecms-settings-section>
  `,
  styles: `
    .intro { margin: 0 0 var(--ecms-space-3); color: var(--ecms-text-2); line-height: 1.7; }
    .notice { display: flex; gap: var(--ecms-space-2); align-items: flex-start; padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface-2); line-height: 1.7; tui-icon { flex: none; font-size: 18px; color: var(--ecms-text-2); } }
    h3 { margin: var(--ecms-space-5) 0 var(--ecms-space-3); font: var(--ecms-font-heading); }
    .new { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--ecms-space-4); }
    .name { flex: 1 1 16rem; min-inline-size: 0; }
    .profiles { border: 0; margin: 0; padding: 0; display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-4); min-block-size: 44px; }
    legend { padding: 0; margin-block-end: var(--ecms-space-1); font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .profile { display: inline-flex; align-items: center; gap: var(--ecms-space-2); min-block-size: 32px; cursor: pointer; }
    .code-box { display: flex; flex-direction: column; align-items: flex-start; gap: var(--ecms-space-2); margin-block-start: var(--ecms-space-4);
      padding: var(--ecms-space-4); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-l); }
    .code { display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0; font-size: 28px; font-weight: 600; letter-spacing: .08em; font-variant-numeric: tabular-nums; }
    .muted { margin: 0; color: var(--ecms-text-2); font-size: 13px; line-height: 1.6; }
    .rows { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3); padding-block: var(--ecms-space-3); border-block-end: 1px solid var(--ecms-border); }
    .row:last-child { border-block-end: 0; }
    .row.off .row-ico { background: transparent; box-shadow: inset 0 0 0 1px var(--ecms-border); }
    .row-ico { display: grid; place-items: center; flex: none; inline-size: 36px; block-size: 36px; border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface-2); color: var(--ecms-text-2); tui-icon { font-size: 18px; } }
    .row-text { flex: 1 1 14rem; display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; line-height: 1.6; overflow-wrap: anywhere;
      span { color: var(--ecms-text-2); font-size: 13px; } }
    .row-text .revoked { font-weight: 600; }
    .sk { display: block; block-size: 56px; margin-block-end: var(--ecms-space-2); border-radius: var(--ecms-radius-m); }
    @media (max-width: 599.98px) {
      .new button { inline-size: 100%; }
      .row button { inline-size: 100%; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcsSection {
  protected readonly TID = APP_WEB_TID.centerPcs;
  protected readonly LIMITS = PC_LIMITS;
  protected readonly PROFILES = PC_PROFILES;
  protected readonly pretty = formatPcCode;
  private http = inject(HttpClient);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);

  protected readonly data = signal<PcListResponse | null>(null);
  protected readonly fresh = signal<PcApprovalCreateResponse | null>(null);
  protected readonly creating = signal(false);
  protected readonly busy = signal<number | null>(null);
  protected readonly form = new FormGroup({
    name: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(PC_LIMITS.nameMax), Validators.pattern(/\S/)] }),
    profile: new FormControl<PcProfile>('reception', { nonNullable: true }),
  });

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      this.data.set(await firstValueFrom(this.http.get<PcListResponse>(DESKTOP_PATHS.pcs)));
    } catch (e) {
      this.toast.error(e);
    }
  }

  protected async create(): Promise<void> {
    if (this.form.invalid || this.creating()) return;
    this.creating.set(true);
    try {
      const body: PcApprovalCreateRequest = { name: this.form.getRawValue().name.trim(), profile: this.form.getRawValue().profile };
      this.fresh.set(await firstValueFrom(this.http.post<PcApprovalCreateResponse>(DESKTOP_PATHS.pcApprovals, body)));
      this.form.controls.name.reset('');
      await this.load();
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.creating.set(false);
    }
  }

  protected async cancel(id: number): Promise<void> {
    this.busy.set(id);
    try {
      await firstValueFrom(this.http.delete(DESKTOP_PATHS.pcApproval(id)));
      if (this.fresh()?.id === id) this.fresh.set(null);
      await this.load();
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(null);
    }
  }

  protected async revoke(p: PcDeviceDto): Promise<void> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('settings.center.pcs.revokeTitle', { name: p.name }),
      message: this.i18n.t('settings.center.pcs.revokeText'),
      confirmText: this.i18n.t('settings.center.pcs.revoke'),
      danger: true,
    });
    if (!ok) return;
    this.busy.set(p.id);
    try {
      await firstValueFrom(this.http.post<PcDeviceDto>(DESKTOP_PATHS.pcRevoke(p.id), {}));
      this.toast.success(this.i18n.t('settings.center.pcs.revokeOk'));
      await this.load();
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(null);
    }
  }
}
