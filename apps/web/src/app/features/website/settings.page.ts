import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSwitch } from '@taiga-ui/kit';
import { CENTER_SEO_LIMITS, DEFAULT_CENTER_SITE_TEXTS, POWERED_BY_TEXT, TID, type CenterSiteSocial, type SiteLink, type VerificationMetaName } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { withPortalLogin } from '../portal-admin/site-header';
import { BilingualText } from '../../shared/site-editor/bilingual-text';
import { LinkField } from '../../shared/site-editor/link-picker';
import { MediaField } from '../../shared/site-editor/media-field';
import { MediaStore } from '../../shared/site-editor/media-store';
import { platformUrl } from '../../core/context/host-guards';
import { HoursEditor } from './hours-editor';
import {
  VERIFICATION_FIELDS, langsWith, mapFrom, orNull, parsePhones, settingsForm, settingsPatch, settingsProblems, withVerification, type SettingsForm,
} from './settings-model';
import { websiteAccess } from './website-access';
import { StaleNotice } from './website-ui';
import { WebsiteStore } from './website.store';

const SOCIAL_KEYS: readonly (keyof CenterSiteSocial)[] = ['facebook', 'instagram', 'youtube', 'tiktok', 'x'];
/** SEO-B: help article 49 «ظهور موقع مركزك في جوجل» (the platform's help center) */
export const SEO_HELP_PATH = '/help/website/center-website-google';

/**
 * «الإعدادات» of the website (docs/SAAS-DESIGN.md §6): English on / off, fees (hidden by default) and seats on the
 * course cards, the automatic publishing of active groups, «Powered by tadreb.live», «دخول المركز», «بوابة أولياء
 * الأمور» (Phase 4: once the portal is available to the center) and the header button, the contact details the contact block and the footer show, the social links, the SEO defaults, the 404 and
 * 503 texts, and where the main address (the canonical domain) is chosen. One save for the screen (If-Match).
 */
@Component({
  selector: 'ecms-website-settings',
  imports: [
    FormsModule, RouterLink, TranslocoPipe, TuiButton, TuiButtonLoading, TuiError, TuiIcon, TuiInput, TuiLabel, TuiSwitch, TuiTextfield, BilingualText, LinkField, MediaField,
    StaleNotice, HoursEditor,
  ],
  providers: [MediaStore],
  template: `
    <ecms-website-stale />
    @if (f(); as f) {
      <section class="card" [attr.data-testid]="TID.website.area('settings-show')">
        <header class="section-header">
          <span class="section-icon"><tui-icon icon="@tui.sliders-horizontal" /></span>
          <div class="heads"><h2>{{ 'website.settings.showTitle' | transloco }}</h2><div class="hint">{{ 'website.settings.showHint' | transloco }}</div></div>
        </header>
        <div class="switches">
          @if (!canPublish() && !ro()) { <p class="perm">{{ 'website.settings.needsPublish' | transloco }}</p> }
          <label class="switch"><input tuiSwitch type="checkbox" [disabled]="ro()" [ngModel]="f.langs.includes('en')" (ngModelChange)="set({ langs: langsWith(!!$event) })"
                 [attr.data-testid]="TID.website.english" />
            <span class="sw-text">{{ 'website.settings.english' | transloco }}<small>{{ 'website.settings.englishHint' | transloco }}</small></span></label>
          <label class="switch"><input tuiSwitch type="checkbox" [disabled]="ro() || !canPublish()" [ngModel]="f.showFees" (ngModelChange)="set({ showFees: !!$event })"
                 [attr.data-testid]="TID.website.showFees" />
            <span class="sw-text">{{ 'website.settings.showFees' | transloco }}<small>{{ 'website.settings.showFeesHint' | transloco }}</small></span></label>
          <label class="switch"><input tuiSwitch type="checkbox" [disabled]="ro() || !canPublish()" [ngModel]="f.showSeats" (ngModelChange)="set({ showSeats: !!$event })"
                 [attr.data-testid]="TID.website.showSeats" />
            <span class="sw-text">{{ 'website.settings.showSeats' | transloco }}<small>{{ 'website.settings.showSeatsHint' | transloco }}</small></span></label>
          <label class="switch"><input tuiSwitch type="checkbox" [disabled]="ro() || !canPublish()" [ngModel]="f.autoPublishGroups" (ngModelChange)="set({ autoPublishGroups: !!$event })"
                 [attr.data-testid]="TID.website.autoPublish" />
            <span class="sw-text">{{ 'website.settings.autoPublish' | transloco }}<small>{{ 'website.settings.autoPublishHint' | transloco }}</small></span></label>
          <label class="switch"><input tuiSwitch type="checkbox" [disabled]="ro()" [ngModel]="f.header.staffLogin" (ngModelChange)="set({ header: { ...f.header, staffLogin: !!$event } })"
                 [attr.data-testid]="TID.website.settingsField('staffLogin')" />
            <span class="sw-text">{{ 'website.settings.staffLogin' | transloco }}<small>{{ 'website.settings.staffLoginHint' | transloco }}</small></span></label>
          @if (portalAvailable()) {
            <!-- Phase 4: «بوابة أولياء الأمور» in the header (drawn on the site only while the portal is switched on) -->
            <label class="switch"><input tuiSwitch type="checkbox" [disabled]="ro()" [ngModel]="f.header.portalLogin === true" (ngModelChange)="setPortalLogin(!!$event)"
                   [attr.data-testid]="TID.website.settingsField('portalLogin')" />
              <span class="sw-text">{{ 'website.settings.portalLogin' | transloco }}<small>{{ (portalEnabled() ? 'website.settings.portalLoginHint' : 'website.settings.portalLoginOff') | transloco }}</small></span></label>
          }
          <label class="switch"><input tuiSwitch type="checkbox" [disabled]="ro()" [ngModel]="f.poweredBy" (ngModelChange)="set({ poweredBy: !!$event })"
                 [attr.data-testid]="TID.website.settingsField('poweredBy')" />
            <span class="sw-text"><span>{{ 'website.settings.poweredBy' | transloco }} «<bdi dir="ltr" class="brand">{{ poweredByText }}</bdi>»</span>
              <small>{{ 'website.settings.poweredByHint' | transloco }}</small></span></label>
        </div>
        <ecms-link-field class="cta" [label]="'website.settings.headerCta' | transloco" [value]="f.header.cta" [readonly]="ro()" path="settings.cta"
                         [hint]="'website.settings.headerCtaHint' | transloco" [testId]="TID.website.settingsField('cta')" (valueChange)="setCta($event)" />
      </section>

      <section class="card" [attr.data-testid]="TID.website.area('settings-contact')">
        <header class="section-header">
          <span class="section-icon"><tui-icon icon="@tui.phone" /></span>
          <div class="heads"><h2>{{ 'website.settings.contactTitle' | transloco }}</h2><div class="hint">{{ 'website.settings.contactHint' | transloco }}</div></div>
        </header>
        <div class="fields">
          <ecms-bilingual-text class="wide" kind="textarea" [label]="'website.settings.address' | transloco" [value]="f.contact.address" [max]="300" [readonly]="ro()"
                               path="settings.address" [testId]="TID.website.settingsField('address')" (valueChange)="contact({ address: $event })" />
          <!-- SEO-B: the city / district (JSON-LD addressLocality; the governorate comes from the center's settings) -->
          <ecms-bilingual-text class="wide" [label]="'website.settings.city' | transloco" [value]="f.contact.city ?? emptyL" [max]="cityMax" [readonly]="ro()"
                               path="settings.city" [hint]="'website.settings.cityHint' | transloco" [testId]="TID.website.settingsField('city')"
                               (valueChange)="contact({ city: $event })" />
          <div class="field">
            <tui-textfield [invalid]="has('phones')">
              <label tuiLabel>{{ 'website.settings.phones' | transloco }}</label>
              <input tuiInput dir="ltr" inputmode="tel" autocomplete="off" [readOnly]="ro()" [ngModel]="phonesText()" (ngModelChange)="setPhones($event)"
                     [attr.data-testid]="TID.website.settingsField('phones')" />
            </tui-textfield>
            @if (has('phones')) { <tui-error [error]="'website.settings.phonesInvalid' | transloco" /> } @else { <small class="field-hint">{{ 'website.settings.phonesHint' | transloco }}</small> }
          </div>
          <div class="field">
            <tui-textfield [invalid]="has('whatsapp')">
              <label tuiLabel>{{ 'website.settings.whatsapp' | transloco }}</label>
              <input tuiInput dir="ltr" inputmode="tel" autocomplete="off" [readOnly]="ro()" [ngModel]="f.contact.whatsapp ?? ''" (ngModelChange)="contact({ whatsapp: orNull($event) })"
                     [attr.data-testid]="TID.website.settingsField('whatsapp')" />
            </tui-textfield>
            @if (has('whatsapp')) { <tui-error [error]="'website.settings.whatsappInvalid' | transloco" /> }
          </div>
          <div class="field">
            <tui-textfield [invalid]="has('email')">
              <label tuiLabel>{{ 'website.settings.email' | transloco }}</label>
              <input tuiInput dir="ltr" inputmode="email" autocomplete="off" [readOnly]="ro()" [ngModel]="f.contact.email ?? ''" (ngModelChange)="contact({ email: orNull($event) })"
                     [attr.data-testid]="TID.website.settingsField('email')" />
            </tui-textfield>
            @if (has('email')) { <tui-error [error]="'website.settings.emailInvalid' | transloco" /> }
          </div>
          <div class="field">
            <tui-textfield iconStart="@tui.map-pin" [invalid]="has('map')">
              <label tuiLabel>{{ 'website.settings.map' | transloco }}</label>
              <input tuiInput dir="ltr" inputmode="url" autocomplete="off" [readOnly]="ro()" [ngModel]="f.contact.map?.url ?? ''" (ngModelChange)="contact({ map: mapFrom($event, f.contact.map) })"
                     [attr.data-testid]="TID.website.settingsField('map')" />
            </tui-textfield>
            @if (has('map')) { <tui-error [error]="'website.settings.httpsInvalid' | transloco" /> } @else { <small class="field-hint">{{ 'website.settings.mapHint' | transloco }}</small> }
          </div>
          <ecms-bilingual-text class="wide" [label]="'website.settings.hours' | transloco" [value]="f.contact.hours" [max]="200" [readonly]="ro()" path="settings.hours"
                               [hint]="'website.settings.hoursHint' | transloco" [testId]="TID.website.settingsField('hours')" (valueChange)="contact({ hours: $event })" />
          <ecms-hours-editor class="wide" [value]="f.contact.openingHours ?? []" [readonly]="ro()" [invalid]="has('hours')" (valueChange)="contact({ openingHours: $event })" />
        </div>
      </section>

      <section class="card">
        <header class="section-header">
          <span class="section-icon"><tui-icon icon="@tui.share-2" /></span>
          <div class="heads"><h2>{{ 'website.settings.socialTitle' | transloco }}</h2><div class="hint">{{ 'website.settings.socialHint' | transloco }}</div></div>
        </header>
        <div class="fields">
          @for (k of socialKeys; track k) {
            <div class="field">
              <tui-textfield [invalid]="has('social.' + k)">
                <label tuiLabel>{{ ('website.settings.social.' + k) | transloco }}</label>
                <input tuiInput dir="ltr" inputmode="url" autocomplete="off" [readOnly]="ro()" [ngModel]="f.social[k] ?? ''" (ngModelChange)="social(k, $event)"
                       [attr.data-testid]="TID.website.settingsField('social-' + k)" />
              </tui-textfield>
              @if (has('social.' + k)) { <tui-error [error]="'website.settings.httpsInvalid' | transloco" /> }
            </div>
          }
        </div>
      </section>

      <section class="card">
        <header class="section-header">
          <span class="section-icon"><tui-icon icon="@tui.search" /></span>
          <div class="heads"><h2>{{ 'website.settings.seoTitle' | transloco }}</h2><div class="hint">{{ 'website.settings.seoHint' | transloco }}</div></div>
        </header>
        <div class="stack">
          <ecms-bilingual-text kind="textarea" [label]="'website.settings.seoDescription' | transloco" [value]="f.seoDefaults.description" [max]="160" [readonly]="ro()"
                               path="settings.seoDescription" [testId]="TID.website.settingsField('seoDescription')"
                               (valueChange)="set({ seoDefaults: { ...f.seoDefaults, description: $event } })" />
          <ecms-media-field [label]="'cms.seo.ogImage' | transloco" [value]="f.seoDefaults.ogImageMediaId ? { mediaId: f.seoDefaults.ogImageMediaId } : null" [readonly]="ro()"
                            path="settings.ogImage" [hint]="'website.settings.ogImageHint' | transloco"
                            (valueChange)="set({ seoDefaults: { ...f.seoDefaults, ogImageMediaId: $event?.mediaId ?? null } })" />
          <!-- SEO-B: «التحقق من ملكية الموقع» (seoDefaults.verification: the allowlisted meta tags of every page) -->
          <fieldset class="verify" data-testid="website-verification">
            <legend>{{ 'website.settings.verifyTitle' | transloco }}</legend>
            <p class="verify-hint">{{ 'website.settings.verifyHint' | transloco }}
              <a class="how" [href]="guideUrl()" target="_blank" rel="noopener" data-testid="website-verification-help">{{ 'website.settings.verifyHow' | transloco }}</a></p>
            <div class="fields">
              @for (v of verificationFields; track v.name) {
                <div class="field">
                  <tui-textfield [invalid]="has('verification.' + v.name)">
                    <label tuiLabel>{{ ('website.settings.verify.' + v.key) | transloco }}</label>
                    <input tuiInput dir="ltr" autocomplete="off" spellcheck="false" [readOnly]="ro()" [ngModel]="code(f, v.name)"
                           (ngModelChange)="setVerification(v.name, $event)" [attr.data-testid]="TID.website.settingsField('verify-' + v.key)" />
                  </tui-textfield>
                  @if (has('verification.' + v.name)) { <tui-error [error]="'website.settings.verifyInvalid' | transloco" /> }
                </div>
              }
            </div>
          </fieldset>
          <ecms-bilingual-text kind="textarea" [label]="'website.settings.footer' | transloco" [value]="f.footer.text" [max]="300" [readonly]="ro()" path="settings.footer"
                               [testId]="TID.website.settingsField('footer')" (valueChange)="set({ footer: { ...f.footer, text: $event } })" />
        </div>
      </section>

      <section class="card">
        <header class="section-header">
          <span class="section-icon"><tui-icon icon="@tui.file-warning" /></span>
          <div class="heads"><h2>{{ 'website.settings.errorsTitle' | transloco }}</h2><div class="hint">{{ 'website.settings.errorsHint' | transloco }}</div></div>
        </header>
        <div class="stack">
          <ecms-bilingual-text kind="textarea" [label]="'website.settings.notFound' | transloco" [value]="f.notFoundText" [max]="300" [required]="true" [readonly]="ro()"
                               path="settings.notFound" [testId]="TID.website.notFoundText" [missing]="{ ar: has('notFoundText'), en: false }"
                               (valueChange)="set({ notFoundText: $event })" />
          <button tuiButton type="button" size="xs" appearance="flat" iconStart="@tui.rotate-ccw" class="reset" [disabled]="ro()" (click)="set({ notFoundText: defaults.notFoundText })">
            {{ 'website.settings.resetText' | transloco }}</button>
          <ecms-bilingual-text kind="textarea" [label]="'website.settings.unavailable' | transloco" [value]="f.unavailableText" [max]="300" [required]="true" [readonly]="ro()"
                               path="settings.unavailable" [testId]="TID.website.unavailableText" [missing]="{ ar: has('unavailableText'), en: false }"
                               (valueChange)="set({ unavailableText: $event })" />
          <button tuiButton type="button" size="xs" appearance="flat" iconStart="@tui.rotate-ccw" class="reset" [disabled]="ro()" (click)="set({ unavailableText: defaults.unavailableText })">
            {{ 'website.settings.resetText' | transloco }}</button>
        </div>
      </section>

      <section class="card" [attr.data-testid]="TID.website.area('settings-domain')">
        <header class="section-header">
          <span class="section-icon"><tui-icon icon="@tui.globe" /></span>
          <div class="heads"><h2>{{ 'website.settings.domainTitle' | transloco }}</h2><div class="hint">{{ 'website.settings.domainHint' | transloco }}</div></div>
        </header>
        <p class="domain">
          @if (store.settings()?.canonicalDomain; as d) {
            <tui-icon icon="@tui.badge-check" class="ok" /><span>{{ 'website.settings.canonicalIs' | transloco }} <bdi dir="ltr" class="host">{{ d }}</bdi></span>
          } @else {
            <tui-icon icon="@tui.link" /><span>{{ 'website.settings.canonicalNone' | transloco }}</span>
          }
        </p>
        <a tuiButton appearance="secondary" size="s" iconStart="@tui.settings" routerLink="/settings/center/domain">{{ 'website.settings.domainManage' | transloco }}</a>
      </section>

      @if (!ro()) {
        <div class="save-bar card">
          @if (dirty()) { <span class="unsaved"><span class="dot" aria-hidden="true"></span>{{ 'common.unsaved' | transloco }}</span> }
          @else { <span class="unsaved quiet">{{ 'website.settings.afterSave' | transloco }}</span> }
          <button tuiButton type="button" appearance="flat" [disabled]="!dirty() || store.saving()" (click)="discard()">{{ 'common.discard' | transloco }}</button>
          <button tuiButton type="button" appearance="accent" iconStart="@tui.check" [disabled]="!dirty() || problems().length > 0 || store.stale()" [loading]="store.saving()"
                  [attr.data-testid]="TID.website.settingsSave" (click)="save()">{{ 'common.save' | transloco }}</button>
        </div>
      }
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 12px; }
    .switches { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-4) var(--ecms-space-5); }
    .switch { display: flex; align-items: flex-start; gap: var(--ecms-space-2); cursor: pointer; }
    .sw-text { display: flex; flex-direction: column; gap: 2px; font-weight: 500; }
    .sw-text small { color: var(--ecms-text-2); font: var(--ecms-font-caption); font-weight: 400; }
    .brand { font-weight: 400; color: var(--ecms-text-2); }
    .perm { grid-column: 1 / -1; margin: 0; font: var(--ecms-font-caption); color: var(--ecms-warn); }
    .cta { display: block; margin-block-start: var(--ecms-space-4); }
    .fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-4) var(--ecms-space-5); align-items: start; }
    .fields .wide { grid-column: 1 / -1; }
    .field { display: flex; flex-direction: column; gap: 4px; min-inline-size: 0; }
    .field-hint { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .stack { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .reset { align-self: flex-start; margin-block-start: -8px; }
    .verify { display: flex; flex-direction: column; gap: var(--ecms-space-3); margin: 0; padding: var(--ecms-space-3) 0 0; border: 0; border-block-start: 1px solid var(--ecms-border); }
    .verify legend { padding: 0; font-weight: 600; }
    .verify-hint { margin: 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .how { color: var(--ecms-link); margin-inline-start: 4px; }
    .domain { display: flex; align-items: center; gap: 8px; margin: 0 0 var(--ecms-space-3); }
    .domain .ok { color: var(--ecms-ok); }
    .host { font-weight: 600; }
    .save-bar { position: sticky; inset-block-end: 12px; z-index: 2; display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding-block: 12px; }
    .unsaved { margin-inline-end: auto; display: inline-flex; align-items: center; gap: 8px; color: var(--ecms-text-2); font-size: 13px; }
    .unsaved.quiet { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .dot { inline-size: 8px; block-size: 8px; border-radius: 50%; background: var(--ecms-warn); }
    @media (max-width: 719.98px) { .switches, .fields { grid-template-columns: minmax(0, 1fr); } }
    @media (max-width: 599.98px) { .save-bar { flex-wrap: wrap; } .unsaved { inline-size: 100%; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WebsiteSettingsPage {
  protected readonly TID = TID;
  protected readonly store = inject(WebsiteStore);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  protected readonly socialKeys = SOCIAL_KEYS;
  protected readonly defaults = DEFAULT_CENTER_SITE_TEXTS;
  protected readonly poweredByText = POWERED_BY_TEXT;
  protected readonly langsWith = langsWith;
  protected readonly orNull = orNull;
  protected readonly mapFrom = mapFrom;
  protected readonly emptyL = { ar: '', en: '' };
  protected readonly cityMax = CENTER_SEO_LIMITS.cityMax;
  protected readonly verificationFields = VERIFICATION_FIELDS;

  protected readonly ro = computed(() => !websiteAccess(this.auth.user()).edit);
  private readonly app = inject(AppContext);
  /** SEO-B: the help article «ظهور موقع مركزك في جوجل» (where each code comes from) on the platform's site */
  protected readonly guideUrl = computed(() => platformUrl(this.app.platformHost(), SEO_HELP_PATH));
  /** Phase 4: the header's portal link is offered once the platform made the portal available to the center */
  protected readonly portalAvailable = computed(() => this.app.portal().available);
  protected readonly portalEnabled = computed(() => this.app.portal().enabled);
  /** what visitors see of the catalog (fees, seats, automatic publishing) is site:publish's (A5) */
  protected readonly canPublish = computed(() => websiteAccess(this.auth.user()).publish);
  /** the form (starts from the stored settings; follows them after a save or a reload) */
  protected readonly f = linkedSignal<SettingsForm | null>(() => {
    const s = this.store.settings();
    return s ? settingsForm(s) : null;
  });
  /** the phones field keeps what is typed */
  protected readonly phonesText = linkedSignal(() => (this.f()?.contact.phones ?? []).join('، '));
  protected readonly problems = computed(() => (this.f() ? settingsProblems(this.f()!) : []));
  protected readonly dirty = computed(() => {
    const f = this.f();
    const s = this.store.settings();
    return !!f && !!s && Object.keys(settingsPatch(f, s)).length > 0;
  });

  protected has(p: string): boolean {
    return (this.problems() as string[]).includes(p);
  }

  protected set(patch: Partial<SettingsForm>): void {
    this.f.update((f) => (f ? { ...f, ...patch } : f));
  }

  protected contact(patch: Partial<SettingsForm['contact']>): void {
    this.f.update((f) => (f ? { ...f, contact: { ...f.contact, ...patch } } : f));
  }

  protected setPhones(text: string): void {
    this.phonesText.set(text);
    this.contact({ phones: parsePhones(text) });
  }

  /** the stored code of a verification tag ('' = none) */
  protected code(f: SettingsForm, name: string): string {
    return f.seoDefaults.verification.find((v) => v.name === name)?.value ?? '';
  }

  protected setVerification(name: VerificationMetaName, pasted: string): void {
    this.f.update((f) => (f ? { ...f, seoDefaults: { ...f.seoDefaults, verification: withVerification(f.seoDefaults.verification, name, pasted) } } : f));
  }

  protected social(k: keyof CenterSiteSocial, v: string): void {
    this.f.update((f) => (f ? { ...f, social: { ...f.social, [k]: orNull(v) } } : f));
  }

  /** The portal link on / off (off drops the key again unless the stored header has it: no false «unsaved»). */
  protected setPortalLogin(on: boolean): void {
    this.f.update((f) => (f ? { ...f, header: withPortalLogin(f.header, on, this.store.settings()?.header) } : f));
  }

  protected setCta(link: SiteLink | null): void {
    this.f.update((f) => (f ? { ...f, header: { ...f.header, cta: link } } : f));
  }

  protected discard(): void {
    const s = this.store.settings();
    if (s) this.f.set(settingsForm(s));
  }

  protected async save(): Promise<void> {
    const f = this.f();
    const s = this.store.settings();
    if (!f || !s || this.problems().length) return;
    const out = await this.store.saveSettings(settingsPatch(f, s));
    if (out.ok) this.toast.success(this.i18n.t('website.settings.saved'));
    else if (out.reason === 'error') this.toast.error(out.error);
  }
}
