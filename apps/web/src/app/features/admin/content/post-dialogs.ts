import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiDataList, TuiDropdown, TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiInputNumber, TuiSelect, TuiSwitch } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { CMS_LIMITS, type CmsPostKind, type L } from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { BilingualText } from '../../../shared/site-editor/bilingual-text';
import { apiCode, httpStatus } from '../../../shared/site-editor/draft-saver';
import { IconField } from '../../../shared/site-editor/icon-picker';
import { CATEGORY_MODEL, POST_MODEL, postPublicPath, type CategoryRow } from './categories';
import { slugify } from './new-page.dialog';
import { POST_LIMITS, POST_SLUG_RE } from './post-editor.state';
import { LabelFor } from '../../../shared/site-editor/label-for';

export interface NewPostData {
  kind: CmsPostKind;
  categories: readonly CategoryRow[];
}

/** «مقال جديد»: the title (Arabic required), the address and, for help, the section; opens the editor. */
/**
 * The address is taken: the engine answers a unique (kind, slug) row with 422 `validation` and an issue `duplicate`
 * (on its first column, `kind`), the CMS endpoints with 409 `cms_slug_taken`.
 */
export function slugTakenError(e: unknown): boolean {
  if (apiCode(e) === 'cms_slug_taken' || apiCode(e) === 'unique') return true;
  const issues = (e as { error?: { issues?: unknown } } | null)?.error?.issues;
  return httpStatus(e) === 422 && Array.isArray(issues) && issues.some((i) => (i as { code?: unknown } | null)?.code === 'duplicate');
}

@Component({
  selector: 'ecms-new-post-dialog',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiChevron, TuiDataList, TuiDropdown, TuiError, TuiInput, TuiLabel, LabelFor, TuiSelect, TuiTextfield, BilingualText],
  template: `
    <div class="dialog-form">
      <ecms-bilingual-text [label]="'cms.post.title' | transloco" [value]="title()" [max]="limits.titleMax" [required]="true" path="new.title"
                           [missing]="{ ar: !title().ar.trim(), en: false }" (valueChange)="setTitle($event)" />
      @if (d.kind === 'help') {
        <tui-textfield tuiChevron [stringify]="catName">
          <label tuiLabel>{{ 'cms.post.category' | transloco }}</label>
          <input tuiSelect [ngModel]="categoryId()" (ngModelChange)="categoryId.set($event)" data-testid="cms-new-post-category" />
          <tui-data-list *tuiDropdown>
            @for (c of d.categories; track c.id) { <button tuiOption type="button" [value]="c.id">{{ i18n.l(c.name) || c.slug }}</button> }
          </tui-data-list>
        </tui-textfield>
      }
      <div class="field">
        <tui-textfield iconStart="@tui.link" [invalid]="!!slugError()">
          <label tuiLabel>{{ 'cms.page.slug' | transloco }}</label>
          <input tuiInput dir="ltr" autocomplete="off" spellcheck="false" [ngModel]="slug()" (ngModelChange)="onSlug($event)" data-testid="cms-new-post-slug" />
        </tui-textfield>
        @if (slugError()) { <tui-error [error]="slugError()" /> }
        @else if (path()) { <small class="field-hint">{{ 'cms.pages.addressWillBe' | transloco }} <bdi dir="ltr">{{ path() }}</bdi></small> }
        @else { <small class="field-hint">{{ 'cms.post.slugHint' | transloco }}</small> }
      </div>
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" [disabled]="busy()" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="button" appearance="accent" [loading]="busy()" [disabled]="!valid()" (click)="save()" data-testid="cms-new-post-save">{{ 'cms.post.create' | transloco }}</button>
      </div>
    </div>
  `,
  styles: `.field-hint { text-align: start; }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewPostDialog {
  protected readonly ctx = dialogContext<NewPostData, { id: number }>();
  protected readonly d = this.ctx.data;
  private readonly model = inject(ModelApi);
  private readonly toast = inject(Toast);
  protected readonly i18n = inject(I18nService);
  protected readonly limits = POST_LIMITS;
  protected readonly title = signal<L>({ ar: '', en: '' });
  protected readonly slug = signal('');
  private readonly slugTouched = signal(false);
  protected readonly categoryId = signal<number | null>(this.d.categories[0]?.id ?? null);
  protected readonly busy = signal(false);
  private readonly taken = signal(false);
  protected readonly slugError = computed(() => {
    if (this.taken()) return this.i18n.t('cms.post.slugTaken');
    if (!this.slug()) return null;
    return POST_SLUG_RE.test(this.slug()) && this.slug().length <= CMS_LIMITS.slugMax ? null : this.i18n.t('cms.post.slugInvalid');
  });
  protected readonly path = computed(() =>
    postPublicPath(this.d.kind, this.slug() || '…', this.d.categories.find((c) => c.id === this.categoryId())?.slug ?? null));
  protected readonly valid = computed(() => !!this.title().ar.trim() && !!this.slug() && !this.slugError() && (this.d.kind === 'blog' || this.categoryId() !== null));
  protected readonly catName = (id: unknown): string => {
    const c = this.d.categories.find((x) => x.id === id);
    return c ? this.i18n.l(c.name) || c.slug : '';
  };

  protected setTitle(t: L): void {
    this.title.set(t);
    if (!this.slugTouched()) this.slug.set(slugify(t.en));
  }

  protected onSlug(v: string): void {
    this.slugTouched.set(true);
    this.taken.set(false);
    this.slug.set(v.trim().toLowerCase());
  }

  protected async save(): Promise<void> {
    if (!this.valid() || this.busy()) return;
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const t = this.title();
      const rec = await firstValueFrom(this.model.create(POST_MODEL, {
        kind: this.d.kind, slug: this.slug(), title: { ar: t.ar.trim(), en: t.en.trim() }, ...(this.d.kind === 'help' ? { categoryId: this.categoryId() } : {}),
      }));
      this.ctx.close({ id: rec.id });
    } catch (e) {
      if (slugTakenError(e)) this.taken.set(true);
      else this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}

export interface CategoryDialogData {
  kind: CmsPostKind;
  row: CategoryRow | null;
  /** the next free position for a new category */
  nextSort: number;
}

/** «قسم جديد» / «تعديل القسم»: a help-center section — its name and description in both languages, address, icon, order. */
@Component({
  selector: 'ecms-category-dialog',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiError, TuiInput, TuiInputNumber, TuiLabel, LabelFor, TuiSwitch, TuiTextfield, BilingualText, IconField],
  template: `
    <div class="dialog-form">
      <ecms-bilingual-text [label]="'cms.category.name' | transloco" [value]="name()" [max]="80" [required]="true" path="category.name"
                           [missing]="{ ar: !name().ar.trim(), en: !name().en.trim() }" (valueChange)="setName($event)" />
      <ecms-bilingual-text kind="textarea" [label]="'cms.category.description' | transloco" [value]="description()" [max]="300" path="category.description"
                           (valueChange)="description.set($event)" />
      <div class="form-grid">
        <div class="field">
          <tui-textfield iconStart="@tui.link" [invalid]="!!slugError()">
            <label tuiLabel>{{ 'cms.page.slug' | transloco }}</label>
            <input tuiInput dir="ltr" autocomplete="off" spellcheck="false" [ngModel]="slug()" (ngModelChange)="onSlug($event)" data-testid="cms-category-slug" />
          </tui-textfield>
          @if (slugError()) { <tui-error [error]="slugError()" /> } @else { <small class="field-hint"><bdi dir="ltr">/help/{{ slug() || '…' }}</bdi></small> }
        </div>
        <tui-textfield>
          <label tuiLabel>{{ 'cms.category.sort' | transloco }}</label>
          <input tuiInputNumber [min]="0" [max]="1000" [ngModel]="sort()" (ngModelChange)="sort.set($event ?? 0)" />
        </tui-textfield>
      </div>
      <ecms-icon-field [label]="'cms.category.icon' | transloco" [value]="icon()" [allowNone]="true" (valueChange)="icon.set($event)" />
      @if (ctx.data.row) {
        <label class="switch"><input tuiSwitch type="checkbox" [ngModel]="active()" (ngModelChange)="active.set(!!$event)" />
          <span class="sw-text">{{ 'cms.category.active' | transloco }}<small>{{ 'cms.category.activeHint' | transloco }}</small></span></label>
      }
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" [disabled]="busy()" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="button" appearance="accent" [loading]="busy()" [disabled]="!valid()" (click)="save()" data-testid="cms-category-save">{{ 'common.save' | transloco }}</button>
      </div>
    </div>
  `,
  styles: `
    .switch { display: flex; align-items: flex-start; gap: var(--ecms-space-2); cursor: pointer; }
    .sw-text { display: flex; flex-direction: column; gap: 2px; }
    .sw-text small { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .field-hint { text-align: start; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CategoryDialog {
  protected readonly ctx = dialogContext<CategoryDialogData, { saved: true }>();
  private readonly model = inject(ModelApi);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  private readonly row = this.ctx.data.row;
  protected readonly name = signal<L>(this.row?.name ?? { ar: '', en: '' });
  protected readonly description = signal<L>(this.row?.description ?? { ar: '', en: '' });
  protected readonly slug = signal(this.row?.slug ?? '');
  private readonly slugTouched = signal(!!this.row);
  protected readonly icon = signal<string | null>(this.row?.icon ?? null);
  protected readonly sort = signal(this.row?.sort ?? this.ctx.data.nextSort);
  protected readonly active = signal(this.row?.active ?? true);
  protected readonly busy = signal(false);
  private readonly taken = signal(false);
  protected readonly slugError = computed(() => {
    if (this.taken()) return this.i18n.t('cms.category.slugTaken');
    if (!this.slug()) return null;
    return POST_SLUG_RE.test(this.slug()) ? null : this.i18n.t('cms.post.slugInvalid');
  });
  protected readonly valid = computed(() => !!this.name().ar.trim() && !!this.slug() && !this.slugError());

  protected setName(v: L): void {
    this.name.set(v);
    if (!this.slugTouched()) this.slug.set(slugify(v.en));
  }

  protected onSlug(v: string): void {
    this.slugTouched.set(true);
    this.taken.set(false);
    this.slug.set(v.trim().toLowerCase());
  }

  protected async save(): Promise<void> {
    if (!this.valid() || this.busy()) return;
    const trim = (l: L): L => ({ ar: l.ar.trim(), en: l.en.trim() });
    const values: Record<string, unknown> = {
      kind: this.ctx.data.kind, name: trim(this.name()), description: trim(this.description()), slug: this.slug(), icon: this.icon(), sort: this.sort(),
    };
    if (this.row) values['active'] = this.active();
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      if (this.row) await firstValueFrom(this.model.update(CATEGORY_MODEL, this.row.id, values));
      else await firstValueFrom(this.model.create(CATEGORY_MODEL, values));
      this.ctx.close({ saved: true });
    } catch (e) {
      if (slugTakenError(e)) this.taken.set(true);
      else this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
