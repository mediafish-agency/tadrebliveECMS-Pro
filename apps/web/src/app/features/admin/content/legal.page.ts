import { ChangeDetectionStrategy, Component, Injector, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { firstValueFrom } from 'rxjs';
import type { CmsPageListItem } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { AppDatePipe } from '../../../core/i18n/pipes';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { PageHeader } from '../../../core/ui/page-header';
import { PublishChip } from '../../../shared/site-editor/editor-ui';
import { pagePublicPath } from '../../../shared/site-editor/links';
import { EmptyState } from '../../../shared/ui/empty-state';
import { CmsApi } from './cms-api';
import { injectCmsAccess } from './global-frame';
import { NewPageDialog, type NewPageDialogData } from './new-page.dialog';

/**
 * /admin/content/legal «الصفحات القانونية»: the terms, privacy, refund and cookies pages (kind `legal`, at
 * /legal/<name>) with their version — recorded with each signup's consent — and their effective date (the date the
 * live version was published). A page opens in the page editor, where its version is changed («الصفحة» tab).
 */
@Component({
  selector: 'ecms-cms-legal-page',
  imports: [RouterLink, TranslocoPipe, TuiButton, TuiIcon, TuiLoader, AppDatePipe, EmptyState, PageHeader, PublishChip],
  providers: [provideTranslocoScope('cms')],
  template: `
    <section class="page narrow">
      <ecms-page-header [title]="'cms.legal.title' | transloco" [subtitle]="'cms.legal.subtitle' | transloco">
        @if (access.edit()) {
          <button tuiButton type="button" appearance="secondary" iconStart="@tui.plus" (click)="create()">{{ 'cms.legal.new' | transloco }}</button>
        }
      </ecms-page-header>
      <p class="notice"><tui-icon icon="@tui.scale" /><span>{{ 'cms.legal.versionNote' | transloco }}</span></p>
      <tui-loader [loading]="loading()" [overlay]="true">
        @if (error()) {
          <div class="card"><ecms-empty-state icon="cloud-off" [title]="'cms.pages.loadError' | transloco" [message]="'errors.generic' | transloco">
            <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" (click)="load()">{{ 'common.retry' | transloco }}</button>
          </ecms-empty-state></div>
        } @else if (!loading() && !rows().length) {
          <div class="card"><ecms-empty-state icon="scale" [title]="'cms.legal.empty' | transloco" /></div>
        } @else {
          <ul class="list" role="list">
            @for (p of rows(); track p.id) {
              <li class="card item">
                <div class="main">
                  <a class="name" [routerLink]="['/content/pages', p.id]">{{ i18n.l(p.title) || p.slug }}</a>
                  <bdi dir="ltr" class="path">{{ path(p) }}</bdi>
                </div>
                <dl class="facts">
                  <div><dt>{{ 'cms.legal.version' | transloco }}</dt><dd><bdi dir="ltr">{{ version(p) }}</bdi></dd></div>
                  <div><dt>{{ 'cms.legal.effective' | transloco }}</dt>
                    <dd>@if (p.publishedAt) { {{ p.publishedAt | appDate }} } @else { <span class="muted">{{ 'cms.legal.notPublished' | transloco }}</span> }</dd></div>
                </dl>
                <ecms-publish-chip [state]="p.publishState" />
                <a tuiButton appearance="secondary" size="s" iconStart="@tui.pencil" [routerLink]="['/content/pages', p.id]" [attr.data-testid]="'cms-page-' + p.id">{{ 'common.edit' | transloco }}</a>
              </li>
            }
          </ul>
        }
      </tui-loader>
    </section>
  `,
  styles: `
    .list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .item { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3) var(--ecms-space-5); }
    .main { flex: 1 1 200px; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .name { font: var(--ecms-font-subheading); color: var(--ecms-text); text-decoration: none; }
    .name:hover { color: var(--ecms-link); text-decoration: underline; }
    .path { font: var(--ecms-font-caption); color: var(--ecms-text-3); text-align: start; }
    .facts { display: flex; gap: var(--ecms-space-5); margin: 0; }
    .facts div { display: flex; flex-direction: column; gap: 2px; }
    dt { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    dd { margin: 0; font: var(--ecms-font-body); font-weight: 500; }
    .muted { color: var(--ecms-text-3); font-weight: 400; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CmsLegalPage {
  private readonly api = inject(CmsApi);
  private readonly router = inject(Router);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly toast = inject(Toast);
  private readonly injector = inject(Injector);
  protected readonly i18n = inject(I18nService);
  protected readonly access = injectCmsAccess();
  private readonly pages = signal<CmsPageListItem[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal(false);
  protected readonly rows = computed(() => this.pages().filter((p) => p.kind === 'legal'));
  protected readonly path = (p: CmsPageListItem) => pagePublicPath(p) ?? '';

  constructor() {
    void this.load();
  }

  /** the version of each legal page (CmsPageListItem has none: read from the page itself) */
  private readonly versions = signal<ReadonlyMap<number, string | null>>(new Map());

  protected version(p: CmsPageListItem): string {
    return this.versions().get(p.id) ?? '—';
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(false);
    try {
      const pages = await firstValueFrom(this.api.pages());
      this.pages.set(pages);
      const legal = pages.filter((p) => p.kind === 'legal');
      const dtos = await Promise.all(legal.map((p) => firstValueFrom(this.api.page(p.id)).catch(() => null)));
      this.versions.set(new Map(dtos.filter((d) => !!d).map((d) => [d!.id, d!.legalVersion] as const)));
    } catch {
      this.error.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  protected async create(): Promise<void> {
    const created = await this.dialogs.open<{ id: number }, NewPageDialogData>(NewPageDialog, {
      data: { kind: 'legal' }, label: this.i18n.t('cms.legal.new'), size: 'm', injector: this.injector,
    });
    if (!created) return;
    this.toast.success(this.i18n.t('cms.pages.created'));
    void this.router.navigate(['/content/pages', created.id]);
  }
}
