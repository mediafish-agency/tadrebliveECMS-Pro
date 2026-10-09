import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { CmsMediaDto, CmsMediaUploadMeta, CmsMediaVariant } from '@ecms/shared';
import { SITE_EDITOR_API } from './editor-api';
import { prepareMedia } from './image-prepare';

/** Rows per page of the library (the API answers 60 at a time; cursor paging: `before` = the last id). */
export const MEDIA_PAGE = 60;

/** The variant that best fits `width` px: the narrowest at least that wide, else the widest. */
export function variantFor(media: Pick<CmsMediaDto, 'variants'>, width: number): CmsMediaVariant | null {
  const list = [...media.variants].sort((a, b) => a.w - b.w);
  return list.find((v) => v.w >= width) ?? list.at(-1) ?? null;
}

/** A small preview of a media row (the 640 variant). */
export const thumbSrc = (media: Pick<CmsMediaDto, 'variants'>): string | null => variantFor(media, 320)?.path ?? null;

/**
 * The media library as the editor sees it (one per editor page): the rows loaded so far (newest first, searchable,
 * «عرض المزيد»), lookups by id for the inspector's thumbnails and the publish check's alt rule, and the upload /
 * edit / delete actions. An upload is prepared in the browser first (image-prepare.ts: ≤ 2560 px, WebP variants, the
 * OG crop around the focal point).
 */
@Injectable()
export class MediaStore {
  private readonly api = inject(SITE_EDITOR_API).media;

  readonly items = signal<CmsMediaDto[]>([]);
  readonly loading = signal(false);
  readonly error = signal<unknown>(null);
  /** no older rows to load */
  readonly done = signal(false);
  readonly query = signal('');
  readonly byId = computed(() => new Map(this.items().map((m) => [m.id, m] as const)));
  private loaded = false;
  private request = 0;

  /** The first page (once, unless `force` or a new search). */
  async load(q = this.query(), force = false): Promise<void> {
    if (this.loaded && !force && q === this.query()) return;
    this.query.set(q);
    this.loaded = true;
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
    return row;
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
  }

  /** Keep a row the editor learned about elsewhere (an upload from the picker, a PATCH answer). */
  remember(row: CmsMediaDto): void {
    this.items.update((list) => (list.some((m) => m.id === row.id) ? list.map((m) => (m.id === row.id ? row : m)) : [row, ...list]));
  }
}
