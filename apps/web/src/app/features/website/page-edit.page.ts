import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, viewChild } from '@angular/core';
import { provideTranslocoScope } from '@jsverse/transloco';
import { SiteEditor } from '../../shared/site-editor/site-editor';
import { websiteElementProviders } from './center-editor-api';
import { WEBSITE_BASE } from './website-layout';
import { WebsiteStore } from './website.store';

/**
 * /settings/website/pages/:id — the page editor (shared/site-editor) on a center's website: scope 'center', the
 * CENTER_BLOCK_CATALOG and API.website.* (center-editor-api.ts, provided by the website routes). Full width like the
 * platform CMS editor; «رجوع» goes back to the pages list.
 */
@Component({
  selector: 'ecms-website-page-edit',
  imports: [SiteEditor],
  providers: [...websiteElementProviders(), provideTranslocoScope('cms', 'website')],
  host: { class: 'fill' },
  template: `<ecms-site-editor [pageId]="pageId()" [backLink]="back" />`,
  styles: `:host { display: block; block-size: 100%; }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WebsitePageEditPage {
  /** the route's `:id` (withComponentInputBinding) */
  readonly id = input.required<string>();
  protected readonly pageId = computed(() => Number(this.id()));
  protected readonly back = [WEBSITE_BASE, 'pages'];
  private readonly editor = viewChild(SiteEditor);

  constructor() {
    const store = inject(WebsiteStore);
    // the settings (English on / off, the center's name) and, on the way back, the pages list's states
    void store.ensure();
    inject(DestroyRef).onDestroy(() => void store.refreshPages());
  }

  /** canDeactivate: save what is pending first */
  canLeave(): Promise<boolean> | boolean {
    return this.editor()?.canLeave() ?? true;
  }
}
