import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { TuiSwitch } from '@taiga-ui/kit';
import { CENTER_SEO_LIMITS, type CenterItemSeo } from '@ecms/shared';
import { BilingualText } from '../../shared/site-editor/bilingual-text';

/**
 * SEO-B «محركات البحث» of a course (group_public) or a teacher (teacher_profiles): the page's title and description in
 * search results (≤ 60 / ≤ 160 per language; empty = the page's own title and text) and «إخفاء الصفحة من محركات البحث»
 * (the page stays on the site for visitors; it leaves the sitemap, the lists' JSON-LD and the search results).
 */
@Component({
  selector: 'ecms-item-seo',
  imports: [FormsModule, TranslocoPipe, TuiIcon, TuiSwitch, BilingualText],
  template: `
    <fieldset class="seo" [attr.data-testid]="testId()">
      <legend><tui-icon icon="@tui.search" aria-hidden="true" />{{ 'website.itemSeo.title' | transloco }}</legend>
      <small class="hint">{{ 'website.itemSeo.hint' | transloco }}</small>
      <ecms-bilingual-text [label]="'website.itemSeo.seoTitle' | transloco" [value]="value().title" [max]="limits.titleMax" [path]="testId() + '.seoTitle'"
                           [testId]="testId() + '-title'" (valueChange)="patch({ title: $event })" />
      <ecms-bilingual-text kind="textarea" [label]="'website.itemSeo.description' | transloco" [value]="value().description" [max]="limits.descriptionMax"
                           [path]="testId() + '.seoDescription'" [testId]="testId() + '-description'" (valueChange)="patch({ description: $event })" />
      <label class="switch">
        <input tuiSwitch type="checkbox" [ngModel]="value().noindex" (ngModelChange)="patch({ noindex: !!$event })" [attr.data-testid]="testId() + '-noindex'" />
        <span class="sw-text">{{ 'website.itemSeo.noindex' | transloco }}<small>{{ 'website.itemSeo.noindexHint' | transloco }}</small></span>
      </label>
    </fieldset>
  `,
  styles: `
    .seo { display: flex; flex-direction: column; gap: var(--ecms-space-3); margin: 0; padding: var(--ecms-space-3) 0 0; border: 0; border-block-start: 1px solid var(--ecms-border); }
    legend { display: inline-flex; align-items: center; gap: 6px; padding: 0; font-weight: 600; }
    .hint { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .switch { display: flex; align-items: flex-start; gap: var(--ecms-space-2); cursor: pointer; }
    .sw-text { display: flex; flex-direction: column; gap: 2px; }
    .sw-text small { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ItemSeo {
  readonly value = input.required<CenterItemSeo>();
  readonly testId = input('item-seo');
  readonly valueChange = output<CenterItemSeo>();
  protected readonly limits = CENTER_SEO_LIMITS;

  protected patch(p: Partial<CenterItemSeo>): void {
    this.valueChange.emit({ ...this.value(), ...p });
  }
}
