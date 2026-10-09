import { ChangeDetectionStrategy, Component, computed, input, viewChild } from '@angular/core';
import { provideTranslocoScope } from '@jsverse/transloco';
import { SiteEditor } from '../../../shared/site-editor/site-editor';

/** /admin/content/pages/:id — the page editor (shared/site-editor) on the platform CMS. */
@Component({
  selector: 'ecms-cms-page-edit-page',
  imports: [SiteEditor],
  providers: [provideTranslocoScope('cms')],
  host: { class: 'fill' },
  template: `<ecms-site-editor [pageId]="pageId()" [backLink]="['/content/pages']" />`,
  styles: `:host { display: block; block-size: 100%; }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CmsPageEditPage {
  /** the route's `:id` (withComponentInputBinding) */
  readonly id = input.required<string>();
  protected readonly pageId = computed(() => Number(this.id()));
  private readonly editor = viewChild(SiteEditor);

  /** canDeactivate: save what is pending first */
  canLeave(): Promise<boolean> | boolean {
    return this.editor()?.canLeave() ?? true;
  }
}
