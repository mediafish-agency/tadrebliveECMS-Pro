import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, Injector, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { BreakpointObserver } from '@angular/cdk/layout';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiDataList, TuiDropdown, TuiError, TuiHint, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiChevron, TuiChip, TuiSegmented, TuiSelect, TuiSwitch, TuiTabs } from '@taiga-ui/kit';
import { catchError, firstValueFrom, map, throwError } from 'rxjs';
import { CMS_LIMITS, TID, mediaHref, type CmsPostKind, type L, type Lang } from '@ecms/shared';
import { AppContext } from '../../../core/context/app-context';
import { ModelApi } from '../../../core/api/model-api.service';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { BilingualText } from '../../../shared/site-editor/bilingual-text';
import { httpStatus } from '../../../shared/site-editor/draft-saver';
import { PublishChip, SaveStateLine } from '../../../shared/site-editor/editor-ui';
import { MediaField } from '../../../shared/site-editor/media-field';
import { MarkdownPreview } from '../../../shared/site-editor/markdown-preview';
import { MediaStore, variantFor } from '../../../shared/site-editor/media-store';
import { PreviewTokenKeeper } from '../../../shared/site-editor/preview';
import { PreviewPane } from '../../../shared/site-editor/preview-pane';
import { PublishDialog, type PublishDialogData, type PublishDialogResult } from '../../../shared/site-editor/publish.dialog';
import { SeoPanel } from '../../../shared/site-editor/seo-panel';
import { ShareDialog, type ShareDialogData } from '../../../shared/site-editor/share.dialog';
import { EmptyState } from '../../../shared/ui/empty-state';
import { CmsApi } from './cms-api';
import { loadCategories, postPublicPath, type CategoryRow } from './categories';
import { injectCmsAccess } from './global-frame';
import { liveSeoDefaults } from './platform-editor-api';
import { POST_LIMITS, POST_SLUG_RE, POST_TAG_RE, PostEditorState, postPublishIssues } from './post-editor.state';
import { LabelFor } from '../../../shared/site-editor/label-for';

type Tab = 'content' | 'settings' | 'seo';
type Pane = 'edit' | 'preview';

/**
 * /admin/content/blog/:id and /admin/content/help/:id — a blog post or a help article: title, summary and the Markdown
 * body with its toolbar (bold, headings, lists, quote, link, image from the library, callout) in Arabic and English,
 * then its address, category / tags, cover and SEO; the draft autosaves with If-Match; «نشر» checks it first and can
 * schedule it. The live preview (the same sandboxed iframe as the pages) shows the post as the site renders it.
 */
@Component({
  selector: 'ecms-cms-post-edit-page',
  imports: [
    FormsModule, RouterLink, TranslocoPipe, TuiButton, TuiChevron, TuiChip, TuiDataList, TuiDropdown, TuiError, TuiHint, TuiIcon, TuiInput, TuiLabel, LabelFor, TuiLoader, TuiSegmented,
    TuiSelect, TuiSwitch, TuiTabs, TuiTextfield, BilingualText, EmptyState, MarkdownPreview, MediaField, PreviewPane, PublishChip, SaveStateLine, SeoPanel,
  ],
  providers: [provideTranslocoScope('cms'), MediaStore],
  host: { class: 'fill', '(document:keydown)': 'shortcut($event)', '(window:beforeunload)': 'beforeUnload($event)' },
  template: `
    @if (state.loadError(); as err) {
      <ecms-empty-state icon="file-x" [title]="'cms.post.loadError' | transloco" [message]="loadMessage(err)">
        <a tuiButton appearance="secondary" [routerLink]="backLink()">{{ 'cms.editor.back' | transloco }}</a>
        <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" (click)="state.reload()">{{ 'common.retry' | transloco }}</button>
      </ecms-empty-state>
    } @else {
      <header class="top">
        <a tuiIconButton appearance="flat" size="s" iconStart="@tui.arrow-left" class="back" [routerLink]="backLink()">{{ 'cms.editor.back' | transloco }}</a>
        <div class="ttl">
          <h1>{{ title() || ('cms.post.untitled' | transloco) }}</h1>
          <span class="path">{{ ('cms.post.kind.' + kind()) | transloco }}@if (path()) { · <bdi dir="ltr">{{ path() }}</bdi> }</span>
        </div>
        <ecms-publish-chip [state]="state.publishState()" [at]="state.post()?.publishAt ?? null" [testId]="true" />
        <ecms-save-state [state]="state.saver.state()" />
        @if (previewOn()) {
          <button tuiIconButton type="button" appearance="secondary" size="s" iconStart="@tui.smartphone" class="share" [tuiHint]="'cms.editor.share' | transloco"
                  [disabled]="!state.draft()" [attr.data-testid]="TID.cms.shareLink" (click)="share()">{{ 'cms.editor.share' | transloco }}</button>
        }
        @if (access.publish()) {
          <button tuiButton type="button" appearance="accent" size="s" iconStart="@tui.send" class="pub" [disabled]="!state.draft() || state.saver.state() === 'stale'"
                  [attr.data-testid]="TID.cms.publish" (click)="publish()">{{ 'cms.editor.publish' | transloco }}</button>
        }
      </header>
      @if (state.saver.state() === 'stale') {
        <div class="notice warn banner" role="alert" [attr.data-testid]="TID.cms.stale">
          <tui-icon icon="@tui.triangle-alert" /><span>{{ 'cms.save.staleMessage' | transloco }}</span>
          <button tuiButton type="button" size="s" appearance="secondary" (click)="reloadAfterConflict()">{{ 'cms.save.reload' | transloco }}</button>
        </div>
      } @else if (state.saver.state() === 'invalid' || state.problems().length) {
        <div class="notice bad banner" role="alert"><tui-icon icon="@tui.circle-alert" /><span>{{ 'cms.post.problems' | transloco }}</span></div>
      } @else if (state.publishState() === 'scheduled') {
        <!-- the publish job publishes the body as it is at the time: say so while editing -->
        <div class="notice info banner" role="status"><tui-icon icon="@tui.calendar-clock" /><span>{{ 'cms.editor.scheduledNote' | transloco }}</span></div>
      }
      @if (narrow()) {
        <tui-segmented size="s" class="panes" [activeItemIndex]="pane() === 'edit' ? 0 : 1" (activeItemIndexChange)="pane.set($event === 0 ? 'edit' : 'preview')">
          <button type="button">{{ 'cms.post.pane.edit' | transloco }}</button><button type="button">{{ 'cms.post.pane.preview' | transloco }}</button>
        </tui-segmented>
      }

      <div class="body">
        @if (state.draft(); as d) {
          <div class="grid with-preview" [class.narrow]="narrow()" [attr.data-pane]="pane()" [attr.inert]="state.loading() || null">
            <div class="col form">
              <tui-tabs class="tabs" role="tablist" [activeItemIndex]="tabs.indexOf(tab())" (activeItemIndexChange)="tab.set(tabs[$event]!)">
                @for (t of tabs; track t) {
                  <button tuiTab type="button" role="tab" [attr.aria-selected]="tab() === t" [id]="'post-tab-' + t" aria-controls="post-panel">
                    {{ ('cms.post.tab.' + t) | transloco }}
                    @if (t === 'settings' && settingsMissing()) { <span class="dot" aria-hidden="true"></span> }
                  </button>
                }
              </tui-tabs>
              <div class="panel" id="post-panel" role="tabpanel" [attr.aria-labelledby]="'post-tab-' + tab()">
                @if (live() && tab() !== 'seo') {
                  <div class="notice info live"><tui-icon icon="@tui.radio" /><span>{{ 'cms.post.liveNote' | transloco }}</span></div>
                }
                @switch (tab()) {
                  @case ('content') {
                    <ecms-bilingual-text [label]="'cms.post.title' | transloco" [value]="d.title" [max]="limits.titleMax" [required]="true" [readonly]="ro()" path="title"
                                         [missing]="miss(d.title)" (valueChange)="state.patch({ title: $event })" />
                    <ecms-bilingual-text kind="textarea" [label]="'cms.post.excerpt' | transloco" [value]="d.excerpt" [max]="limits.excerptMax" [readonly]="ro()" path="excerpt"
                                         [hint]="'cms.post.excerptHint' | transloco" (valueChange)="state.patch({ excerpt: $event })" />
                    <ecms-bilingual-text kind="markdown" [label]="'cms.post.body' | transloco" [value]="d.bodyMd" [max]="bodyMax" [required]="true" [readonly]="ro()" path="bodyMd"
                                         [missing]="miss(d.bodyMd)" [hint]="'cms.post.bodyHint' | transloco" (valueChange)="state.patch({ bodyMd: $event })" />
                  }
                  @case ('settings') {
                    <!-- the address is applied on Enter / leaving the field (a live post: «تطبيق», confirmed), never per keystroke:
                         a live post's every new address adds 301s from the old one -->
                    <div class="field">
                      <div class="slug-row">
                        <tui-textfield iconStart="@tui.link" class="grow" [invalid]="!slugOk() || !!slugRefused()">
                          <label tuiLabel>{{ 'cms.page.slug' | transloco }}</label>
                          <input tuiInput dir="ltr" autocomplete="off" spellcheck="false" [readOnly]="ro()" [ngModel]="slug()" (ngModelChange)="onSlug($event)"
                                 (change)="slugLeft()" (keydown.enter)="$event.preventDefault(); applySlug()" [attr.data-testid]="TID.cms.field('slug')" />
                        </tui-textfield>
                        @if (!ro() && live() && slugPending()) {
                          <button tuiButton type="button" size="m" appearance="secondary" [disabled]="!slugOk()" [attr.data-testid]="TID.cms.field('slug') + '-apply'"
                                  (click)="applySlug()">{{ 'cms.post.slugApply' | transloco }}</button>
                        }
                      </div>
                      @if (!slugOk()) { <tui-error [error]="'cms.post.slugInvalid' | transloco" /> }
                      @else if (slugRefused()) { <tui-error [error]="'cms.post.slugTaken' | transloco" [attr.data-testid]="TID.cms.field('slug') + '-error'" /> }
                      @else if (live() && slugPending()) { <small class="field-hint warn">{{ 'cms.post.slugPending' | transloco }}</small> }
                      @else { <small class="field-hint">@if (path()) { <bdi dir="ltr">{{ path() }}</bdi> · }{{ (live() ? 'cms.post.slugHint' : 'cms.post.slugHintDraft') | transloco }}</small> }
                    </div>
                    @if (kind() === 'help') {
                      <div class="field">
                        <tui-textfield tuiChevron [stringify]="categoryName" [invalid]="d.categoryId === null">
                          <label tuiLabel>{{ 'cms.post.category' | transloco }}</label>
                          <input tuiSelect [disabled]="ro()" [ngModel]="d.categoryId" (ngModelChange)="state.patch({ categoryId: $event })" [attr.data-testid]="TID.cms.field('categoryId')" />
                          <tui-data-list *tuiDropdown>
                            @for (c of categories(); track c.id) { <button tuiOption type="button" [value]="c.id">{{ i18n.l(c.name) || c.slug }}</button> }
                          </tui-data-list>
                        </tui-textfield>
                        @if (d.categoryId === null) { <small class="field-hint warn">{{ 'cms.post.categoryRequired' | transloco }}</small> }
                      </div>
                    } @else {
                      <div class="field">
                        <span class="label">{{ 'cms.post.tags' | transloco }}</span>
                        <div class="tags">
                          @for (t of d.tags; track t) {
                            <span tuiChip size="s" class="tag"><bdi>{{ t }}</bdi>
                              @if (!ro()) { <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.x" (click)="removeTag(t)">{{ 'common.remove' | transloco }}</button> }
                            </span>
                          } @empty { <span class="muted">{{ 'cms.post.noTags' | transloco }}</span> }
                        </div>
                        @if (!ro() && d.tags.length < limits.tagsMax) {
                          <tui-textfield [invalid]="!!tagError()">
                            <label tuiLabel>{{ 'cms.post.addTag' | transloco }}</label>
                            <input tuiInput autocomplete="off" maxlength="40" [ngModel]="tagText()" (ngModelChange)="tagText.set($event)"
                                   (keydown.enter)="$event.preventDefault(); addTag()" (blur)="addTag()" />
                          </tui-textfield>
                          @if (tagError()) { <tui-error [error]="tagError()" /> } @else { <small class="field-hint">{{ 'cms.post.tagsHint' | transloco }}</small> }
                        }
                      </div>
                      <ecms-bilingual-text [label]="'cms.post.author' | transloco" [value]="d.authorName ?? empty" [max]="limits.authorMax" [readonly]="ro()" path="authorName"
                                           (valueChange)="setAuthor($event)" />
                      <label class="switch">
                        <input tuiSwitch type="checkbox" [disabled]="ro()" [ngModel]="d.featured" (ngModelChange)="state.patch({ featured: !!$event })" />
                        <span class="sw-text">{{ 'cms.post.featured' | transloco }}<small>{{ 'cms.post.featuredHint' | transloco }}</small></span>
                      </label>
                    }
                    <ecms-media-field [label]="'cms.post.cover' | transloco" [value]="d.coverMediaId ? { mediaId: d.coverMediaId } : null" [readonly]="ro()" path="cover"
                                      [hint]="'cms.post.coverHint' | transloco" (valueChange)="state.patch({ coverMediaId: $event?.mediaId ?? null })" />
                    <label class="switch">
                      <input tuiSwitch type="checkbox" [disabled]="ro()" [ngModel]="d.langs.includes('en')" (ngModelChange)="state.setEnglish(!!$event)"
                             [attr.data-testid]="TID.cms.field('page.en')" />
                      <span class="sw-text">{{ 'cms.post.english' | transloco }}<small>{{ 'cms.post.englishHint' | transloco }}</small></span>
                    </label>
                  }
                  @case ('seo') {
                    <ecms-seo-panel [seo]="d.seo" [pageTitle]="d.title" [path]="path() || '/'" [origin]="siteOrigin()" [readonly]="ro()" [titleTemplate]="seoDefaults()?.titleTemplate ?? null"
                                    [fallbackDescription]="fallbackDescription(d.excerpt)"
                                    [fallbackOgImageId]="(kind() === 'blog' ? d.coverMediaId : null) ?? seoDefaults()?.ogImageMediaId ?? null"
                                    (seoChange)="state.patch({ seo: { ...d.seo, ...$event } })" />
                  }
                }
              </div>
            </div>
            @if (previewOn()) {
              <section class="col preview" [attr.aria-label]="'cms.preview.title' | transloco">
                <ecms-preview-pane [keeper]="keeper" [reload]="state.previewReload()" [lang]="previewLang()" [englishOffered]="d.langs.includes('en')"
                                   (langChange)="previewLang.set($event)" (link)="previewLinkBlocked($event)" />
              </section>
            } @else {
              <!-- the API offers no post preview yet: the editor's own reading of the Markdown (markdown-lite) -->
              @let pl = previewLang();
              <section class="col preview lite" [attr.aria-label]="'cms.preview.title' | transloco">
                <div class="lite-bar">
                  <span class="lite-note"><tui-icon icon="@tui.eye" />{{ 'cms.post.previewLite' | transloco }}</span>
                  <tui-segmented size="s" [activeItemIndex]="pl === 'ar' ? 0 : 1" (activeItemIndexChange)="previewLang.set($event === 0 ? 'ar' : 'en')">
                    <button type="button" [attr.data-testid]="TID.cms.previewLang('ar')">العربية</button>
                    <button type="button" [attr.data-testid]="TID.cms.previewLang('en')" [disabled]="!d.langs.includes('en')">English</button>
                  </tui-segmented>
                </div>
                <article class="lite-page" [attr.dir]="pl === 'ar' ? 'rtl' : 'ltr'" [attr.lang]="pl" [attr.data-testid]="TID.cms.preview">
                  @if (coverSrc(); as src) { <img class="cover" [src]="src" alt="" /> }
                  <h1>{{ d.title[pl] || ('cms.post.untitled' | transloco) }}</h1>
                  @if (d.excerpt[pl]) { <p class="lead">{{ d.excerpt[pl] }}</p> }
                  <ecms-markdown-preview [markdown]="d.bodyMd[pl]" />
                </article>
              </section>
            }
          </div>
        }
        @if (state.loading()) { <div class="busy"><tui-loader size="l" /></div> }
      </div>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; block-size: 100%; min-block-size: 0; background: var(--ecms-canvas); }
    .top { display: flex; align-items: center; flex-wrap: wrap; gap: var(--ecms-space-2) var(--ecms-space-3); padding: var(--ecms-space-2) var(--ecms-space-4);
      background: var(--ecms-surface); box-shadow: 0 1px 0 var(--ecms-border); }
    .back::before { transform: scaleX(var(--tui-inline, 1)); }
    .ttl { display: flex; flex-direction: column; min-inline-size: 0; flex: 1 1 160px; }
    h1 { margin: 0; font: var(--ecms-font-heading); overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .path { font: var(--ecms-font-caption); color: var(--ecms-text-3); }
    .banner { margin: var(--ecms-space-2) var(--ecms-space-4) 0; align-items: center; }
    .banner span { flex: 1; }
    .panes { align-self: center; margin-block-start: var(--ecms-space-2); }
    .body { flex: 1; min-block-size: 0; display: flex; flex-direction: column; position: relative; }
    .grid { flex: 1; min-block-size: 0; display: grid; grid-template-columns: minmax(0, 860px); grid-template-rows: minmax(0, 1fr); justify-content: center; }
    .busy { position: absolute; inset: 0; display: grid; place-items: center; background: color-mix(in srgb, var(--ecms-canvas) 70%, transparent); }
    .grid.with-preview { grid-template-columns: minmax(420px, 1fr) minmax(0, 1fr); justify-content: stretch; }
    .col { min-block-size: 0; overflow: auto; }
    .form { padding: var(--ecms-space-3) var(--ecms-space-5) var(--ecms-space-6); }
    .with-preview .form { background: var(--ecms-surface); border-inline-end: 1px solid var(--ecms-border); }
    .preview { overflow: hidden; display: flex; flex-direction: column; }
    .grid.narrow { grid-template-columns: minmax(0, 1fr); }
    .grid.narrow.with-preview .col { display: none; border: 0; }
    .grid.narrow.with-preview[data-pane='edit'] .form { display: block; }
    .grid.narrow.with-preview[data-pane='preview'] .preview { display: flex; }
    .tabs { border-block-end: 1px solid var(--ecms-border); margin-block-end: var(--ecms-space-4); }
    .dot { display: inline-block; inline-size: 7px; block-size: 7px; border-radius: 50%; margin-inline-start: 6px; box-shadow: inset 0 0 0 2px var(--ecms-warn); }
    .panel { display: flex; flex-direction: column; gap: var(--ecms-space-5); }
    .label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .field-hint.warn { color: var(--ecms-warn); }
    .slug-row { display: flex; align-items: flex-start; gap: var(--ecms-space-2); }
    .slug-row .grow { flex: 1; min-inline-size: 0; }
    .tags { display: flex; flex-wrap: wrap; gap: 4px; min-block-size: 28px; align-items: center; }
    .tag { gap: 2px; padding-inline-end: 2px; }
    .muted { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .switch { display: flex; align-items: flex-start; gap: var(--ecms-space-2); cursor: pointer; }
    .sw-text { display: flex; flex-direction: column; gap: 2px; }
    .sw-text small { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .lite { overflow: auto; background: var(--ecms-canvas); }
    .lite-bar { position: sticky; inset-block-start: 0; z-index: 1; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--ecms-space-2);
      padding: var(--ecms-space-2) var(--ecms-space-4); background: var(--ecms-canvas); }
    .lite-note { display: inline-flex; align-items: center; gap: 6px; color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .lite-note tui-icon { font-size: 16px; flex: none; }
    .lite-page { max-inline-size: 720px; margin: 0 auto var(--ecms-space-6); padding: var(--ecms-space-5) var(--ecms-space-5) var(--ecms-space-6);
      border-radius: var(--ecms-radius-l); background: var(--ecms-surface); box-shadow: var(--ecms-elevation-1); }
    .lite-page h1 { margin: 0 0 .4em; font: 700 28px/1.3 var(--ecms-font); }
    .lite-page .lead { margin: 0 0 1.2em; color: var(--ecms-text-2); font: 400 17px/1.7 var(--ecms-font); }
    .lite-page .cover { display: block; inline-size: 100%; aspect-ratio: 1200 / 630; object-fit: cover; margin-block-end: var(--ecms-space-4); border-radius: var(--ecms-radius-m); }
    @media (max-width: 599.98px) { .lite-page { padding: var(--ecms-space-4) var(--ecms-space-3); border-radius: 0; } .lite-bar { padding-inline: var(--ecms-space-3); } }
    @media (max-width: 599.98px) {
      .top { padding-inline: var(--ecms-space-3); } .form { padding-inline: var(--ecms-space-3); }
      .pub, .share { margin-inline-start: auto; } .share + .pub { margin-inline-start: 0; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CmsPostEditPage {
  protected readonly TID = TID;
  /** the route's `:id` (withComponentInputBinding) */
  readonly id = input.required<string>();
  protected readonly kind = signal<CmsPostKind>((inject(ActivatedRoute).snapshot.data['kind'] as CmsPostKind) ?? 'blog');
  protected readonly backLink = computed(() => ['/content', this.kind()]);
  protected readonly limits = POST_LIMITS;
  protected readonly bodyMax = CMS_LIMITS.postBodyMax;
  protected readonly empty: L = { ar: '', en: '' };

  private readonly api = inject(CmsApi);
  private readonly model = inject(ModelApi);
  private readonly toast = inject(Toast);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly confirm = inject(ConfirmService);
  private readonly media = inject(MediaStore);
  private readonly app = inject(AppContext);
  private readonly injector = inject(Injector);
  protected readonly i18n = inject(I18nService);
  protected readonly access = injectCmsAccess();
  protected readonly ro = computed(() => !this.access.edit());
  /** the public site's origin (the SEO preview): the marketing origin, whichever host the console runs on (Phase 7) */
  protected readonly siteOrigin = this.app.siteOrigin;
  /** where this host serves the draft preview: a share link's path resolves against it (a console share link comes absolute) */
  protected readonly origin = inject(DOCUMENT).location.origin;

  readonly state = new PostEditorState({
    api: { load: (id) => this.api.post(id), save: (id, rev, body) => this.api.savePost(id, rev, body), publish: (id, body) => this.api.publishPost(id, body) },
    onSaveFailed: (e) => this.toast.error(e, 'cms.save.failed'),
    onSlugRefused: (e) => this.toast.error(e, 'cms.post.slugTaken'),
  });

  /* the preview: the post preview token (a 404 means the API does not offer it yet: the editor goes full width) */
  protected readonly previewUnsupported = signal(false);
  readonly keeper = new PreviewTokenKeeper(() => this.api.postPreviewToken(this.postId()).pipe(
    catchError((e) => {
      if (httpStatus(e) === 404 || httpStatus(e) === 405) this.previewUnsupported.set(true);
      return throwError(() => e);
    }),
  ));
  protected readonly previewOn = computed(() => !this.previewUnsupported());
  /** the site's live SEO defaults (the SEO tab's previews; a post falls back to its summary, a blog post to its cover) */
  protected readonly seoDefaults = toSignal(liveSeoDefaults(this.api), { initialValue: null });
  /** the site's description of a post without its own: its summary, else the SEO defaults' (per language) */
  protected fallbackDescription(excerpt: L): L {
    const d = this.seoDefaults()?.description;
    return { ar: excerpt.ar.trim() || d?.ar || '', en: excerpt.en.trim() || d?.en || '' };
  }
  protected readonly previewLang = signal<Lang>('ar');

  protected readonly tabs: readonly Tab[] = ['content', 'settings', 'seo'];
  protected readonly tab = signal<Tab>('content');
  protected readonly pane = signal<Pane>('edit');
  protected readonly narrow = toSignal(inject(BreakpointObserver).observe('(max-width: 1099.98px)').pipe(map((r) => r.matches)), { initialValue: false });
  protected readonly categories = signal<CategoryRow[]>([]);

  private readonly postId = computed(() => Number(this.id()));
  protected readonly title = computed(() => {
    const d = this.state.draft();
    return d ? this.i18n.l(d.title) : '';
  });
  protected readonly categorySlug = computed(() => this.categories().find((c) => c.id === this.state.draft()?.categoryId)?.slug ?? null);
  protected readonly path = computed(() => {
    const d = this.state.draft();
    // the applied address (a typed one is not the post's address until applied)
    return d ? postPublicPath(this.kind(), d.slug, this.categorySlug()) : null;
  });
  /** the cover in the editor's own preview (the 1280 variant) */
  protected readonly coverSrc = computed(() => {
    const id = this.state.draft()?.coverMediaId;
    const m = id ? this.media.byId().get(id) : null;
    return m ? mediaHref(variantFor(m, 1280)?.path ?? null, this.app.mediaBase()) : null;
  });
  /** the post is on the site: everything but the body changes there as soon as it saves (A2) */
  protected readonly live = computed(() => !!this.state.post()?.publishedAt);
  protected readonly settingsMissing = computed(() => this.kind() === 'help' && this.state.draft()?.categoryId === null);

  /* the slug keeps what was typed; it reaches the draft only when applied (applySlug) */
  protected readonly slug = signal('');
  protected readonly slugOk = computed(() => POST_SLUG_RE.test(this.slug()) && this.slug().length <= CMS_LIMITS.slugMax);
  /** typed but not applied yet */
  protected readonly slugPending = computed(() => !!this.state.draft() && this.slug() !== this.state.draft()!.slug);
  /** the server refused the address shown (another post has it) */
  protected readonly slugRefused = computed(() => this.state.slugError()?.slug === this.slug());
  private applying: Promise<boolean> | null = null;
  protected readonly tagText = signal('');
  protected readonly tagError = signal<string | null>(null);

  protected readonly categoryName = (id: unknown): string => {
    const c = this.categories().find((x) => x.id === id);
    return c ? this.i18n.l(c.name) || c.slug : '';
  };

  constructor() {
    effect(() => {
      const id = this.postId();
      untracked(() => {
        void this.state.load(id).then(() => this.slug.set(this.state.draft()?.slug ?? ''));
        this.keeper.stop();
        this.keeper.start();
      });
    });
    effect(() => {
      if (!this.state.langs().includes('en') && untracked(this.previewLang) === 'en') this.previewLang.set('ar');
    });
    effect(() => {
      const id = this.state.draft()?.coverMediaId;
      if (id && !this.media.loading() && !this.media.byId().has(id)) untracked(() => void this.media.ensure(id));
    });
    if (this.kind() === 'help') void loadCategories(this.model, 'help').then((c) => this.categories.set(c)).catch(() => this.categories.set([]));
    void this.media.load();
    inject(DestroyRef).onDestroy(() => {
      this.state.dispose();
      this.keeper.stop();
    });
  }

  protected miss(v: L): { ar: boolean; en: boolean } {
    const langs = this.state.langs();
    return { ar: !v.ar.trim(), en: langs.includes('en') && !v.en.trim() };
  }

  protected onSlug(v: string): void {
    this.slug.set(v.trim().toLowerCase());
  }

  /** Leaving the field applies a draft post's new address (a live post's waits for «تطبيق»: it adds redirects). */
  protected slugLeft(): void {
    if (!this.live()) void this.applySlug();
  }

  /**
   * The typed address goes into the draft and is saved now: true when there is nothing left to apply. A live post asks
   * first — its address changes on the site at once and the old one redirects to it (A2 adds the 301s).
   */
  applySlug(): Promise<boolean> {
    this.applying ??= this.doApplySlug().finally(() => (this.applying = null));
    return this.applying;
  }

  private async doApplySlug(): Promise<boolean> {
    const s = this.slug();
    if (this.ro() || !this.slugPending()) return true;
    if (!this.slugOk()) return false;
    if (this.live() && s !== this.state.storedSlug()) {
      const ok = await this.confirm.ask({
        title: this.i18n.t('cms.post.slugApplyTitle'),
        // the addresses are LTR inside an Arabic sentence: isolated so the quotes stay around them
        message: this.i18n.t('cms.post.slugApplyMessage', { from: `\u2068${this.state.storedSlug()}\u2069`, to: `\u2068${s}\u2069` }),
        confirmText: this.i18n.t('cms.post.slugApply'), icon: 'link',
      });
      if (!ok) return false;
    }
    this.state.patch({ slug: s });
    return this.state.saver.flush();
  }

  protected setAuthor(v: L): void {
    this.state.patch({ authorName: v.ar.trim() || v.en.trim() ? v : null });
  }

  protected addTag(): void {
    const t = this.tagText().trim();
    const d = this.state.draft();
    if (!t || !d) return this.tagError.set(null);
    if (!POST_TAG_RE.test(t)) return this.tagError.set(this.i18n.t('cms.post.tagInvalid'));
    this.tagError.set(null);
    this.tagText.set('');
    if (!d.tags.includes(t) && d.tags.length < POST_LIMITS.tagsMax) this.state.patch({ tags: [...d.tags, t] });
  }

  protected removeTag(t: string): void {
    const d = this.state.draft();
    if (d) this.state.patch({ tags: d.tags.filter((x) => x !== t) });
  }

  /** The route's canDeactivate: save what is pending; ask before leaving with changes that could not be saved. */
  async canLeave(): Promise<boolean> {
    // a typed address: a draft post takes it; a live post's is asked about (its old address would redirect)
    const applied = this.slugPending() && this.slugOk() ? await this.applySlug() : !this.slugPending();
    if (applied && !this.state.saver.unsaved()) return true;
    if (applied && (await this.state.saver.flush())) return true;
    return this.confirm.ask({ title: this.i18n.t('cms.editor.leaveTitle'), message: this.i18n.t('cms.editor.leaveMessage'), danger: true, confirmText: this.i18n.t('cms.editor.leave') });
  }

  protected beforeUnload(e: BeforeUnloadEvent): void {
    if (this.state.saver.unsaved()) {
      void this.state.saver.flush();
      e.preventDefault();
    }
  }

  protected shortcut(e: KeyboardEvent): void {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void this.state.saver.flush();
    }
  }

  protected loadMessage(err: unknown): string {
    return httpStatus(err) === 404 ? this.i18n.t('cms.post.notFound') : this.toast.message(err);
  }

  /** «معاينة على الهاتف»: the pending changes are saved, then a 24-hour link to the draft (text + QR code). */
  protected async share(): Promise<void> {
    if (!this.state.draft()) return;
    try {
      await this.state.saver.flush();
      const link = await firstValueFrom(this.api.postShareLink(this.postId()));
      await this.dialogs.open<void, ShareDialogData>(ShareDialog, {
        data: { link, origin: this.origin, englishOffered: this.state.langs().includes('en') }, label: this.i18n.t('cms.share.title'), size: 's', injector: this.injector,
      });
    } catch (e) {
      this.toast.error(e, 'cms.share.failed');
    }
  }

  protected previewLinkBlocked(href: string): void {
    this.toast.info(this.i18n.t('cms.preview.linkBlocked', { href }));
  }

  protected async reloadAfterConflict(): Promise<void> {
    const ok = await this.confirm.ask({ title: this.i18n.t('cms.save.reloadTitle'), message: this.i18n.t('cms.save.reloadMessage'), confirmText: this.i18n.t('cms.save.reload') });
    if (ok) await this.state.reload().then(() => this.slug.set(this.state.draft()?.slug ?? ''));
  }

  /** a field name of the post for the publish dialog's issue list */
  private fieldName(path: string): string {
    const key = path.startsWith('seo.description') ? 'cms.seo.description' : path.startsWith('seo') ? 'cms.seo.title'
      : path === 'categoryId' ? 'cms.post.category' : path === 'coverMediaId' ? 'cms.post.cover' : path === 'bodyMd' ? 'cms.post.body' : path === 'title' ? 'cms.post.title' : 'cms.post.title';
    return this.i18n.t(key);
  }

  protected async publish(): Promise<void> {
    const d = this.state.draft();
    if (!d) return;
    await this.state.saver.flush();
    const data: PublishDialogData = {
      title: this.title(),
      issues: postPublishIssues({ kind: this.kind(), draft: d, media: this.media.byId() }),
      summary: null,
      baseline: this.state.publishState() === 'draft' ? 'none' : 'published',
      scheduledAt: this.state.post()?.publishAt ?? null,
      sectionName: () => '',
      pageLevelLabel: this.i18n.t(`cms.post.kind.${this.kind()}`),
      // the category and the cover are one value for both languages
      perLanguage: (issue) => issue.path !== 'categoryId' && issue.path !== 'coverMediaId',
      fieldName: (_sid, p) => this.fieldName(p),
      publish: (opts) => this.state.publish(opts),
    };
    const res = await this.dialogs.open<PublishDialogResult, PublishDialogData>(PublishDialog, {
      data, label: this.i18n.t('cms.publish.title', { title: data.title }), size: 'm', injector: this.injector,
    });
    if (!res) return;
    if ('done' in res) this.toast.success(this.i18n.t(res.done === 'scheduled' ? 'cms.publish.scheduled' : 'cms.publish.published'));
    else if ('goto' in res) this.tab.set(this.issueTab(data.issues));
  }

  /** the tab that holds the first problem («المحتوى» by default) */
  private issueTab(issues: PublishDialogData['issues']): Tab {
    const p = issues[0]?.path ?? '';
    return p.startsWith('seo') ? 'seo' : p === 'categoryId' || p === 'coverMediaId' ? 'settings' : 'content';
  }
}
