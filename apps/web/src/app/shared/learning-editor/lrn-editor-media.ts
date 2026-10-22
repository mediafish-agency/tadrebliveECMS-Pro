import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal, type Signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { LEARNING_PATHS, type LrnDiagramDto, type LrnDiagramSpec, type LrnDocMedia, type LrnMediaDto } from '@ecms/shared';
import { lrnDiagramMediaKey } from '../learning-content/lrn-render';
import { lrnImageFormData, type PreparedLrnImage } from './lrn-image-prepare';

const NONE: Signal<null> = signal(null).asReadonly();

/**
 * The images an editor shows (L-W1): the document's `docMedia` (from its DTO), the images uploaded in this session
 * (POST LEARNING_PATHS.images → LrnMediaDto.variants) and, for an id neither knows (pasted from another document),
 * GET LEARNING_PATHS.mediaItem(id) once. A page with several editors (a question's stem, choices, explanation and its
 * preview) provides one for all of them; an editor on its own makes its own.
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

  /* ---------------------------------------------------------------- Phase 9b (depth): diagrams */

  private readonly diagramSignals = new Map<string, Signal<{ w: number; path: string }[] | null>>();
  private readonly diagramsAsked = new Set<string>();

  /**
   * A diagram version's docMedia entry (`[{w, path: <svg>}, …the background's variants]`): from the DTO's docMedia, a
   * diagram saved in this session, else GET LEARNING_PATHS.diagram(id)?version once (and the background's variants).
   */
  diagram(diagramId: number | null, version: number | null): Signal<{ w: number; path: string }[] | null> {
    if (!diagramId || !version) return NONE;
    const key = lrnDiagramMediaKey(diagramId, version);
    const cached = this.diagramSignals.get(key);
    if (cached) return cached;
    const known = () => (this.known() as unknown as Record<string, { w: number; path: string }[] | undefined>)[key];
    if (!known() && !this.diagramsAsked.has(key)) {
      this.diagramsAsked.add(key);
      firstValueFrom(this.http.get<LrnDiagramDto>(`${LEARNING_PATHS.diagram(diagramId)}?version=${version}`)).then((d) => this.rememberDiagram(d, version), () => undefined);
    }
    const sig = computed(() => {
      const entry = known();
      if (!entry) return null;
      return entry;
    });
    this.diagramSignals.set(key, sig);
    return sig;
  }

  /** A diagram the API answered (a save, a fetch): its version's entry becomes known (the background's variants too). */
  rememberDiagram(d: LrnDiagramDto, version = d.currentVersion): void {
    const spec = d.spec as LrnDiagramSpec;
    const bg = spec?.background?.mediaId ?? null;
    const set = (variants: { w: number; path: string }[]) =>
      this.known.update((k) => ({ ...k, [lrnDiagramMediaKey(d.id, version)]: [{ w: spec.width, path: d.svgPath }, ...variants] } as LrnDocMedia));
    if (!bg) return set([]);
    const v = this.known()[bg];
    if (v) return set(v);
    set([]);
    firstValueFrom(this.http.get<LrnMediaDto>(LEARNING_PATHS.mediaItem(bg))).then((m) => {
      if (m.variants?.length) {
        this.known.update((k) => ({ ...k, [bg]: m.variants! }));
        set(m.variants);
      }
    }, () => undefined);
  }

  /** A molecule's SVG the API answered: its mediaId's entry becomes known. */
  rememberSvg(mediaId: number, path: string, w = 1): void {
    this.known.update((k) => ({ ...k, [mediaId]: [{ w, path }] }));
  }

  /** Upload a prepared image; its variants become known. */
  async upload(p: PreparedLrnImage): Promise<LrnMediaDto> {
    const m = await firstValueFrom(this.http.post<LrnMediaDto>(LEARNING_PATHS.images, lrnImageFormData(p)));
    if (m.variants?.length) this.known.update((k) => ({ ...k, [m.id]: m.variants! }));
    return m;
  }
}
