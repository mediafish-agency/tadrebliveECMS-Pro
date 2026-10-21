import { signal } from '@angular/core';
import { learnProblem, lessonLock, type LearnProblem, type LessonLock } from './learn-errors';

/**
 * OWNER: L-W3. One learner page's data: loading → ready / failed (the portal's problems, or a learning one with the
 * lock's details). A newer load wins over a slower older one (a student or language switch); a reload keeps what is on
 * screen until the new answer arrives.
 */
export class LearnLoad<T> {
  readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  readonly data = signal<T | null>(null);
  readonly problem = signal<LearnProblem>('error');
  readonly lock = signal<LessonLock | null>(null);
  private seq = 0;

  async run(fetch: () => Promise<T>, keep = false): Promise<T | null> {
    const n = ++this.seq;
    if (!keep || this.data() === null) {
      this.data.set(null);
      this.state.set('loading');
    }
    try {
      const d = await fetch();
      if (n !== this.seq) return null;
      this.data.set(d);
      this.state.set('ready');
      return d;
    } catch (e) {
      if (n !== this.seq) return null;
      this.problem.set(learnProblem(e));
      this.lock.set(this.problem() === 'locked' ? lessonLock(e) : null);
      this.state.set('failed');
      return null;
    }
  }
}
