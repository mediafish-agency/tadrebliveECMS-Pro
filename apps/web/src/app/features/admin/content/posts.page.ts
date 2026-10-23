import { ChangeDetectionStrategy, Component, Injector, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiTabs } from '@taiga-ui/kit';
import { TID, type CmsPostKind, type Domain } from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { AuthService } from '../../../core/auth/auth.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { PageHeader } from '../../../core/ui/page-header';
import { ListView } from '../../../engine/list/list-view';
import { CATEGORY_MODEL, POST_MODEL, loadCategories, type CategoryRow } from './categories';
import { CategoryDialog, NewPostDialog, type CategoryDialogData, type NewPostData } from './post-dialogs';

type Tab = 'posts' | 'categories';

/**
 * /admin/content/blog «المدونة» and /admin/content/help «مركز المساعدة»: the posts of the section (the engine list of
 * `cms-post`: search, filters, status), «مقال جديد», a row opens the post editor. The help center also lists its
 * sections («الأقسام», `cms-category`): each article lives at /help/<section>/<article>.
 */
@Component({
  selector: 'ecms-cms-posts-page',
  imports: [TranslocoPipe, TuiButton, TuiIcon, TuiTabs, PageHeader, ListView],
  providers: [provideTranslocoScope('cms')],
  template: `
    <section class="page">
      <ecms-page-header [title]="('cms.posts.title.' + kind) | transloco" [subtitle]="('cms.posts.subtitle.' + kind) | transloco">
        @if (tab() === 'posts' && canCreatePost()) {
          <button tuiButton type="button" appearance="accent" iconStart="@tui.plus" [attr.data-testid]="CMS_TID.newPost" (click)="newPost()">{{ ('cms.posts.new.' + kind) | transloco }}</button>
        } @else if (tab() === 'categories' && canCreateCategory()) {
          <button tuiButton type="button" appearance="accent" iconStart="@tui.plus" (click)="editCategory(null)">{{ 'cms.category.new' | transloco }}</button>
        }
      </ecms-page-header>
      @if (kind === 'help') {
        <tui-tabs class="tabs" role="tablist" [activeItemIndex]="tabs.indexOf(tab())" (activeItemIndexChange)="tab.set(tabs[$event]!)">
          @for (t of tabs; track t) {
            <button tuiTab type="button" role="tab" [attr.aria-selected]="tab() === t" [id]="'help-tab-' + t" aria-controls="help-panel">{{ ('cms.posts.tab.' + t) | transloco }}</button>
          }
        </tui-tabs>
      }
      <div id="help-panel" [attr.role]="kind === 'help' ? 'tabpanel' : null" [attr.aria-labelledby]="kind === 'help' ? 'help-tab-' + tab() : null">
        @if (tab() === 'posts') {
          @if (kind === 'help' && !categories().length && categoriesLoaded()) {
            <p class="notice warn"><tui-icon icon="@tui.folder-plus" /><span>{{ 'cms.posts.noCategories' | transloco }}</span></p>
          }
          <div class="card flush">
            <ecms-list-view [model]="postModel" [embedded]="true" [createAction]="false" [domain]="postDomain" [columns]="postColumns" [refresh]="version()"
                            (rowOpen)="openPost($event.id)" />
          </div>
        } @else {
          <p class="notice"><tui-icon icon="@tui.info" /><span>{{ 'cms.category.hint' | transloco }}</span></p>
          <div class="card flush">
            <ecms-list-view [model]="categoryModel" [embedded]="true" [createAction]="false" [domain]="postDomain" [refresh]="version()"
                            (rowOpen)="editCategory($event)" />
          </div>
        }
      </div>
    </section>
  `,
  styles: `.tabs { border-block-end: 1px solid var(--ecms-border); }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CmsPostsPage {
  protected readonly CMS_TID = TID.cms;
  protected readonly kind = (inject(ActivatedRoute).snapshot.data['kind'] as CmsPostKind) ?? 'blog';
  protected readonly postModel = POST_MODEL;
  protected readonly categoryModel = CATEGORY_MODEL;
  protected readonly postDomain: Domain = ['kind', '=', this.kind];
  /** what an owner scans for (the address lives in the editor): the title, the section or tags, the state, the date */
  protected readonly postColumns = this.kind === 'help'
    ? ['titleAr', 'categoryId', 'status', 'publishedAt']
    : ['titleAr', 'tags', 'status', 'publishedAt'];
  protected readonly tabs: readonly Tab[] = ['posts', 'categories'];
  protected readonly tab = signal<Tab>('posts');
  protected readonly version = signal(0);
  protected readonly categories = signal<CategoryRow[]>([]);
  protected readonly categoriesLoaded = signal(false);

  private readonly auth = inject(AuthService);
  private readonly model = inject(ModelApi);
  private readonly router = inject(Router);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  private readonly injector = inject(Injector);
  protected readonly canCreatePost = computed(() => (this.auth.user(), this.auth.can(`${POST_MODEL}:create`)));
  protected readonly canCreateCategory = computed(() => (this.auth.user(), this.auth.can(`${CATEGORY_MODEL}:create`)));
  private readonly canUpdateCategory = computed(() => (this.auth.user(), this.auth.can(`${CATEGORY_MODEL}:update`)));

  constructor() {
    if (this.kind === 'help') void this.loadCategories();
  }

  private async loadCategories(): Promise<void> {
    try {
      this.categories.set(await loadCategories(this.model, this.kind));
    } catch {
      this.categories.set([]);
    } finally {
      this.categoriesLoaded.set(true);
    }
  }

  protected openPost(id: number): void {
    void this.router.navigate(['/content', this.kind, id]);
  }

  protected async newPost(): Promise<void> {
    if (this.kind === 'help' && !this.categoriesLoaded()) await this.loadCategories();
    const created = await this.dialogs.open<{ id: number }, NewPostData>(NewPostDialog, {
      data: { kind: this.kind, categories: this.categories() }, label: this.i18n.t(`cms.posts.new.${this.kind}`), size: 'm', injector: this.injector,
    });
    if (!created) return;
    this.toast.success(this.i18n.t('cms.post.created'));
    this.openPost(created.id);
  }

  protected async editCategory(rec: Record<string, unknown> | null): Promise<void> {
    if (rec && !this.canUpdateCategory()) return;
    const row = rec ? (this.categories().find((c) => c.id === rec['id']) ?? (await this.fetchCategory(rec['id'] as number))) : null;
    if (rec && !row) return;
    const res = await this.dialogs.open<{ saved: true }, CategoryDialogData>(CategoryDialog, {
      data: { kind: this.kind, row, nextSort: Math.max(0, ...this.categories().map((c) => c.sort)) + 10 },
      label: this.i18n.t(row ? 'cms.category.editTitle' : 'cms.category.new'), size: 'm', injector: this.injector,
    });
    if (!res) return;
    this.toast.success(this.i18n.t('common.saved'));
    this.version.update((n) => n + 1);
    void this.loadCategories();
  }

  /** an archived category is not in the loaded list: read it on its own */
  private async fetchCategory(id: number): Promise<CategoryRow | null> {
    const all = await loadCategories(this.model, this.kind, true).catch(() => []);
    return all.find((c) => c.id === id) ?? null;
  }
}
