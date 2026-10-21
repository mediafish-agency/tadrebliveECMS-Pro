import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal, type Signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { LEARNING_PATHS, type LrnDocMedia, type LrnMediaDto } from '@ecms/shared';
import { lrnImageFormData, type PreparedLrnImage } from './lrn-image-prepare';

const NONE: Signal<null> = signal(null).asReadonly();

/**
 * The images an editor shows (L-W1): the document's `docMedia` (from its DTO), the images uploaded in this session
 * (POST LEARNING_PATHS.images → LrnMediaDto.variants) and, for an id neither knows (pasted from another document),
 * GET LEARNING_PATHS.mediaItem(id) once. Provided by each `<ecms-lrn-editor>` (several editors on one page — a
 * question's stem and choices — each have their own; uploads are shared through the editor's input `docMedia` the page
 * keeps).
 */
@Injectable()
export class LrnEditorMedia {
  private readonly http = inject(HttpClient);
  private readonly known = signal<LrnDocMedia>({});
  private readonly asked = new Set<number>();
  private readonly signals = new Map<number, Signal<{ w: number; path: string }[] | null>>();

  /** Merge a DTO's docMedia. */
  remember(media: LrnDocMedia | null | undefined): void {
    if (media && Object.keys(media).length) this.known.update((k) => ({ ...k, ...media }));
  }

  /** Everything known now (for the page: what the editor's document references). */
  readonly all: Signal<LrnDocMedia> = this.known.asReadonly();

  /** The variants of `id` (null while unknown; asks the API once). */
  variants(id: number | null): Signal<{ w: number; path: string }[] | null> {
    if (!id) return NONE;
    const cached = this.signals.get(id);
    if (cached) return cached;
    if (!this.known()[id] && !this.asked.has(id)) {
      this.asked.add(id);
      firstValueFrom(this.http.get<LrnMediaDto>(LEARNING_PATHS.mediaItem(id))).then(
        (m) => m.variants?.length && this.known.update((k) => ({ ...k, [id]: m.variants! })),
        () => undefined,
      );
    }
    const sig = computed(() => this.known()[id] ?? null);
    this.signals.set(id, sig);
    return sig;
  }

  /** Upload a prepared image; its variants become known. */
  async upload(p: PreparedLrnImage): Promise<LrnMediaDto> {
    const m = await firstValueFrom(this.http.post<LrnMediaDto>(LEARNING_PATHS.images, lrnImageFormData(p)));
    if (m.variants?.length) this.known.update((k) => ({ ...k, [m.id]: m.variants! }));
    return m;
  }
}
