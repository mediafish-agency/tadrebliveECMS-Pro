/**
 * The blog / help post editor's state (docs/SAAS-DESIGN.md §5.3 "Blog and help"), free of the DOM like
 * PageEditorState: the post being edited, its autosave with If-Match (DraftSaver), the browser's publish check (the
 * API's postIssues rules: title and body in each offered language, a help article's category, the cover's alt text,
 * Markdown images only from the library, safe links, SEO lengths), the status chip and «نشر» / «جدولة النشر».
 */
import { computed, signal } from '@angular/core';
import { firstValueFrom, type Observable } from 'rxjs';
import {
  CMS_LIMITS, emptySeo, isAllowedImageSrc, isSafeHref,
  type CmsMediaDto, type CmsPostDto, type CmsPublishIssue, type CmsPublishRequest, type CmsPublishResponse, type CmsPublishState, type CmsSaveDraftResponse,
  type CmsSavePostDraftRequest, type L, type Lang,
} from '@ecms/shared';
import { DraftSaver, httpStatus, isStale, publishIssuesOf, type Timers } from '../../../shared/site-editor/draft-saver';
import { slugErrorCode, type PublishOutcome, type SlugErrorCode } from '../../../shared/site-editor/page-editor.state';

/** What the editor changes (CmsSavePostDraftRequest, every field present). */
export type PostDraft = Required<Pick<CmsPostDto, 'slug' | 'categoryId' | 'title' | 'excerpt' | 'bodyMd' | 'coverMediaId' | 'authorName' | 'tags' | 'seo' | 'langs' | 'featured'>>;

/** A post slug is one segment (the API's cmsSegmentSchema): lowercase words joined by '-'. */
export const POST_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A tag (the API's rule): letters, digits, spaces, '_' and '-', at most 40. */
export const POST_TAG_RE = /^[\p{L}\p{N} _-]{1,40}$/u;
export const POST_LIMITS = { titleMax: 200, excerptMax: 300, authorMax: 80, tagsMax: 12 } as const;

export interface PostEditorApi {
  load(id: number): Observable<CmsPostDto>;
  save(id: number, rev: number, body: CmsSavePostDraftRequest): Observable<CmsSaveDraftResponse>;
  publish(id: number, body: CmsPublishRequest): Observable<CmsPublishResponse>;
}

const emptyL = (): L => ({ ar: '', en: '' });
const blank = (t: string | undefined | null) => !t || !t.trim();

/** The editable part of a loaded post, with every field filled (older rows may miss some). */
export function draftOf(p: CmsPostDto): PostDraft {
  return {
    slug: p.slug,
    categoryId: p.categoryId ?? null,
    title: p.title ?? emptyL(),
    excerpt: p.excerpt ?? emptyL(),
    bodyMd: p.bodyMd ?? emptyL(),
    coverMediaId: p.coverMediaId ?? null,
    authorName: p.authorName ?? null,
    tags: p.tags ?? [],
    seo: p.seo ?? emptySeo(),
    langs: p.langs?.length ? p.langs : ['ar'],
    featured: !!p.featured,
  };
}

/** `[text](target)` and `![alt](src)` of a Markdown text (the targets publish checks). */
export function markdownTargets(md: string): { image: boolean; target: string }[] {
  const out: { image: boolean; target: string }[] = [];
  const re = /(!?)\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"\n]*")?\s*\)/g;
  for (const m of md.matchAll(re)) out.push({ image: m[1] === '!', target: m[2]! });
  return out;
}

/** Problems that keep a save from being sent (what the API's zod check refuses on save). */
export function postSaveProblems(d: PostDraft): string[] {
  const out: string[] = [];
  if (!POST_SLUG_RE.test(d.slug) || d.slug.length > CMS_LIMITS.slugMax) out.push('slug');
  if (d.tags.length > POST_LIMITS.tagsMax || d.tags.some((t) => !POST_TAG_RE.test(t))) out.push('tags');
  for (const lang of ['ar', 'en'] as const) {
    if (d.title[lang].length > POST_LIMITS.titleMax) out.push('title');
    if (d.excerpt[lang].length > POST_LIMITS.excerptMax) out.push('excerpt');
    if (d.bodyMd[lang].length > CMS_LIMITS.postBodyMax) out.push('bodyMd');
  }
  return [...new Set(out)];
}

export interface PostCheckInput {
  kind: CmsPostDto['kind'];
  draft: PostDraft;
  /** the library rows the editor knows (the cover's alt text) */
  media?: ReadonlyMap<number, Pick<CmsMediaDto, 'alt'>>;
}

/** Every problem publish would refuse (the API stays the authority and answers 422 with its own list). */
export function postPublishIssues({ kind, draft: d, media }: PostCheckInput): CmsPublishIssue[] {
  const out: CmsPublishIssue[] = [];
  const add = (path: string, lang: Lang | null, code: CmsPublishIssue['code']) => out.push({ sectionId: null, path, lang, code });
  if (kind === 'help' && d.categoryId === null) add('categoryId', null, 'required');
  for (const lang of d.langs) {
    if (blank(d.title[lang])) add('title', lang, 'required');
    if (blank(d.bodyMd[lang])) add('bodyMd', lang, 'required');
    for (const ref of markdownTargets(d.bodyMd[lang])) {
      if (ref.image ? !isAllowedImageSrc(ref.target) : !isSafeHref(ref.target)) {
        add('bodyMd', lang, 'link_unsafe');
        break;
      }
    }
    if ([...d.seo.title[lang]].length > CMS_LIMITS.seoTitleMax) add('seo.title', lang, 'seo_title_long');
    if ([...d.seo.description[lang]].length > CMS_LIMITS.seoDescriptionMax) add('seo.description', lang, 'seo_description_long');
  }
  const cover = d.coverMediaId !== null ? media?.get(d.coverMediaId) : undefined;
  if (cover) for (const lang of d.langs) if (blank(cover.alt[lang])) add('coverMediaId', lang, 'alt_missing');
  return out;
}

export interface PostEditorDeps {
  api: PostEditorApi;
  timers?: Timers;
  delayMs?: number;
  onSaveFailed?: (err: unknown) => void;
  /** the address was refused (another post has it): the rest keeps saving; tell the user once */
  onSlugRefused?: (err: unknown) => void;
}

export class PostEditorState {
  readonly loading = signal(true);
  readonly loadError = signal<unknown>(null);
  /** the post as loaded (kind, status, dates; `draft` holds what is edited) */
  readonly post = signal<CmsPostDto | null>(null);
  readonly draft = signal<PostDraft | null>(null);
  /** edited since it was published (the chip says «تعديلات غير منشورة») */
  private readonly editedSincePublish = signal(false);
  /** bumped after every save: the preview reloads */
  readonly previewReload = signal(0);
  /**
   * The address the server refused (another post of the section has it): never sent again — the saves carry the
   * stored address meanwhile, so every other change keeps saving — until another one is set.
   */
  readonly slugError = signal<{ slug: string; code: SlugErrorCode } | null>(null);
  readonly saver: DraftSaver<CmsSavePostDraftRequest>;
  private postId = 0;
  /** the address the server has, and the one the save in flight carries */
  private savedSlug = '';
  private sentSlug: string | null = null;
  /** the address the server has (a live post's public address: what a change redirects from) */
  readonly storedSlug = (): string => this.savedSlug;

  readonly langs = computed<Lang[]>(() => this.draft()?.langs ?? ['ar']);
  readonly problems = computed(() => (this.draft() ? postSaveProblems(this.draft()!) : []));
  readonly publishState = computed<CmsPublishState>(() => {
    const p = this.post();
    if (!p) return 'draft';
    if (p.status === 'scheduled') return 'scheduled';
    if (p.status !== 'published' && !p.publishedAt) return 'draft';
    const live = p.bodyPublished;
    const same = !!live && JSON.stringify(live) === JSON.stringify(this.draft()?.bodyMd);
    return same && !this.editedSincePublish() ? 'published' : 'changed';
  });

  constructor(private readonly deps: PostEditorDeps) {
    this.saver = new DraftSaver<CmsSavePostDraftRequest>({
      save: (rev, body) => deps.api.save(this.postId, rev, body),
      body: () => this.body(),
      check: () => this.problems(),
      timers: deps.timers,
      delayMs: deps.delayMs,
      onSaved: () => this.afterSave(),
      onFailed: (e) => deps.onSaveFailed?.(e),
      recover: (e) => this.slugRefused(e),
    });
  }

  async load(id: number): Promise<void> {
    this.postId = id;
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const p = await firstValueFrom(this.deps.api.load(id));
      this.post.set(p);
      this.draft.set(draftOf(p));
      this.savedSlug = p.slug;
      this.sentSlug = null;
      this.slugError.set(null);
      this.editedSincePublish.set(false);
      this.saver.reset(p.draftRev, null);
      this.previewReload.update((n) => n + 1);
    } catch (e) {
      this.loadError.set(e);
    } finally {
      this.loading.set(false);
    }
  }

  reload(): Promise<void> {
    return this.load(this.postId);
  }

  /** The body of a save: the draft, with the stored address in place of one the server just refused. */
  private body(): CmsSavePostDraftRequest {
    const d = this.draft()!;
    const slug = d.slug === this.slugError()?.slug ? this.savedSlug : d.slug;
    this.sentSlug = slug;
    return { ...d, slug };
  }

  private afterSave(): void {
    if (this.sentSlug !== null) this.savedSlug = this.sentSlug;
    this.sentSlug = null;
    this.previewReload.update((n) => n + 1);
  }

  /** DraftSaver.recover: a refused address is kept out of the next saves; true when that changed the body. */
  private slugRefused(e: unknown): boolean {
    const code = slugErrorCode(e);
    const sent = this.sentSlug;
    this.sentSlug = null;
    if (!code || sent === null || sent === this.savedSlug) return false;
    this.slugError.set({ slug: sent, code });
    this.deps.onSlugRefused?.(e);
    return true;
  }

  /** One or more fields changed: autosaved. */
  patch(p: Partial<PostDraft>): void {
    const d = this.draft();
    if (!d) return;
    if (p.slug !== undefined && p.slug !== this.slugError()?.slug) this.slugError.set(null);
    const next = { ...d, ...p };
    if (JSON.stringify(next) === JSON.stringify(d)) return;
    this.draft.set(next);
    this.editedSincePublish.set(true);
    this.saver.touch();
  }

  setEnglish(on: boolean): void {
    this.patch({ langs: on ? ['ar', 'en'] : ['ar'] });
  }

  /** «نشر الآن» / «جدولة النشر»: the pending changes are saved first, then that revision is published. */
  async publish(opts: { publishAt?: string | null; note?: string | null } = {}): Promise<PublishOutcome> {
    if (!(await this.saver.flush())) {
      const st = this.saver.state();
      if (st === 'stale') return { ok: false, reason: 'stale' };
      if (st === 'invalid') return { ok: false, reason: 'issues', issues: this.saver.problems().filter((p): p is CmsPublishIssue => typeof p === 'object') };
      return { ok: false, reason: 'error', error: this.saver.lastError() };
    }
    try {
      const result = await firstValueFrom(this.deps.api.publish(this.postId, { draftRev: this.saver.rev(), publishAt: opts.publishAt ?? null, note: opts.note ?? null }));
      const p = this.post()!;
      const scheduled = !!result.publishAt && !result.publishedAt;
      this.post.set({
        ...p,
        status: scheduled ? 'scheduled' : 'published',
        publishAt: result.publishAt,
        publishedAt: result.publishedAt ?? p.publishedAt,
        bodyPublished: scheduled ? p.bodyPublished : structuredClone(this.draft()!.bodyMd),
      });
      if (!scheduled) this.editedSincePublish.set(false);
      return { ok: true, result };
    } catch (e) {
      if (isStale(e)) {
        this.saver.state.set('stale');
        return { ok: false, reason: 'stale' };
      }
      if (httpStatus(e) === 422) return { ok: false, reason: 'issues', issues: publishIssuesOf(e) };
      return { ok: false, reason: 'error', error: e };
    }
  }

  dispose(): void {
    this.saver.dispose();
  }
}
