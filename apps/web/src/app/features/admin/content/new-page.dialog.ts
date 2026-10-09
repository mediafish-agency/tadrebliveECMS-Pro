import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiDataList, TuiDropdown, TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiSelect } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { CMS_LIMITS, CMS_SLUG_RE, type CmsPageKind, type L } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { BilingualText } from '../../../shared/site-editor/bilingual-text';
import { apiCode } from '../../../shared/site-editor/draft-saver';
import { CmsApi } from './cms-api';

/**
 * Kinds a new page may have, with the address prefix ecms-site routes them under (@ecms/shared PLATFORM_SITE_PATHS:
 * a free page lives under /p/, a feature under /features/, a legal page under /legal/; the API refuses any other
 * address with cms_slug_invalid). The home, pricing, contact… pages exist once and are not created here.
 */
export const NEW_PAGE_KINDS: readonly { kind: CmsPageKind; prefix: string }[] = [
  { kind: 'standard', prefix: 'p/' },
  { kind: 'landing', prefix: 'p/' },
  { kind: 'feature', prefix: 'features/' },
  { kind: 'legal', prefix: 'legal/' },
];

/** The page title's limit per language (the API's pageTitleSchema). */
export const PAGE_TITLE_MAX = 120;

export interface NewPageDialogData {
  /** start with this kind (the legal pages screen) */
  kind?: CmsPageKind;
}

/** A slug suggestion from an English title: lowercase ASCII words joined by '-'. */
export function slugify(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
}

/** «صفحة جديدة»: title (Arabic required), kind and address; opens the editor on the new page. */
@Component({
  selector: 'ecms-new-page-dialog',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiChevron, TuiDataList, TuiDropdown, TuiError, TuiInput, TuiLabel, TuiSelect, TuiTextfield, BilingualText],
  template: `
    <div class="dialog-form">
      <ecms-bilingual-text [label]="'cms.page.title' | transloco" [value]="title()" [max]="titleMax" [required]="true" path="new.title"
                           [missing]="{ ar: !title().ar.trim(), en: false }" (valueChange)="setTitle($event)" />
      <tui-textfield tuiChevron [stringify]="kindText">
        <label tuiLabel>{{ 'cms.pages.col.kind' | transloco }}</label>
        <input tuiSelect [ngModel]="kind()" (ngModelChange)="kind.set($event)" />
        <tui-data-list *tuiDropdown>
          @for (k of kinds; track k.kind) { <button tuiOption type="button" [value]="k.kind">{{ kindText(k.kind) }}</button> }
        </tui-data-list>
      </tui-textfield>
      <div class="field">
        <tui-textfield iconStart="@tui.link" [invalid]="!!slugError()">
          <label tuiLabel>{{ 'cms.page.slug' | transloco }}</label>
          <input tuiInput dir="ltr" autocomplete="off" [ngModel]="rest()" (ngModelChange)="onRest($event)" data-testid="cms-new-page-slug" />
        </tui-textfield>
        @if (slugError()) { <tui-error [error]="slugError()" /> }
        @else { <small class="field-hint">{{ 'cms.pages.addressWillBe' | transloco }} <bdi dir="ltr">/{{ slug() }}</bdi></small> }
      </div>
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" [disabled]="busy()" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="button" appearance="accent" [loading]="busy()" [disabled]="!valid()" (click)="save()" data-testid="cms-new-page-save">{{ 'cms.pages.create' | transloco }}</button>
      </div>
    </div>
  `,
  styles: `
    .field { display: flex; flex-direction: column; gap: 4px; }
    .field-hint { color: var(--ecms-text-3); font: var(--ecms-font-caption); text-align: start; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewPageDialog {
  protected readonly ctx = dialogContext<NewPageDialogData | undefined, { id: number }>();
  private readonly api = inject(CmsApi);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  protected readonly kinds = NEW_PAGE_KINDS;
  protected readonly title = signal<L>({ ar: '', en: '' });
  protected readonly titleMax = PAGE_TITLE_MAX;
  protected readonly kind = signal<CmsPageKind>(this.ctx.data?.kind ?? 'standard');
  protected readonly rest = signal('');
  private readonly restTouched = signal(false);
  protected readonly busy = signal(false);
  protected readonly taken = signal(false);
  protected readonly prefix = computed(() => NEW_PAGE_KINDS.find((k) => k.kind === this.kind())?.prefix ?? '');
  protected readonly slug = computed(() => this.prefix() + this.rest().replace(/^\/+/, ''));
  protected readonly slugError = computed(() => {
    if (this.taken()) return this.i18n.t('cms.pages.slugTaken');
    if (!this.rest()) return null;
    return CMS_SLUG_RE.test(this.slug()) && this.slug().length <= CMS_LIMITS.slugMax ? null : this.i18n.t('cms.page.slugInvalid');
  });
  protected readonly valid = computed(() => !!this.title().ar.trim() && !!this.rest() && !this.slugError());
  protected readonly kindText = (k: unknown): string => this.i18n.t(`cms.kinds.${String(k)}`);

  protected setTitle(t: L): void {
    this.title.set(t);
    if (!this.restTouched()) this.rest.set(slugify(t.en));
  }

  protected onRest(v: string): void {
    this.restTouched.set(true);
    this.taken.set(false);
    this.rest.set(v.trim().toLowerCase());
  }

  protected async save(): Promise<void> {
    if (!this.valid() || this.busy()) return;
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const t = this.title();
      const page = await firstValueFrom(this.api.createPage({ slug: this.slug(), kind: this.kind(), title: { ar: t.ar.trim(), en: t.en.trim() } }));
      this.ctx.close({ id: page.id });
    } catch (e) {
      if (apiCode(e) === 'cms_slug_taken') this.taken.set(true);
      else this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
