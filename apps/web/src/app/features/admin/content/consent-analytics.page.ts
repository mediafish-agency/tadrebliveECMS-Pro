import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiSegmented, TuiStatus, TuiSwitch, TuiTabs } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import {
  AnalyticsSettingsSchema, TID,
  type ConsentTextsGlobal, type L, type Lang, type PlatformSecretKey, type PlatformSecretStatus, type PlatformSettings,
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

/** The analytics ids as typed: `G-…` / `AW-…` / TikTok's id / the test codes upper-cased, the pixel's digits; empty = null. */
export function normalizeAnalytics(a: Analytics): Analytics {
  const up = (v: string | null | undefined) => v?.trim().toUpperCase() || null;
  const ga4 = up(a.ga4Id);
  const pixel = a.pixelId?.replace(/\s/g, '') || null;
  const tiktok = up(a.tiktokPixelId);
  const gads = up(a.gadsId);
  return {
    ...a, ga4Id: ga4, pixelId: pixel, tiktokPixelId: tiktok, gadsId: gads,
    ga4Enabled: a.ga4Enabled && !!ga4, metaEnabled: a.metaEnabled && !!pixel, tiktokEnabled: a.tiktokEnabled && !!tiktok, gadsEnabled: a.gadsEnabled && !!gads,
    testCodes: { meta: up(a.testCodes?.meta), tiktok: up(a.testCodes?.tiktok) },
  };
}

/** Problems of the analytics ids (field keys: `ga4Id`, `testCodes.meta` …), with the shared schema (platform-settings.ts). */
export function analyticsProblems(a: Analytics): string[] {
  const r = AnalyticsSettingsSchema.safeParse(normalizeAnalytics(a));
  return r.success ? [] : [...new Set(r.error.issues.map((i) => i.path.map(String).join('.')))];
}

type IdKey = 'ga4Id' | 'gadsId' | 'pixelId' | 'tiktokPixelId';
type SwitchKey = 'ga4Enabled' | 'gadsEnabled' | 'metaEnabled' | 'tiktokEnabled';
/** One vendor's section: its public id and switch, its write-only server key and its test code (none for Google). */
export interface VendorSection {
  key: 'ga4' | 'gads' | 'meta' | 'tiktok';
  icon: string;
  id: IdKey;
  enabled: SwitchKey;
  placeholder: string;
  inputmode: 'text' | 'numeric';
  secret: PlatformSecretKey | null;
  testCode: 'meta' | 'tiktok' | null;
}
export const VENDOR_SECTIONS: readonly VendorSection[] = [
  { key: 'ga4', icon: '@tui.chart-line', id: 'ga4Id', enabled: 'ga4Enabled', placeholder: 'G-XXXXXXXXXX', inputmode: 'text', secret: 'ga4.api_secret', testCode: null },
  { key: 'gads', icon: '@tui.megaphone', id: 'gadsId', enabled: 'gadsEnabled', placeholder: 'AW-123456789', inputmode: 'text', secret: null, testCode: null },
  { key: 'meta', icon: '@tui.radar', id: 'pixelId', enabled: 'metaEnabled', placeholder: '1234567890123456', inputmode: 'numeric', secret: 'meta.capi_token', testCode: 'meta' },
  { key: 'tiktok', icon: '@tui.music', id: 'tiktokPixelId', enabled: 'tiktokEnabled', placeholder: 'CXXXXXXXXXXXXXXXXXXX', inputmode: 'text', secret: 'tiktok.events_token', testCode: 'tiktok' },
];

/**
 * /admin/content/consent-analytics «ملفات تعريف الارتباط والتحليلات»:
 *  - «نص الموافقة»: the cookie banner's texts (`consent_texts`, cms:edit) with its three equal choices; «طلب الموافقة
 *    من جديد» bumps the version so every visitor is asked again;
 *  - «التحليلات» (Phase 7, P7-B: docs/PHASE7-PLAN.md §B.6): the red-outlined master switch «تحميل أدوات الإعلانات في
 *    المتصفح» (`analytics.browserTags`, saved at once after a confirmation — the containment switch), then one section
 *    per vendor — GA4, Google Ads, Meta, TikTok — with its public id and switch (`platform_settings.analytics`,
 *    settings:platform — the owner), its write-only server key (GA4 api secret, Meta CAPI token, TikTok Events API
 *    token; secrets:manage: typed, saved and never shown again, only whether it is set), its test code (Meta, TikTok)
 *    and its setup checklist; and the note that the browser tags run on the marketing pages only.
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
      <tui-tabs class="tabs" role="tablist" [activeItemIndex]="tabs.indexOf(tab())" (activeItemIndexChange)="tab.set(tabs[$event]!)">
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
            @if (!canSettings()) {
              <p class="notice"><tui-icon icon="@tui.lock" /><span>{{ 'cms.analytics.ownerOnly' | transloco }}</span></p>
            } @else if (idsError()) {
              <p class="notice bad"><tui-icon icon="@tui.cloud-off" /><span>{{ 'cms.analytics.loadError' | transloco }}</span></p>
            }
            @if (canSettings() && ids(); as a) {
              <section class="card stack master" [attr.data-on]="savedTags()">
                <header class="sec-head">
                  <h2 class="sub">{{ 'cms.analytics.master.title' | transloco }}</h2>
                  <span tuiBadge tuiStatus size="s" [appearance]="savedTags() ? 'warning' : 'neutral'">{{ (savedTags() ? 'cms.analytics.master.on' : 'cms.analytics.master.off') | transloco }}</span>
                </header>
                <p class="lead">{{ 'cms.analytics.master.hint' | transloco }}</p>
                <label class="switch"><input tuiSwitch type="checkbox" [ngModel]="savedTags()" [disabled]="savingTags()" (ngModelChange)="toggleTags(!!$event)" data-testid="cms-field-browserTags" />
                  <span>{{ 'cms.analytics.master.label' | transloco }}</span></label>
                <ul class="pre">
                  <li>{{ 'cms.analytics.master.pre1' | transloco }}</li>
                  <li>{{ 'cms.analytics.master.pre2' | transloco }}</li>
                </ul>
              </section>

              <section class="card stack">
                <header class="sec-head">
                  <h2 class="sub">{{ 'cms.analytics.ids' | transloco }}</h2>
                  <button tuiButton type="button" appearance="accent" size="m" [loading]="savingIds()" [disabled]="!idsDirty() || !!idsProblems().length"
                          [attr.data-testid]="CMS_TID.analyticsSave" (click)="saveIds()">{{ 'common.save' | transloco }}</button>
                </header>
                <p class="lead">{{ 'cms.analytics.idsHint' | transloco }}</p>
                <p class="notice"><tui-icon icon="@tui.shield-check" /><span>{{ 'cms.analytics.marketingOnly' | transloco }}</span></p>
                <tui-loader [loading]="idsLoading()" [overlay]="true">
                  <div class="vendors">
                    @for (v of vendors; track v.key) {
                      <section class="vendor" [attr.aria-labelledby]="'v-' + v.key">
                        <h3 class="v-title" [id]="'v-' + v.key"><tui-icon [icon]="v.icon" />{{ ('cms.analytics.vendor.' + v.key + '.title') | transloco }}</h3>
                        <p class="v-hint">{{ ('cms.analytics.vendor.' + v.key + '.hint') | transloco }}</p>
                        <div class="field">
                          <tui-textfield [invalid]="idsProblems().includes(v.id)">
                            <label tuiLabel>{{ ('cms.analytics.vendor.' + v.key + '.id') | transloco }}</label>
                            <input tuiInput dir="ltr" [attr.inputmode]="v.inputmode" autocomplete="off" spellcheck="false" [placeholder]="v.placeholder" [ngModel]="a[v.id] ?? ''"
                                   (ngModelChange)="patchId(v, $event)" [attr.data-testid]="'cms-field-' + v.id" />
                          </tui-textfield>
                          @if (idsProblems().includes(v.id)) { <tui-error [error]="('cms.analytics.vendor.' + v.key + '.invalid') | transloco" /> }
                          <label class="switch"><input tuiSwitch type="checkbox" [disabled]="!a[v.id]" [ngModel]="a[v.enabled]" (ngModelChange)="patchIds(enabledPatch(v, !!$event))"
                                                       [attr.data-testid]="'cms-field-' + v.enabled" />
                            <span>{{ ('cms.analytics.vendor.' + v.key + '.enabled') | transloco }}</span></label>
                        </div>
                        @if (v.testCode; as tc) {
                          <div class="field">
                            <tui-textfield [invalid]="idsProblems().includes('testCodes.' + tc)">
                              <label tuiLabel>{{ 'cms.analytics.testCode' | transloco }}</label>
                              <input tuiInput dir="ltr" autocomplete="off" spellcheck="false" placeholder="TEST12345" [ngModel]="a.testCodes[tc] ?? ''"
                                     (ngModelChange)="patchTestCode(tc, $event)" [attr.data-testid]="'cms-field-testCode-' + tc" />
                            </tui-textfield>
                            @if (idsProblems().includes('testCodes.' + tc)) { <tui-error [error]="'cms.analytics.testCodeInvalid' | transloco" /> }
                            <small class="field-hint">{{ 'cms.analytics.testCodeHint' | transloco }}</small>
                          </div>
                        }
                        @if (v.secret; as k) {
                          <div class="secret">
                            <div class="s-head">
                              <span class="s-name">{{ ('cms.analytics.secret.' + secretKey(k)) | transloco }}</span>
                              @if (!canSecrets()) {
                                <span tuiBadge tuiStatus size="s" appearance="neutral"><tui-icon icon="@tui.lock" />{{ 'cms.analytics.ownerOnly' | transloco }}</span>
                              } @else if (secretStatus(k); as st) {
                                @if (st.set) {
                                  <span tuiBadge tuiStatus size="s" appearance="positive">{{ 'cms.analytics.secretSet' | transloco }}</span>
                                  @if (st.updatedAt) { <small class="when">{{ st.updatedAt | appDate: 'datetime' }}</small> }
                                } @else {
                                  <span tuiBadge tuiStatus size="s" appearance="neutral">{{ 'cms.analytics.secretUnset' | transloco }}</span>
                                }
                              }
                            </div>
                            @if (canSecrets()) {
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
                            }
                          </div>
                        }
                        <details class="checklist">
                          <summary>{{ 'cms.analytics.checklist' | transloco }}</summary>
                          <ol>
                            @for (n of checklistSteps(v.key); track n) { <li>{{ ('cms.analytics.vendor.' + v.key + '.step' + n) | transloco }}</li> }
                          </ol>
                        </details>
                      </section>
                    }
                  </div>
                </tui-loader>
                <small class="field-hint">{{ 'cms.analytics.consentNote' | transloco }}</small>
              </section>
            }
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
    .master { box-shadow: inset 0 0 0 2px var(--ecms-bad); }
    .pre { margin: 0; padding-inline-start: var(--ecms-space-5); color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .vendors { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr)); gap: var(--ecms-space-4); }
    .vendor { display: flex; flex-direction: column; gap: var(--ecms-space-3); padding: var(--ecms-space-4); border-radius: var(--ecms-radius-m);
      box-shadow: inset 0 0 0 1px var(--ecms-border); min-inline-size: 0; }
    .v-title { display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0; font: var(--ecms-font-subheading); }
    .v-hint { margin: calc(-1 * var(--ecms-space-2)) 0 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .field { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .checklist summary { cursor: pointer; min-block-size: 32px; display: flex; align-items: center; font: var(--ecms-font-caption); font-weight: 600; }
    .checklist ol { margin: var(--ecms-space-2) 0 0; padding-inline-start: var(--ecms-space-5); display: flex; flex-direction: column; gap: 4px;
      color: var(--ecms-text-2); font: var(--ecms-font-caption); }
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
  protected readonly CMS_TID = TID.cms;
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

  protected readonly vendors = VENDOR_SECTIONS;
  /** the master switch as SAVED (it is saved on its own, at once) */
  protected readonly savedTags = computed(() => !!this.idsSaved()?.browserTags);
  protected readonly savingTags = signal(false);

  /* write-only keys (secrets:manage) */
  protected readonly canSecrets = computed(() => (this.auth.user(), this.auth.can('secrets:manage')));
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
    for (const v of VENDOR_SECTIONS) if (!next[v.id]) next[v.enabled] = false;
    this.ids.set(next);
  }

  protected patchId(v: VendorSection, value: string): void {
    this.patchIds({ [v.id]: value || null } as Partial<Analytics>);
  }

  protected enabledPatch(v: VendorSection, on: boolean): Partial<Analytics> {
    return { [v.enabled]: on } as Partial<Analytics>;
  }

  protected patchTestCode(which: 'meta' | 'tiktok', value: string): void {
    const cur = this.ids();
    if (cur) this.patchIds({ testCodes: { ...cur.testCodes, [which]: value || null } });
  }

  /** the numbered steps of a vendor's checklist (cms.analytics.vendor.<key>.step<n>) */
  protected checklistSteps(key: VendorSection['key']): number[] {
    return Array.from({ length: key === 'gads' ? 3 : 4 }, (_, i) => i + 1);
  }

  /**
   * The master switch «تحميل أدوات الإعلانات في المتصفح»: confirmed, then saved at once on the SAVED values (an unsaved
   * id edit stays a draft) — the containment switch must not wait for a form.
   */
  protected async toggleTags(on: boolean): Promise<void> {
    const saved = this.idsSaved();
    if (!saved || on === saved.browserTags) return;
    const ok = await this.confirm.ask(on
      ? {
        title: this.i18n.t('cms.analytics.master.confirmOnTitle'), message: this.i18n.t('cms.analytics.master.confirmOnMessage'),
        confirmText: this.i18n.t('cms.analytics.master.confirmOnButton'), danger: true, icon: 'triangle-alert',
      }
      : {
        title: this.i18n.t('cms.analytics.master.confirmOffTitle'), message: this.i18n.t('cms.analytics.master.confirmOffMessage'),
        confirmText: this.i18n.t('cms.analytics.master.confirmOffButton'), icon: 'shield-check',
      });
    if (!ok) {
      // the switch shows the saved value again
      this.idsSaved.set({ ...saved });
      return;
    }
    this.savingTags.set(true);
    try {
      const dto = await firstValueFrom(this.api.saveSetting('analytics', { ...saved, browserTags: on }, this.idsVersion));
      this.idsVersion = dto.version;
      const draft = this.ids();
      this.idsSaved.set(dto.value);
      this.ids.set(draft ? { ...draft, browserTags: dto.value.browserTags } : dto.value);
      this.toast.success(this.i18n.t(on ? 'cms.analytics.master.savedOn' : 'cms.analytics.master.savedOff'));
    } catch (e) {
      this.idsSaved.set({ ...saved });
      if (httpStatus(e) === 409 || apiCode(e) === 'setting_stale') {
        this.toast.error(e, 'cms.save.staleMessage');
        await this.loadIds();
      } else this.toast.error(e);
    } finally {
      this.savingTags.set(false);
    }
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
