import { ChangeDetectionStrategy, Component, computed, effect, inject, linkedSignal, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import {
  SITE_FONT_PAIRS, SITE_FONT_STACKS, SITE_RADII, SITE_RADIUS_LABELS, SITE_THEMES, SITE_THEME_KEYS, TID,
  type SiteFontPair, type SiteRadius, type SiteThemeKey, type ThemeContrastIssue,
} from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LabelPipe } from '../../core/i18n/pipes';
import { AuthService } from '../../core/auth/auth.service';
import { ThemePreview } from './theme-preview';
import { checkDraft, contrastIssueKey, normalizeHex, pickTheme, radiusPx, sameChoice, themeDraftOf, themeEditable, type ThemeDraft } from './theme-model';
import { websiteAccess } from './website-access';
import { WebsiteStore } from './website.store';
import { StaleNotice } from './website-ui';

type ColorKey = 'primary' | 'accent';

/**
 * «التصميم» (docs/SAAS-DESIGN.md §6 «Themes»): the four themes with a preview each; then the center's colours (primary,
 * accent), corner style and font pair over the chosen one, with a live preview and the WCAG AA check
 * (checkCenterTheme). A failing palette cannot be saved: each failing pair says what is unclear, its ratio and the
 * minimum; the server refuses it too (422 site_theme_contrast, shown the same way).
 */
@Component({
  selector: 'ecms-website-theme',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield, LabelPipe, ThemePreview, StaleNotice],
  template: `
    <ecms-website-stale />
    <section class="card">
      <header class="section-header">
        <span class="section-icon"><tui-icon icon="@tui.palette" /></span>
        <div class="heads"><h2>{{ 'website.theme.galleryTitle' | transloco }}</h2><div class="hint">{{ 'website.theme.galleryHint' | transloco }}</div></div>
      </header>
      <div class="gallery" role="radiogroup" [attr.aria-label]="'website.theme.galleryTitle' | transloco" [attr.data-testid]="TID.website.area('gallery')">
        @for (k of keys; track k) {
          <button type="button" role="radio" class="theme" [class.on]="draft().key === k" [attr.aria-checked]="draft().key === k" [disabled]="!canEdit()"
                  [attr.data-testid]="TID.website.theme(k)" (click)="choose(k)">
            <ecms-theme-preview [draft]="galleryDraft(k)" [compact]="true" />
            <span class="t-name">{{ themes[k].label | l }}@if (saved() === k) { <span class="current">{{ 'website.theme.current' | transloco }}</span> }</span>
            <span class="t-desc">{{ themes[k].description | l }}</span>
          </button>
        }
      </div>
    </section>

    <section class="card">
      <header class="section-header">
        <span class="section-icon"><tui-icon icon="@tui.swatch-book" /></span>
        <div class="heads"><h2>{{ 'website.theme.customTitle' | transloco: { theme: (themes[draft().key].label | l) } }}</h2>
          <div class="hint">{{ 'website.theme.customHint' | transloco }}</div></div>
      </header>
      <div class="custom">
        <div class="controls">
          @for (c of colorKeys; track c) {
            <div class="color">
              <input type="color" class="swatch" [value]="draft().choice[c]" [disabled]="!canEdit()" [attr.aria-label]="('website.theme.' + c) | transloco"
                     (input)="setColor(c, $any($event.target).value)" />
              <tui-textfield class="hex" [invalid]="!hexOk(c)">
                <label tuiLabel>{{ ('website.theme.' + c) | transloco }}</label>
                <input tuiInput dir="ltr" maxlength="7" autocomplete="off" spellcheck="false" [readOnly]="!canEdit()" [attr.data-testid]="TID.website.color(c)"
                       [ngModel]="hexText()[c]" (ngModelChange)="typeHex(c, $event)" />
              </tui-textfield>
            </div>
            @if (!hexOk(c)) { <tui-error [error]="'website.theme.hexInvalid' | transloco" /> }
          }

          <fieldset class="group">
            <legend class="field-label">{{ 'website.theme.radius' | transloco }}</legend>
            <div class="chips" role="radiogroup">
              @for (r of radii; track r) {
                <button type="button" role="radio" class="chip" [class.on]="draft().choice.radius === r" [attr.aria-checked]="draft().choice.radius === r"
                        [disabled]="!canEdit()" [attr.data-testid]="TID.website.radius(r)" (click)="setRadius(r)">
                  <span class="corner" [style.border-start-start-radius.px]="cornerPx(r)" aria-hidden="true"></span>{{ radiusLabels[r] | l }}</button>
              }
            </div>
          </fieldset>

          <fieldset class="group">
            <legend class="field-label">{{ 'website.theme.font' | transloco }}</legend>
            <div class="fonts" role="radiogroup">
              @for (f of fonts; track f) {
                <button type="button" role="radio" class="font" [class.on]="draft().choice.fontPair === f" [attr.aria-checked]="draft().choice.fontPair === f"
                        [disabled]="!canEdit()" [attr.data-testid]="TID.website.fontPair(f)" (click)="setFont(f)">
                  <span class="sample" [style.font-family]="fontStacks[f].stack">{{ 'website.theme.fontSample' | transloco }}</span>
                  <span class="f-name">{{ fontStacks[f].label | l }}</span>
                </button>
              }
            </div>
          </fieldset>
        </div>

        <div class="live">
          <span class="field-label">{{ 'website.theme.preview' | transloco }}</span>
          <ecms-theme-preview [draft]="draft()" />
          <div class="check" [class.bad]="issues().length > 0" role="status" aria-live="polite" [attr.data-testid]="TID.website.contrast">
            @if (issues().length) {
              <p class="check-head"><tui-icon icon="@tui.circle-alert" />{{ 'website.theme.contrastFails' | transloco }}</p>
              <ul>
                @for (i of issues(); track i.pair) {
                  <li [attr.data-testid]="TID.website.contrastIssue(i.pair)">{{ issueText(i) }}</li>
                }
              </ul>
            } @else {
              <p class="check-head ok"><tui-icon icon="@tui.circle-check" />{{ 'website.theme.contrastOk' | transloco }}</p>
            }
          </div>
        </div>
      </div>

      @if (canEdit()) {
        <div class="form-actions">
          @if (dirty()) { <span class="unsaved"><span class="dot" aria-hidden="true"></span>{{ 'common.unsaved' | transloco }}</span> }
          <button tuiButton type="button" appearance="flat" [disabled]="!dirty() || store.saving()" (click)="discard()">{{ 'common.discard' | transloco }}</button>
          <button tuiButton type="button" appearance="accent" iconStart="@tui.check" [disabled]="!dirty() || issues().length > 0 || !allHexOk() || store.stale()"
                  [loading]="store.saving()" [attr.data-testid]="TID.website.themeApply" (click)="save()">{{ 'website.theme.apply' | transloco }}</button>
        </div>
        <p class="after">{{ 'website.theme.afterSave' | transloco }}</p>
      }
    </section>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 12px; }
    .gallery { display: grid; grid-template-columns: repeat(auto-fill, minmax(176px, 1fr)); gap: var(--ecms-space-3); }
    .theme { display: flex; flex-direction: column; gap: 6px; padding: 8px; border: 0; border-radius: var(--ecms-radius-l); background: var(--ecms-surface);
      box-shadow: inset 0 0 0 1px var(--ecms-border); color: inherit; font: inherit; text-align: start; cursor: pointer; }
    .theme:hover:not(:disabled) { box-shadow: inset 0 0 0 1px var(--ecms-border-strong); }
    .theme.on { box-shadow: inset 0 0 0 2px var(--ecms-ink); }
    .theme:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .theme:disabled { cursor: default; }
    .t-name { display: flex; align-items: center; gap: 6px; font: var(--ecms-font-subheading); font-weight: 600; padding-inline: 4px; }
    .current { font: var(--ecms-font-caption); color: var(--ecms-ok); background: var(--ecms-ok-bg); padding: 1px 8px; border-radius: var(--ecms-radius-pill); }
    .t-desc { font: var(--ecms-font-caption); color: var(--ecms-text-2); padding-inline: 4px; }
    .custom { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--ecms-space-5); align-items: start; }
    .controls, .live { display: flex; flex-direction: column; gap: var(--ecms-space-3); min-inline-size: 0; }
    .color { display: flex; align-items: center; gap: var(--ecms-space-2); }
    .swatch { flex: none; inline-size: 44px; block-size: 44px; padding: 0; border: 0; border-radius: var(--ecms-radius-m); background: none; cursor: pointer; }
    .swatch::-webkit-color-swatch-wrapper { padding: 0; }
    .swatch::-webkit-color-swatch { border: 1px solid var(--ecms-border-strong); border-radius: var(--ecms-radius-m); }
    .hex { flex: 1; }
    .group { display: flex; flex-direction: column; gap: var(--ecms-space-2); margin: 0; padding: 0; border: 0; }
    .chips { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .chip { display: inline-flex; align-items: center; gap: 6px; min-block-size: 36px; padding: 4px 12px 4px 8px; border: 0; border-radius: var(--ecms-radius-pill);
      background: var(--ecms-surface); box-shadow: inset 0 0 0 1px var(--ecms-border); color: inherit; font: var(--ecms-font-body); cursor: pointer; }
    .chip.on, .font.on { box-shadow: inset 0 0 0 2px var(--ecms-ink); }
    .chip:focus-visible, .font:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .corner { inline-size: 16px; block-size: 16px; border-block-start: 2px solid currentColor; border-inline-start: 2px solid currentColor; }
    .fonts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--ecms-space-2); }
    .font { display: flex; flex-direction: column; gap: 2px; padding: 8px; border: 0; border-radius: var(--ecms-radius-m); background: var(--ecms-surface);
      box-shadow: inset 0 0 0 1px var(--ecms-border); color: inherit; cursor: pointer; text-align: start; }
    .sample { font-size: 18px; line-height: 1.5; }
    .f-name { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .check { padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m); background: var(--ecms-ok-bg); }
    .check.bad { background: var(--ecms-bad-bg); }
    .check-head { display: flex; align-items: center; gap: 6px; margin: 0; font: var(--ecms-font-label); color: var(--ecms-bad); }
    .check-head.ok { color: var(--ecms-ok); }
    .check ul { margin: 6px 0 0; padding-inline-start: 20px; display: flex; flex-direction: column; gap: 4px; font: var(--ecms-font-caption); color: var(--ecms-text); }
    .after { margin: 8px 0 0; font: var(--ecms-font-caption); color: var(--ecms-text-3); }
    .unsaved { margin-inline-end: auto; display: inline-flex; align-items: center; gap: 8px; color: var(--ecms-text-2); font-size: 13px; }
    .dot { inline-size: 8px; block-size: 8px; border-radius: 50%; background: var(--ecms-warn); }
    @media (max-width: 959.98px) { .custom { grid-template-columns: minmax(0, 1fr); } .live { order: -1; } }
    @media (max-width: 479.98px) { .fonts { grid-template-columns: minmax(0, 1fr); } .gallery { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-2); } .theme { padding: 6px; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WebsiteThemePage {
  protected readonly TID = TID;
  protected readonly store = inject(WebsiteStore);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  private readonly auth = inject(AuthService);
  protected readonly keys = SITE_THEME_KEYS;
  protected readonly themes = SITE_THEMES;
  protected readonly radii = SITE_RADII;
  protected readonly radiusLabels = SITE_RADIUS_LABELS;
  protected readonly fonts = SITE_FONT_PAIRS;
  protected readonly fontStacks = SITE_FONT_STACKS;
  protected readonly colorKeys: readonly ColorKey[] = ['primary', 'accent'];

  /** site:edit, once the saved settings are loaded (themeEditable: an edit made before would be replaced by them) */
  protected readonly canEdit = computed(() => themeEditable(websiteAccess(this.auth.user()).edit, this.store.settings()));
  /** what the settings hold now */
  private readonly savedDraft = computed(() => themeDraftOf(this.store.settings()));
  protected readonly saved = computed(() => (this.store.settings() ? this.savedDraft().key : null));
  /** the draft being chosen (starts from the saved one; follows it after a save or a reload) */
  protected readonly draft = linkedSignal<ThemeDraft>(() => this.savedDraft());
  /** the hex fields keep what is typed until it is a colour */
  protected readonly hexText = linkedSignal(() => ({ primary: this.draft().choice.primary, accent: this.draft().choice.accent }));
  /** the server's verdict on the last save (422 site_theme_contrast), until the colours change */
  private readonly serverIssues = signal<ThemeContrastIssue[] | null>(null);
  protected readonly issues = computed(() => this.serverIssues() ?? checkDraft(this.draft()).issues);
  protected readonly dirty = computed(() => !!this.store.settings() && !sameChoice(this.draft(), this.savedDraft()));

  constructor() {
    effect(() => {
      this.draft();
      untracked(() => this.serverIssues.set(null));
    });
  }

  /** each gallery card shows its theme in the center's colours when it is the chosen one, else its own */
  protected galleryDraft(k: SiteThemeKey): ThemeDraft {
    return this.draft().key === k ? this.draft() : pickTheme(k);
  }

  protected choose(k: SiteThemeKey): void {
    if (this.draft().key === k || !this.canEdit()) return;
    this.draft.set(this.savedDraft().key === k ? this.savedDraft() : pickTheme(k));
  }

  protected hexOk(c: ColorKey): boolean {
    return normalizeHex(this.hexText()[c]) !== null;
  }
  protected allHexOk(): boolean {
    return this.hexOk('primary') && this.hexOk('accent');
  }

  protected setColor(c: ColorKey, value: string): void {
    const hex = normalizeHex(value);
    if (hex) this.draft.update((d) => ({ ...d, choice: { ...d.choice, [c]: hex } }));
  }

  protected typeHex(c: ColorKey, text: string): void {
    this.hexText.update((h) => ({ ...h, [c]: text }));
    const hex = normalizeHex(text);
    if (hex) this.draft.update((d) => ({ ...d, choice: { ...d.choice, [c]: hex } }));
  }

  protected setRadius(r: SiteRadius): void {
    this.draft.update((d) => ({ ...d, choice: { ...d.choice, radius: r } }));
  }

  protected setFont(f: SiteFontPair): void {
    this.draft.update((d) => ({ ...d, choice: { ...d.choice, fontPair: f } }));
  }

  protected cornerPx(r: SiteRadius): number {
    return Math.min(radiusPx(r), 12);
  }

  protected issueText(i: ThemeContrastIssue): string {
    const { key, params } = contrastIssueKey(i);
    return this.i18n.t(key, params);
  }

  protected discard(): void {
    this.draft.set(this.savedDraft());
  }

  protected async save(): Promise<void> {
    const d = this.draft();
    if (checkDraft(d).issues.length) return;
    const out = await this.store.saveSettings({ themeKey: d.key, tokens: d.choice });
    if (out.ok) this.toast.success(this.i18n.t('website.theme.saved'));
    else if (out.reason === 'contrast') {
      this.serverIssues.set(out.issues.length ? out.issues : checkDraft(d).issues);
      this.toast.error({ message: this.i18n.t('website.theme.contrastRefused') });
    } else if (out.reason === 'error') this.toast.error(out.error);
  }
}
