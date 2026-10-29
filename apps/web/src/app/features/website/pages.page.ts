import { ChangeDetectionStrategy, Component, Injector, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiHint, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import {
  CENTER_PAGE_KINDS, CENTER_PAGE_TITLES, CENTER_SITE_LIMITS, TID, type CenterPageKind, type CenterSitePageListItem,
} from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe, LabelPipe, NumPipe } from '../../core/i18n/pipes';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { PublishChip } from '../../shared/site-editor/editor-ui';
import { EmptyState } from '../../shared/ui/empty-state';
import { centerPublicPath } from './center-editor-api';
import { WebsiteNewPageDialog } from './new-page.dialog';
import { StarterDialog, type StarterDialogResult } from './starter.dialog';
import { websiteAccess } from './website-access';
import { WEBSITE_BASE } from './website-layout';
import { WebsiteApi } from './website-api';
import { WebsiteStore } from './website.store';

/** The fixed page kinds in the site's order (home first); `custom` pages follow by address. */
const FIXED_KINDS = CENTER_PAGE_KINDS.filter((k): k is Exclude<CenterPageKind, 'custom'> => k !== 'custom');

/** The pages list in the site's order: the fixed kinds as CENTER_PAGE_KINDS lists them, then the custom pages by address. */
export function sortCenterPages(list: readonly CenterSitePageListItem[]): CenterSitePageListItem[] {
  const rank = (p: CenterSitePageListItem) => (p.kind === 'custom' ? FIXED_KINDS.length : FIXED_KINDS.indexOf(p.kind as Exclude<CenterPageKind, 'custom'>));
  return [...list].sort((a, b) => rank(a) - rank(b) || a.slug.localeCompare(b.slug) || a.id - b.id);
}

/** Fixed pages the site does not have yet (offered as «إضافة»). */
export function missingFixedKinds(list: readonly CenterSitePageListItem[]): Exclude<CenterPageKind, 'custom'>[] {
  const have = new Set(list.filter((p) => p.status !== 'archived').map((p) => p.kind));
  return FIXED_KINDS.filter((k) => !have.has(k));
}

/**
 * «الصفحات»: every page of the site (fixed pages in the site's order, then the custom pages at /p/<address>, at most
 * 20) with its address, publish state, last edit and languages; a row opens the page editor. «صفحة جديدة» adds a
 * custom page; a fixed page the site lacks can be added; a custom page can be deleted (archived).
 */
@Component({
  selector: 'ecms-website-pages',
  imports: [TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiHint, TuiIcon, AppDatePipe, LabelPipe, NumPipe, EmptyState, PublishChip],
  template: `
    <section class="card flush" [attr.data-testid]="TID.website.area('pages')">
      <header class="section-header pad">
        <span class="section-icon"><tui-icon icon="@tui.files" /></span>
        <div class="heads"><h2>{{ 'website.nav.pages' | transloco }}</h2>
          <div class="hint">{{ 'website.pages.hint' | transloco }} · {{ 'website.pages.customCount' | transloco: { n: (store.customPages().length | num), max: (maxCustom | num) } }}</div></div>
        @if (canEdit()) {
          <div class="actions">
            <button tuiButton type="button" appearance="accent" size="m" iconStart="@tui.plus" [disabled]="store.customPages().length >= maxCustom || !store.pages()"
                    [attr.data-testid]="TID.website.newPage" (click)="create()">{{ 'website.pages.new' | transloco }}</button>
          </div>
        }
      </header>
      @if (store.pages() === null) {
        @if (store.load() === 'failed' || store.unavailable()) { <ecms-empty-state icon="cloud-off" [title]="'website.pages.loadError' | transloco" /> }
      } @else if (!rows().length) {
        <ecms-empty-state icon="file-text" [title]="'website.pages.empty' | transloco" [message]="'website.pages.emptyHint' | transloco">
          @if (canEdit()) {
            <button tuiButton type="button" appearance="accent" iconStart="@tui.wand-sparkles" [attr.data-testid]="TID.website.starter" (click)="starter()">
              {{ 'website.starter.create' | transloco }}</button>
          }
        </ecms-empty-state>
      } @else {
        <div class="table-wrap">
          <table class="simple rows">
            <thead><tr>
              <th>{{ 'cms.pages.col.title' | transloco }}</th><th>{{ 'cms.pages.col.status' | transloco }}</th>
              <th>{{ 'cms.pages.col.updated' | transloco }}</th><th>{{ 'cms.pages.col.langs' | transloco }}</th><th class="act"><span class="sr">{{ 'common.actions' | transloco }}</span></th>
            </tr></thead>
            <tbody>
              @for (p of rows(); track p.id) {
                <tr tabindex="0" [attr.data-testid]="TID.website.pageRow(p.id)" (click)="open(p)" (keydown.enter)="open(p)">
                  <td><div class="t">
                    <span class="name">{{ (p.title | l) || (kindTitles[p.kind] | l) }}</span>
                    <bdi dir="ltr" class="path">{{ pathOf(p) ?? '—' }}</bdi>
                  </div></td>
                  <td><ecms-publish-chip [state]="p.publishState" /></td>
                  <td class="date">{{ p.draftUpdatedAt | appDate: 'datetime' }}</td>
                  <td><span class="langs">@for (l of p.langs; track l) { <span tuiBadge size="s" appearance="neutral">{{ l === 'ar' ? 'ع' : 'EN' }}</span> }</span></td>
                  <td class="act">
                    @if (canDelete(p)) {
                      <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.trash-2" [tuiHint]="'common.delete' | transloco"
                              (click)="$event.stopPropagation(); remove(p)" (keydown.enter)="$event.stopPropagation()">{{ 'common.delete' | transloco }}</button>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </section>

    @if (canEdit() && missing().length && rows().length) {
      <section class="card" [attr.data-testid]="TID.website.area('add-pages')">
        <header class="section-header">
          <span class="section-icon"><tui-icon icon="@tui.file-plus" /></span>
          <div class="heads"><h2>{{ 'website.pages.missingTitle' | transloco }}</h2><div class="hint">{{ 'website.pages.missingHint' | transloco }}</div></div>
        </header>
        <div class="missing">
          @for (k of missing(); track k) {
            <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.plus" [loading]="adding() === k" [disabled]="!!adding()"
                    [attr.data-testid]="TID.website.newPage + '-' + k" (click)="addFixed(k)">{{ kindTitles[k] | l }}</button>
          }
        </div>
      </section>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 12px; }
    .flush { padding: 0; overflow: hidden; }
    .pad { padding: var(--ecms-space-4) var(--ecms-space-5) var(--ecms-space-3); margin: 0; }
    .rows tbody tr { cursor: pointer; }
    .rows tbody tr:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: -2px; }
    .t { display: flex; flex-direction: column; gap: 2px; }
    .name { font-weight: 500; }
    .path { align-self: flex-start; font: var(--ecms-font-caption); color: var(--ecms-text-3); }
    .date { white-space: nowrap; color: var(--ecms-text-2); }
    .langs { display: inline-flex; gap: 4px; }
    .act { inline-size: 1%; text-align: end; }
    .sr { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
    .missing { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    @media (max-width: 719.98px) {
      .pad { padding: var(--ecms-space-4); flex-wrap: wrap; }
      .pad .heads { flex: 1 1 200px; min-inline-size: 0; }
      .pad .actions { inline-size: 100%; margin-inline-start: 0; }
      .rows thead { display: none; }
      .rows tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px var(--ecms-space-3); padding: var(--ecms-space-3) var(--ecms-space-4);
        border-block-end: 1px solid var(--ecms-border); }
      .rows td { border: 0; padding: 0; }
      .rows td:first-child { grid-column: 1 / -1; }
      .rows td.act { grid-column: 2; grid-row: 1; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WebsitePagesPage {
  protected readonly TID = TID;
  protected readonly store = inject(WebsiteStore);
  private readonly api = inject(WebsiteApi);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  private readonly injector = inject(Injector);
  protected readonly kindTitles = CENTER_PAGE_TITLES;
  protected readonly maxCustom = CENTER_SITE_LIMITS.maxCustomPages;
  protected readonly pathOf = centerPublicPath;
  protected readonly canEdit = computed(() => websiteAccess(this.auth.user()).edit);
  private readonly canPublish = computed(() => websiteAccess(this.auth.user()).publish);
  /** a custom page; one on the live site comes off it, so that needs site:publish too (A5) */
  protected canDelete(p: CenterSitePageListItem): boolean {
    return this.canEdit() && p.kind === 'custom' && (p.publishedVersionId === null || this.canPublish());
  }
  protected readonly rows = computed(() => sortCenterPages((this.store.pages() ?? []).filter((p) => p.status !== 'archived')));
  protected readonly missing = computed(() => missingFixedKinds(this.store.pages() ?? []));
  protected readonly adding = signal<string | null>(null);

  protected open(p: CenterSitePageListItem): void {
    void this.router.navigate([WEBSITE_BASE, 'pages', p.id]);
  }

  protected async create(): Promise<void> {
    const created = await this.dialogs.open<{ id: number }>(WebsiteNewPageDialog, { label: this.i18n.t('website.pages.newTitle'), size: 'm', injector: this.injector });
    if (!created) return;
    this.toast.success(this.i18n.t('cms.pages.created'));
    void this.store.refreshPages();
    void this.router.navigate([WEBSITE_BASE, 'pages', created.id]);
  }

  protected async addFixed(kind: Exclude<CenterPageKind, 'custom'>): Promise<void> {
    this.adding.set(kind);
    try {
      const page = await firstValueFrom(this.api.createPage({ kind, title: CENTER_PAGE_TITLES[kind] }));
      await this.store.refreshPages();
      void this.router.navigate([WEBSITE_BASE, 'pages', page.id]);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.adding.set(null);
    }
  }

  protected async remove(p: CenterSitePageListItem): Promise<void> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('website.pages.deleteTitle'), message: `${this.i18n.l(p.title)}\n${this.i18n.t('website.pages.deleteMessage')}`,
      confirmText: this.i18n.t('common.delete'), danger: true, icon: 'trash-2',
    });
    if (!ok) return;
    try {
      await firstValueFrom(this.api.deletePage(p.id));
      this.toast.success(this.i18n.t('website.pages.deleted'));
      await this.store.refreshPages();
    } catch (e) {
      this.toast.error(e);
    }
  }

  protected async starter(): Promise<void> {
    const res = await this.dialogs.open<StarterDialogResult>(StarterDialog, {
      label: this.i18n.t('website.starter.title'), size: 'l', injector: this.injector,
    });
    if (res?.done) void this.store.refreshPages();
  }
}
