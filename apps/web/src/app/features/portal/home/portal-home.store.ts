import { Injectable, inject, signal } from '@angular/core';
import type { PortalChild, PortalOverview } from '@ecms/shared';
import { PortalData } from '../portal-data';
import { loadProblem, type LoadProblem } from '../portal-errors';

/** A card's figures: its overview loading, ready or failed (a failed card still opens the student). */
export type CardFigures = { state: 'loading' } | { state: 'ready'; o: PortalOverview } | { state: 'failed' };

/**
 * OWNER: W6 (Phase 4). /portal «الطلاب» (the page draws it): every student this number sees, then each one's overview
 * for its card — asked for together, each card filling in as its answer comes. A newer load (a language switch, «إعادة
 * المحاولة») wins over an older one.
 */
@Injectable()
export class PortalHomeStore {
  private data = inject(PortalData);

  readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  readonly problem = signal<LoadProblem>('error');
  readonly children = signal<PortalChild[]>([]);
  readonly figures = signal<Record<number, CardFigures>>({});
  private seq = 0;

  async load(force = false): Promise<void> {
    const run = ++this.seq;
    if (force || !this.children().length) this.state.set('loading');
    try {
      const r = await this.data.children(force);
      if (run !== this.seq) return;
      this.children.set(r.children);
      this.figures.set(Object.fromEntries(r.children.map((c) => [c.id, { state: 'loading' } as CardFigures])));
      this.state.set('ready');
      await Promise.all(r.children.map((c) => this.data.overview(c.id, force).then(
        (o) => run === this.seq && this.figures.update((f) => ({ ...f, [c.id]: { state: 'ready', o } })),
        () => run === this.seq && this.figures.update((f) => ({ ...f, [c.id]: { state: 'failed' } })),
      )));
    } catch (e) {
      if (run !== this.seq) return;
      this.problem.set(loadProblem(e));
      this.state.set('failed');
    }
  }
}
