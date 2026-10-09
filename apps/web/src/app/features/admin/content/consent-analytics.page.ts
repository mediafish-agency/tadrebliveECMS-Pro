import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiSegmented, TuiStatus, TuiSwitch, TuiTabs } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import {
  ADMIN_SETTABLE_SECRET_KEYS, AnalyticsSettingsSchema,
  type ConsentTextsGlobal, type L, type Lang, type PlatformSecretStatus, type PlatformSettings,
} from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { AppDatePipe, NumPipe } from '../../../core/i18n/pipes';
import { PageHeader } from '../../../core/ui/page-header';
import { BilingualText } from '../../../shared/site-editor/bilingual-text';
import { apiCode, httpStatus } from '../../../shared/site-editor/draft-saver';
import { CmsApi } from './cms-api';
import { CMS_TID } from './cms-tid';
import { missingMarks } from './global-editor.state';
import { GlobalFrame, injectCmsAccess, injectGlobalEditor } from './global-frame';
import { LabelFor } from '../../../shared/site-editor/label-for';

type Tab = 'consent' | 'analytics';
type Analytics = PlatformSettings['analytics'];

/** The consent banner's texts in the order the banner shows them (the API's limits: cms/globals-schema.ts). */
const CONSENT_FIELDS: readonly { key: Exclude<keyof ConsentTextsGlobal, 'version'>; max: number; kind: 'text' | 'textarea' }[] = [
  { key: 'title', max: 80, kind: 'text' }, { key: 'body', max: 600, kind: 'textarea' },
  { key: 'acceptAll', max: 40, kind: 'text' }, { key: 'rejectAll', max: 40, kind: 'text' }, { key: 'customize', max: 40, kind: 'text' }, { key: 'save', max: 40, kind: 'text' },
  { key: 'necessary', max: 80, kind: 'text' }, { key: 'analytics', max: 80, kind: 'text' }, { key: 'marketing', max: 80, kind: 'text' },
  { key: 'settingsLink', max: 80, kind: 'text' },
];

/** The analytics ids as typed: `G-…` upper-cased, the pixel's digits; empty = null. */
export function normalizeAnalytics(a: Analytics): Analytics {
  const ga4 = a.ga4Id?.trim().toUpperCase() || null;
  const pixel = a.pixelId?.replace(/\s/g, '') || null;
  return { ...a, ga4Id: ga4, pixelId: pixel, ga4Enabled: a.ga4Enabled && !!ga4, metaEnabled: a.metaEnabled && !!pixel };
}

/** Problems of the analytics ids (field keys), with the shared schema (platform-settings.ts). */
export function analyticsProblems(a: Analytics): string[] {
  const r = AnalyticsSettingsSchema.safeParse(normalizeAnalytics(a));
  return r.success ? [] : [...new Set(r.error.issues.map((i) => String(i.path[0] ?? '')))];
}

/**
 * /admin/content/consent-analytics «ملفات تعريف الارتباط والتحليلات»:
 *  - «نص الموافقة»: the cookie banner's texts (`consent_texts`, cms:edit) with its three equal choices; «طلب الموافقة
 *    من جديد» bumps the version so every visitor is asked again;
 *  - «التحليلات»: the public ids (GA4 measurement id, Meta pixel id) and their switches (`platform_settings.analytics`,
 *    settings:platform — the owner) and the write-only server keys (GA4 api secret, Meta CAPI token; secrets:manage):
 *    a key is typed, saved and never shown again, only whether it is set.
 */
@Component({
  selector: 'ecms-cms-consent-analytics-page',
  imports: [
    FormsModule, TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiError, TuiIcon, TuiInput, TuiLabel, LabelFor, TuiLoader, TuiSegmented, TuiStatus, TuiSwitch, TuiTabs,
    TuiTextfield, AppDatePipe, BilingualText, GlobalFrame, NumPipe, PageHeader,
  ],
  providers: [provideTranslocoScope('cms')],
  template: `
    <section class="page">
      <ecms-page-header [title]="'cms.consent.pageTitle' | transloco" [subtitle]="'cms.consent.pageSubtitle' | transloco" />
      <tui-tabs class="tabs" [activeItemIndex]="tabs.indexOf(tab())" (activeItemIndexChange)="tab.set(tabs[$event]!)">
        @for (t of tabs; track t) {
          <button tuiTab type="button" role="tab" [attr.aria-selected]="tab() === t" [id]="'ca-tab-' + t" aria-controls="ca-panel">{{ ('cms.consent.tab.' + t) | transloco }}</button>
        }
      </tui-tabs>
      <div id="ca-panel" role="tabpanel" [attr.aria-labelledby]="'ca-tab-' + tab()">
        @if (tab() === 'consent') {
          <ecms-global-frame [state]="$any(consent)" [section]="true" [readonly]="ro()" [title]="'cms.consent.bannerTitle' | transloco" [subtitle]="'cms.consent.bannerHint' | transloco">
            @if (consent.value(); as v) {
              <div class="layout">
                <div class="card stack">
                  <div class="version">
                    <span class="v-label">{{ 'cms.consent.version' | transloco }} <bdi dir="ltr" class="v-no">{{ v.version | num }}</bdi></span>
                    @if (!ro()) {
                      <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.rotate-ccw" (click)="askAgain(v)">{{ 'cms.consent.askAgain' | transloco }}</button>
                    }
                  </div>
                  <small class="field-hint">{{ 'cms.consent.versionHint' | transloco }}</small>
                  @for (f of fields; track f.key) {
                    <ecms-bilingual-text [kind]="f.kind" [label]="('cms.consent.f.' + f.key) | transloco" [value]="v[f.key]" [max]="f.max" [required]="true" [readonly]="ro()"
                                         [path]="f.key" [missing]="marks(consent.missing(), f.key)" (valueChange)="setText(v, f.key, $event)" />
                  }
                </div>
                <aside class="card preview">
                  <div class="pv-head">
                    <h2 class="sub">{{ 'cms.consent.preview' | transloco }}</h2>
                    <tui-segmented size="s" [activeItemIndex]="pvLang() === 'ar' ? 0 : 1" (activeItemIndexChange)="pvLang.set($event === 0 ? 'ar' : 'en')">
                      <button type="button">العربية</button><button type="button">English</button>
                    </tui-segmented>
                  </div>
                  <div class="banner" [attr.dir]="pvLang() === 'ar' ? 'rtl' : 'ltr'" [attr.lang]="pvLang()">
                    <p class="b-title">{{ v.title[pvLang()] || '—' }}</p>
                    <p class="b-body">{{ v.body[pvLang()] || '—' }}</p>
                    <div class="b-btns">
                      <span class="b-btn">{{ v.acceptAll[pvLang()] || '—' }}</span>
                      <span class="b-btn">{{ v.rejectAll[pvLang()] || '—' }}</span>
                      <span class="b-btn">{{ v.customize[pvLang()] || '—' }}</span>
                    </div>
                    <p class="b-note">{{ 'cms.consent.equalNote' | transloco }}</p>
                  </div>
                </aside>
              </div>
            }
          </ecms-global-frame>
        } @else {
          <div class="analytics">
            <section class="card stack">
              <header class="sec-head">
                <h2 class="sub">{{ 'cms.analytics.ids' | transloco }}</h2>
                @if (canSettings()) {
                  <button tuiButton type="button" appearance="accent" size="m" [loading]="savingIds()" [disabled]="!idsDirty() || !!idsProblems().length"
                          [attr.data-testid]="CMS_TID.analyticsSave" (click)="saveIds()">{{ 'common.save' | transloco }}</button>
                }
              </header>
              <p class="lead">{{ 'cms.analytics.idsHint' | transloco }}</p>
              @if (!canSettings()) {
                <p class="notice"><tui-icon icon="@tui.lock" /><span>{{ 'cms.analytics.ownerOnly' | transloco }}</span></p>
              } @else {
                <tui-loader [loading]="idsLoading()" [overlay]="true">
                  @if (ids(); as a) {
                    <div class="form-grid">
                      <div class="field">
                        <tui-textfield iconStart="@tui.chart-line" [invalid]="idsProblems().includes('ga4Id')">
                          <label tuiLabel>{{ 'cms.analytics.ga4Id' | transloco }}</label>
                          <input tuiInput dir="ltr" autocomplete="off" spellcheck="false" placeholder="G-XXXXXXXXXX" [ngModel]="a.ga4Id ?? ''"
                                 (ngModelChange)="patchIds({ ga4Id: $event || null })" data-testid="cms-field-ga4Id" />
                        </tui-textfield>
                        @if (idsProblems().includes('ga4Id')) { <tui-error [error]="'cms.analytics.ga4Invalid' | transloco" /> }
                        <label class="switch"><input tuiSwitch type="checkbox" [disabled]="!a.ga4Id" [ngModel]="a.ga4Enabled" (ngModelChange)="patchIds({ ga4Enabled: !!$event })" />
                          <span>{{ 'cms.analytics.ga4Enabled' | transloco }}</span></label>
                      </div>
                      <div class="field">
                        <tui-textfield iconStart="@tui.radar" [invalid]="idsProblems().includes('pixelId')">
                          <label tuiLabel>{{ 'cms.analytics.pixelId' | transloco }}</label>
                          <input tuiInput dir="ltr" inputmode="numeric" autocomplete="off" spellcheck="false" [ngModel]="a.pixelId ?? ''"
                                 (ngModelChange)="patchIds({ pixelId: $event || null })" data-testid="cms-field-pixelId" />
                        </tui-textfield>
                        @if (idsProblems().includes('pixelId')) { <tui-error [error]="'cms.analytics.pixelInvalid' | transloco" /> }
                        <label class="switch"><input tuiSwitch type="checkbox" [disabled]="!a.pixelId" [ngModel]="a.metaEnabled" (ngModelChange)="patchIds({ metaEnabled: !!$event })" />
                          <span>{{ 'cms.analytics.metaEnabled' | transloco }}</span></label>
                      </div>
                    </div>
                    <small class="field-hint">{{ 'cms.analytics.consentNote' | transloco }}</small>
                  } @else if (idsError()) {
                    <p class="notice bad"><tui-icon icon="@tui.cloud-off" /><span>{{ 'cms.analytics.loadError' | transloco }}</span></p>
                  }
                </tui-loader>
              }
            </section>

            <section class="card stack">
              <h2 class="sub">{{ 'cms.analytics.secrets' | transloco }}</h2>
              <p class="lead">{{ 'cms.analytics.secretsHint' | transloco }}</p>
              @if (!canSecrets()) {
                <p class="notice"><tui-icon icon="@tui.lock" /><span>{{ 'cms.analytics.ownerOnly' | transloco }}</span></p>
              } @else {
                @for (k of secretKeys; track k) {
                  <div class="secret">
                    <div class="s-head">
                      <span class="s-name">{{ ('cms.analytics.secret.' + secretKey(k)) | transloco }}</span>
                      @if (secretStatus(k); as st) {
                        @if (st.set) {
                          <span tuiBadge tuiStatus size="s" appearance="positive">{{ 'cms.analytics.secretSet' | transloco }}</span>
                          @if (st.updatedAt) { <small class="when">{{ st.updatedAt | appDate: 'datetime' }}</small> }
                        } @else {
                          <span tuiBadge tuiStatus size="s" appearance="neutral">{{ 'cms.analytics.secretUnset' | transloco }}</span>
                        }
                      }
                    </div>
                    <div class="s-row">
                      <tui-textfield class="grow">
                        <label tuiLabel>{{ (secretStatus(k)?.set ? 'cms.analytics.secretReplace' : 'cms.analytics.secretNew') | transloco }}</label>
                        <input tuiInput type="password" dir="ltr" autocomplete="new-password" spellcheck="false" [ngModel]="secretDraft()[k] ?? ''"
                               (ngModelChange)="setDraft(k, $event)" [attr.data-testid]="CMS_TID.secret(secretKey(k))" />
                      </tui-textfield>
                      <button tuiButton type="button" size="m" appearance="secondary" [loading]="savingSecret() === k" [disabled]="!secretOk(k) || savingSecret() !== null"
                              (click)="saveSecret(k)">{{ 'cms.analytics.secretSave' | transloco }}</button>
                    </div>
                    @if ((secretDraft()[k] ?? '').length && !secretOk(k)) { <tui-error [error]="'cms.analytics.secretInvalid' | transloco" /> }
                  </div>
                }
              }
            </section>
          </div>
        }
      </div>
    </section>
  `,
  styles: `
    .tabs { border-block-end: 1px solid var(--ecms-border); }
    .layout { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: var(--ecms-space-5); align-items: start; }
    @media (max-width: 1199.98px) { .layout { grid-template-columns: minmax(0, 1fr); } }
    .stack { display: flex; flex-direction: column; gap: var(--ecms-space-4); min-inline-size: 0; }
    .sub { margin: 0; font: var(--ecms-font-heading); }
    .lead { margin: calc(-1 * var(--ecms-space-2)) 0 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .version { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--ecms-space-2); }
    .v-label { font: var(--ecms-font-subheading); }
    .v-no { font-variant-numeric: tabular-nums; }
    .preview { position: sticky; inset-block-start: var(--ecms-space-4); display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .pv-head { display: flex; align-items: center; justify-content: space-between; gap: var(--ecms-space-2); }
    .banner { display: flex; flex-direction: column; gap: 8px; padding: var(--ecms-space-4); border-radius: var(--ecms-radius-m); background: var(--ecms-surface);
      box-shadow: var(--ecms-elevation-2); }
    .b-title { margin: 0; font: 600 15px/1.4 var(--ecms-font); }
    .b-body { margin: 0; font: var(--ecms-font-caption); color: var(--ecms-text-2); white-space: pre-line; }
    .b-btns { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
    .b-btn { display: grid; place-items: center; min-block-size: 32px; padding: 4px; border-radius: var(--ecms-radius-s); box-shadow: inset 0 0 0 1.5px var(--ecms-ink);
      font: 500 12px/1.3 var(--ecms-font); text-align: center; }
    .b-note { margin: 0; font: var(--ecms-font-caption); color: var(--ecms-text-3); }
    .analytics { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .sec-head { display: flex; align-items: center; justify-content: space-between; gap: var(--ecms-space-2); }
    .switch { display: flex; align-items: center; gap: var(--ecms-space-2); min-block-size: 36px; cursor: pointer; }
    .secret { display: flex; flex-direction: column; gap: var(--ecms-space-2); padding-block: var(--ecms-space-3); border-block-start: 1px solid var(--ecms-border); }
    .s-head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .s-name { font: var(--ecms-font-subheading); }
    .when { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .s-row { display: flex; align-items: center; gap: var(--ecms-space-2); }
    .grow { flex: 1; min-inline-size: 0; }
    @media (max-width: 599.98px) { .s-row { flex-direction: column; align-items: stretch; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CmsConsentAnalyticsPage {
  protected readonly CMS_TID = CMS_TID;
  private readonly api = inject(CmsApi);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(Toast);
  private readonly confirm = inject(ConfirmService);
  private readonly i18n = inject(I18nService);
  private readonly access = injectCmsAccess();
  protected readonly ro = computed(() => !this.access.edit());
  protected readonly tabs: readonly Tab[] = ['consent', 'analytics'];
  protected readonly tab = signal<Tab>('consent');
  protected readonly fields = CONSENT_FIELDS;
  protected readonly marks = missingMarks;
  protected readonly pvLang = signal<Lang>(this.i18n.lang());

  protected readonly consent = injectGlobalEditor('consent_texts');

  /* analytics ids (settings:platform) */
  protected readonly canSettings = computed(() => (this.auth.user(), this.auth.can('settings:platform')));
  protected readonly ids = signal<Analytics | null>(null);
  private readonly idsSaved = signal<Analytics | null>(null);
  private idsVersion = 0;
  protected readonly idsLoading = signal(false);
  protected readonly idsError = signal(false);
  protected readonly savingIds = signal(false);
  protected readonly idsDirty = computed(() => JSON.stringify(this.ids()) !== JSON.stringify(this.idsSaved()));
  protected readonly idsProblems = computed(() => (this.ids() ? analyticsProblems(this.ids()!) : []));

  /* write-only keys (secrets:manage) */
  protected readonly canSecrets = computed(() => (this.auth.user(), this.auth.can('secrets:manage')));
  protected readonly secretKeys = ADMIN_SETTABLE_SECRET_KEYS;
  private readonly statuses = signal<PlatformSecretStatus[]>([]);
  protected readonly secretDraft = signal<Record<string, string>>({});
  protected readonly savingSecret = signal<string | null>(null);

  constructor() {
    if (this.canSettings()) void this.loadIds();
    if (this.canSecrets()) void this.loadSecrets();
  }

  protected setText(v: ConsentTextsGlobal, key: (typeof CONSENT_FIELDS)[number]['key'], text: L): void {
    this.consent.set({ ...v, [key]: text });
  }

  protected setDraft(key: string, text: string): void {
    this.secretDraft.update((d) => ({ ...d, [key]: text }));
  }

  protected async askAgain(v: ConsentTextsGlobal): Promise<void> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('cms.consent.askAgainTitle'), message: this.i18n.t('cms.consent.askAgainMessage'), confirmText: this.i18n.t('cms.consent.askAgain'), icon: 'rotate-ccw',
    });
    if (ok) this.consent.set({ ...v, version: v.version + 1 });
  }

  private async loadIds(): Promise<void> {
    this.idsLoading.set(true);
    this.idsError.set(false);
    try {
      const dto = await firstValueFrom(this.api.setting('analytics'));
      this.idsVersion = dto.version;
      this.ids.set(dto.value);
      this.idsSaved.set(dto.value);
    } catch {
      this.idsError.set(true);
    } finally {
      this.idsLoading.set(false);
    }
  }

  protected patchIds(patch: Partial<Analytics>): void {
    const cur = this.ids();
    if (!cur) return;
    const next = { ...cur, ...patch };
    // an id removed switches its sending off
    if (!next.ga4Id) next.ga4Enabled = false;
    if (!next.pixelId) next.metaEnabled = false;
    this.ids.set(next);
  }

  protected async saveIds(): Promise<void> {
    const cur = this.ids();
    if (!cur || this.idsProblems().length) return;
    this.savingIds.set(true);
    try {
      const dto = await firstValueFrom(this.api.saveSetting('analytics', normalizeAnalytics(cur), this.idsVersion));
      this.idsVersion = dto.version;
      this.ids.set(dto.value);
      this.idsSaved.set(dto.value);
      this.toast.success(this.i18n.t('common.saved'));
    } catch (e) {
      if (httpStatus(e) === 409 || apiCode(e) === 'setting_stale') {
        this.toast.error(e, 'cms.save.staleMessage');
        await this.loadIds();
      } else this.toast.error(e);
    } finally {
      this.savingIds.set(false);
    }
  }

  private async loadSecrets(): Promise<void> {
    try {
      this.statuses.set(await firstValueFrom(this.api.secrets()));
    } catch {
      this.statuses.set([]);
    }
  }

  protected secretStatus(key: string): PlatformSecretStatus | null {
    return this.statuses().find((s) => s.key === key) ?? null;
  }

  /** an i18n-safe key for a secret name (`ga4.api_secret` has a dot) */
  protected secretKey(key: string): string {
    return key.replace(/[^a-z0-9]/g, '_');
  }

  /** the API's rule: 8+ printable ASCII characters, no spaces */
  protected secretOk(key: string): boolean {
    const v = (this.secretDraft()[key] ?? '').trim();
    return v.length >= 8 && v.length <= 4096 && /^[\x21-\x7e]+$/.test(v);
  }

  protected async saveSecret(key: string): Promise<void> {
    if (!this.secretOk(key)) return;
    const replacing = this.secretStatus(key)?.set;
    if (replacing) {
      const ok = await this.confirm.ask({ title: this.i18n.t('cms.analytics.replaceTitle'), message: this.i18n.t('cms.analytics.replaceMessage'), danger: true, icon: 'key-round' });
      if (!ok) return;
    }
    this.savingSecret.set(key);
    try {
      const st = await firstValueFrom(this.api.setSecret(key, (this.secretDraft()[key] ?? '').trim()));
      this.statuses.update((list) => [...list.filter((s) => s.key !== key), st]);
      this.secretDraft.update((d) => ({ ...d, [key]: '' }));
      this.toast.success(this.i18n.t('cms.analytics.secretSaved'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.savingSecret.set(null);
    }
  }
}
