import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCheckbox, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { SITE_THEMES, SITE_THEME_KEYS, TID, type SiteThemeKey } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LabelPipe } from '../../core/i18n/pipes';
import { dialogContext } from '../../core/ui/dialogs';
import { ThemePreview } from './theme-preview';
import { pickTheme, starterAppliesTheme, starterPagesExist, themeDraftOf } from './theme-model';
import { WebsiteStore } from './website.store';

export interface StarterDialogData {
  /** offer to replace the drafts of existing pages even when the store knows none (default: when pages exist) */
  overwriteOffered?: boolean;
}
export interface StarterDialogResult {
  done: true;
}

/**
 * «إنشاء موقع مبدئي» (docs/SAAS-DESIGN.md §6 «Starter site»): pick a theme; the server writes a DRAFT of every fixed
 * page from the center's data (name, logo, phones, address, the published groups and teachers). Nothing is published.
 * The theme picked becomes the site's when the center has no pages; when pages exist the dialog offers to replace
 * their drafts too, and says the theme stays as it is otherwise (starterAppliesTheme, the server's rule).
 */
@Component({
  selector: 'ecms-website-starter-dialog',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiCheckbox, TuiIcon, LabelPipe, ThemePreview],
  template: `
    <div class="dialog-form">
      <p class="lead">{{ 'website.starter.dialogHint' | transloco }}</p>
      <div class="themes" role="radiogroup" [attr.aria-label]="'website.theme.galleryTitle' | transloco">
        @for (k of keys; track k) {
          <button type="button" role="radio" class="theme" [class.on]="key() === k" [attr.aria-checked]="key() === k" (click)="key.set(k)"
                  [attr.data-testid]="TID.website.theme(k)">
            <ecms-theme-preview [draft]="draftOf(k)" [compact]="true" />
            <span class="t-name">{{ themes[k].label | l }}</span>
          </button>
        }
      </div>
      @if (offerOverwrite()) {
        <label class="check"><input tuiCheckbox type="checkbox" [ngModel]="overwrite()" (ngModelChange)="overwrite.set(!!$event)"
                                    [attr.data-testid]="TID.website.starterOverwrite" />
          <span>{{ 'website.starter.overwrite' | transloco }}</span></label>
        @if (!appliesTheme()) { <p class="note keep"><tui-icon icon="@tui.info" />{{ 'website.starter.themeKept' | transloco }}</p> }
      }
      <p class="note"><tui-icon icon="@tui.info" />{{ 'website.starter.note' | transloco }}</p>
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" [disabled]="busy()" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="button" appearance="accent" iconStart="@tui.wand-sparkles" [loading]="busy()" [attr.data-testid]="TID.website.starterConfirm"
                (click)="create()">{{ 'website.starter.create' | transloco }}</button>
      </div>
    </div>
  `,
  styles: `
    .lead { margin: 0; color: var(--ecms-text-2); }
    .themes { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: var(--ecms-space-2); }
    .theme { display: flex; flex-direction: column; gap: 6px; padding: 6px; border: 0; border-radius: var(--ecms-radius-m); background: var(--ecms-surface);
      box-shadow: inset 0 0 0 1px var(--ecms-border); color: inherit; font: inherit; cursor: pointer; text-align: start; }
    .theme.on { box-shadow: inset 0 0 0 2px var(--ecms-ink); }
    .theme:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .t-name { font-weight: 600; padding-inline: 4px; }
    .check { display: flex; align-items: center; gap: var(--ecms-space-2); cursor: pointer; }
    .note { display: flex; align-items: flex-start; gap: 6px; margin: 0; font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .note tui-icon { font-size: 16px; flex: none; }
    @media (max-width: 479.98px) { .themes { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StarterDialog {
  protected readonly TID = TID;
  protected readonly ctx = dialogContext<StarterDialogData | undefined, StarterDialogResult>();
  private readonly store = inject(WebsiteStore);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  protected readonly keys = SITE_THEME_KEYS;
  protected readonly themes = SITE_THEMES;
  protected readonly key = signal<SiteThemeKey>(themeDraftOf(this.store.settings()).key);
  protected readonly overwrite = signal(false);
  /** pages exist: the starter keeps them (and the site's theme) unless their drafts are replaced too */
  protected readonly offerOverwrite = computed(() => !!this.ctx.data?.overwriteOffered || starterPagesExist(this.store.pages()));
  protected readonly appliesTheme = computed(() => starterAppliesTheme(this.store.pages(), this.overwrite()));
  protected readonly busy = signal(false);

  protected draftOf(k: SiteThemeKey) {
    const saved = themeDraftOf(this.store.settings());
    return saved.key === k ? saved : pickTheme(k);
  }

  protected async create(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const r = await this.store.starter(this.key(), this.overwrite());
      this.toast.success(this.i18n.t('website.starter.done', { n: r.created.length }));
      this.ctx.close({ done: true });
    } catch (e) {
      this.toast.error(e, 'website.starter.failed');
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
