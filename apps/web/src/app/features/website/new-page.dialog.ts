import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { CENTER_SITE_LIMITS, TID, isCenterSlug, type L } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { BilingualText } from '../../shared/site-editor/bilingual-text';
import { apiCode } from '../../shared/site-editor/draft-saver';
import { WebsiteApi } from './website-api';

/** A slug suggestion from an English title: lowercase ASCII words joined by '-' (CENTER_SLUG_RE), at most 60. */
export function centerSlugify(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, CENTER_SITE_LIMITS.slugMax).replace(/-+$/, '');
}

/** «صفحة جديدة»: a custom page at /p/<address> (title in Arabic required; at most 20 custom pages). */
@Component({
  selector: 'ecms-website-new-page-dialog',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiError, TuiInput, TuiLabel, TuiTextfield, BilingualText],
  template: `
    <div class="dialog-form">
      <ecms-bilingual-text [label]="'cms.page.title' | transloco" [value]="title()" [max]="120" [required]="true" path="new.title"
                           [missing]="{ ar: !title().ar.trim(), en: false }" (valueChange)="setTitle($event)" />
      <div class="field">
        <tui-textfield iconStart="@tui.link" [invalid]="!!slugError()">
          <label tuiLabel>{{ 'cms.page.slug' | transloco }}</label>
          <input tuiInput dir="ltr" autocomplete="off" spellcheck="false" [maxLength]="slugMax" [ngModel]="slug()" (ngModelChange)="onSlug($event)"
                 [attr.data-testid]="TID.website.settingsField('new-page-slug')" />
        </tui-textfield>
        @if (slugError()) { <tui-error [error]="slugError()" /> }
        @else { <small class="field-hint">{{ 'website.pages.addressWillBe' | transloco }} <bdi dir="ltr">/p/{{ slug() || '…' }}</bdi></small> }
      </div>
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" [disabled]="busy()" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="button" appearance="accent" [loading]="busy()" [disabled]="!valid()" [attr.data-testid]="TID.website.settingsField('new-page-save')"
                (click)="save()">{{ 'cms.pages.create' | transloco }}</button>
      </div>
    </div>
  `,
  styles: `
    .field { display: flex; flex-direction: column; gap: 4px; }
    .field-hint { color: var(--ecms-text-3); font: var(--ecms-font-caption); text-align: start; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WebsiteNewPageDialog {
  protected readonly TID = TID;
  protected readonly ctx = dialogContext<void, { id: number }>();
  private readonly api = inject(WebsiteApi);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  protected readonly slugMax = CENTER_SITE_LIMITS.slugMax;
  protected readonly title = signal<L>({ ar: '', en: '' });
  protected readonly slug = signal('');
  private readonly slugTouched = signal(false);
  protected readonly taken = signal(false);
  protected readonly busy = signal(false);
  protected readonly slugError = computed(() => {
    if (this.taken()) return this.i18n.t('cms.pages.slugTaken');
    if (!this.slug()) return null;
    return isCenterSlug(this.slug()) ? null : this.i18n.t('website.pages.slugInvalid');
  });
  protected readonly valid = computed(() => !!this.title().ar.trim() && !!this.slug() && !this.slugError());

  protected setTitle(t: L): void {
    this.title.set(t);
    if (!this.slugTouched()) this.slug.set(centerSlugify(t.en));
  }

  protected onSlug(v: string): void {
    this.slugTouched.set(true);
    this.taken.set(false);
    this.slug.set(v.trim().toLowerCase().replace(/^\/?(?:p\/)?/, ''));
  }

  protected async save(): Promise<void> {
    if (!this.valid() || this.busy()) return;
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const t = this.title();
      const page = await firstValueFrom(this.api.createPage({ kind: 'custom', slug: this.slug(), title: { ar: t.ar.trim(), en: t.en.trim() } }));
      this.ctx.close({ id: page.id });
    } catch (e) {
      if (apiCode(e) === 'cms_slug_taken') this.taken.set(true);
      else if (apiCode(e) === 'site_custom_pages_limit') this.toast.error({ message: this.i18n.t('website.pages.limit', { max: CENTER_SITE_LIMITS.maxCustomPages }) });
      else this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
