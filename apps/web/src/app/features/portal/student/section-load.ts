import { signal } from '@angular/core';
import { loadProblem, type LoadProblem } from '@ecms/client/portal/portal-errors';

/**
 * OWNER: W6 (Phase 4). One tab's data: loading → ready / failed (offline, not found, switched off, other). A newer load
 * wins over a slower older one (a student switch, a language switch); a reload keeps what is on screen until the new
 * answer arrives (no flash back to the skeleton).
 */
export class SectionLoad<T> {
  readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  readonly data = signal<T | null>(null);
  readonly problem = signal<LoadProblem>('error');
  private seq = 0;

  async run(fetch: () => Promise<T>, keep = false): Promise<void> {
    const n = ++this.seq;
    if (!keep || this.data() === null) {
      this.data.set(null);
      this.state.set('loading');
    }
    try {
      const d = await fetch();
      if (n !== this.seq) return;
      this.data.set(d);
      this.state.set('ready');
    } catch (e) {
      if (n !== this.seq) return;
      this.problem.set(loadProblem(e));
      this.state.set('failed');
    }
  }
}
