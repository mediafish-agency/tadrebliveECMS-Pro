import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { mediaHref, type CmsMediaDto, type CmsMediaUploadMeta, type CmsMediaVariant } from '@ecms/shared';
import { SITE_EDITOR_API, type MediaQuotaView } from './editor-api';
import { prepareMedia } from './image-prepare';

/** Rows per page of the library (the API answers 60 at a time; cursor paging: `before` = the last id). */
export const MEDIA_PAGE = 60;

/** The variant that best fits `width` px: the narrowest at least that wide, else the widest. */
export function variantFor(media: Pick<CmsMediaDto, 'variants'>, width: number): CmsMediaVariant | null {
  const list = [...media.variants].sort((a, b) => a.w - b.w);
  return list.find((v) => v.w >= width) ?? list.at(-1) ?? null;
}

/**
 * A small preview of a media row (the 640 variant), shown through the media CDN while the server stores media on Spaces
 * (`base` = AppContext.mediaBase(), Phase 5; null = the same-origin `/files/…` path as before). Display only: what the
 * editor stores (a Markdown image, a `{mediaId}`) never carries the base.
 */
export const thumbSrc = (media: Pick<CmsMediaDto, 'variants'>, base: string | null = null): string | null => mediaHref(variantFor(media, 320)?.path ?? null, base);

/**
 * The media library as the editor sees it (one per editor page): the rows loaded so far (newest first, searchable,
 * «عرض المزيد»), lookups by id for the inspector's thumbnails and the publish check's alt rule, and the upload /
 * edit / delete actions. An upload is prepared in the browser first (image-prepare.ts: ≤ 2560 px, WebP variants, the
 * OG crop around the focal point).
 */
@Injectable()
export class MediaStore {
  private readonly api = inject(SITE_EDITOR_API).media;
  /** the scope's storage quota (a center's site_media); null = none (the platform) or not known yet */
  readonly quota = signal<MediaQuotaView | null>(null);

  readonly items = signal<CmsMediaDto[]>([]);
  readonly loading = signal(false);
  readonly error = signal<unknown>(null);
  /** no older rows to load */
  readonly done = signal(false);
  readonly query = signal('');
  /** rows learned outside the paged list (an older image a section uses): kept apart so the paging cursor stays right */
  private readonly extra = signal<ReadonlyMap<number, CmsMediaDto>>(new Map());
  readonly byId = computed(() => new Map([...this.extra(), ...this.items().map((m) => [m.id, m] as const)]));
  private loaded = false;
  private request = 0;
  /** ids asked for one by one (ensure), so each is fetched once */
  private readonly asked = new Set<number>();

  /** The first page (once, unless `force` or a new search). */
  async load(q = this.query(), force = false): Promise<void> {
    if (this.loaded && !force && q === this.query()) return;
    this.query.set(q);
    this.loaded = true;
    void this.refreshQuota();
    const req = ++this.request;
    this.loading.set(true);
    this.error.set(null);
    try {
      const rows = await firstValueFrom(this.api.list({ q: q.trim() || undefined }));
      if (req !== this.request) return;
      this.items.set(rows);
      this.done.set(rows.length < MEDIA_PAGE);
    } catch (e) {
      if (req === this.request) this.error.set(e);
    } finally {
      if (req === this.request) this.loading.set(false);
    }
  }

  /** «عرض المزيد»: the next older page. */
  async more(): Promise<void> {
    const last = this.items().at(-1);
    if (!last || this.done() || this.loading()) return;
    const req = ++this.request;
    this.loading.set(true);
    try {
      const rows = await firstValueFrom(this.api.list({ q: this.query().trim() || undefined, before: last.id }));
      if (req !== this.request) return;
      const known = new Set(this.items().map((m) => m.id));
      this.items.update((list) => [...list, ...rows.filter((r) => !known.has(r.id))]);
      this.done.set(rows.length < MEDIA_PAGE);
    } catch (e) {
      if (req === this.request) this.error.set(e);
    } finally {
      if (req === this.request) this.loading.set(false);
    }
  }

  /** Prepare `file` in the browser (focal point for the OG crop) and upload it; the new row goes first. */
  async upload(file: Blob, meta: CmsMediaUploadMeta): Promise<CmsMediaDto> {
    const prepared = await prepareMedia(file, meta.focal ?? null);
    const row = await firstValueFrom(this.api.upload(prepared, meta));
    this.items.update((list) => [row, ...list.filter((m) => m.id !== row.id)]);
    void this.refreshQuota();
    return row;
  }

  /** What the scope's quota says now (after a load, an upload, a delete); nothing without a quota. */
  async refreshQuota(): Promise<void> {
    if (!this.api.quota) return;
    try {
      this.quota.set(await firstValueFrom(this.api.quota()));
    } catch {
      // the line is informative only: the upload itself is refused by the server when the quota is used up
    }
  }

  async update(id: number, meta: Partial<CmsMediaUploadMeta>): Promise<CmsMediaDto> {
    const row = await firstValueFrom(this.api.update(id, meta));
    this.remember(row);
    return row;
  }

  /** 409 cms_media_in_use when a page or post still uses it (the caller shows why). */
  async remove(id: number): Promise<void> {
    await firstValueFrom(this.api.remove(id));
    this.items.update((list) => list.filter((m) => m.id !== id));
    void this.refreshQuota();
    if (this.extra().has(id)) this.extra.update((m) => { const n = new Map(m); n.delete(id); return n; });
  }

  /**
   * Make sure the row `id` is known (a section can use an image older than the pages loaded so far, or a poster the
   * server captured on save): the list answers the rows below `before`, newest first, so `before: id + 1` starts at it.
   */
  async ensure(id: number): Promise<void> {
    if (this.byId().has(id) || this.asked.has(id)) return;
    this.asked.add(id);
    try {
      const [row] = await firstValueFrom(this.api.list({ before: id + 1 }));
      if (row?.id === id) this.remember(row);
    } catch {
      this.asked.delete(id); // a later look may succeed
    }
  }

  /** The poster of a YouTube video, captured into the library by the server. */
  async capturePoster(youtubeId: string): Promise<CmsMediaDto> {
    const row = await firstValueFrom(this.api.capturePoster(youtubeId));
    this.remember(row);
    return row;
  }

  /** Keep a row the editor learned about elsewhere (an upload from the picker, a PATCH answer). */
  remember(row: CmsMediaDto): void {
    const list = this.items();
    if (list.some((m) => m.id === row.id)) this.items.set(list.map((m) => (m.id === row.id ? row : m)));
    // newer than every listed row (an upload, a fresh poster): it heads the list; an older one stays out of the paging
    else if (!list.length || row.id > list[0]!.id) this.items.set([row, ...list]);
    else this.extra.update((m) => new Map(m).set(row.id, row));
  }
}
