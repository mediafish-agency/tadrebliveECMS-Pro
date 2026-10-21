import { Injectable, computed, inject, signal } from '@angular/core';
import type { LearnLearner, LearnMe } from '@ecms/shared';
import { I18nService } from '../../../core/i18n/i18n.service';
import { PortalSession } from '../portal-session';
import { LearnApi } from './learn-api';
import { learnProblem, type LearnProblem } from './learn-errors';

/**
 * OWNER: L-W3. The signed-in identity as «التعلّم» sees it (LEARN_PATHS.me): whom it may study (the picker, the
 * «التعلّم» entry on /portal), whom it follows, whether it is a center-issued code (the PIN change), and the learning
 * privacy addendum («إشعار خصوصية التعلّم») — accepted before any lesson, quiz or guardian summary is asked for. Kept per
 * session epoch and language (the names come in the reader's language), never in storage.
 */
@Injectable({ providedIn: 'root' })
export class LearnState {
  private api = inject(LearnApi);
  private session = inject(PortalSession);
  private i18n = inject(I18nService);

  readonly me = signal<LearnMe | null>(null);
  readonly state = signal<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  readonly problem = signal<LearnProblem>('error');
  /** the addendum must be accepted (again) before anything else of «التعلّم» is shown */
  readonly noticeRequired = computed(() => {
    const m = this.me();
    return !!m && m.notice.accepted !== m.notice.required;
  });
  readonly learners = computed<LearnLearner[]>(() => this.me()?.learners ?? []);

  private key = '';
  private inflight: Promise<LearnMe | null> | null = null;

  constructor() {
    // a learner call refused for the addendum (a newer version than this page knew): the notice comes back
    this.api.onNoticeRequired = () => {
      const m = this.me();
      if (m && m.notice.accepted === m.notice.required) this.me.set({ ...m, notice: { ...m.notice, accepted: null } });
      void this.load(true);
    };
  }

  /** LearnMe for this session and language (asked once; `force` asks again). null when it failed (see `problem`). */
  load(force = false): Promise<LearnMe | null> {
    const key = `${this.session.epoch()}:${this.i18n.lang()}`;
    if (key !== this.key) {
      this.key = key;
      this.me.set(null);
      this.state.set('idle');
      this.inflight = null;
    }
    if (!force && this.state() === 'ready') return Promise.resolve(this.me());
    if (!force && this.inflight) return this.inflight;
    if (!this.me()) this.state.set('loading');
    const run = (async () => {
      try {
        const m = await this.api.me();
        if (key !== this.key) return null;
        this.me.set(m);
        this.state.set('ready');
        return m;
      } catch (e) {
        if (key !== this.key) return null;
        this.problem.set(learnProblem(e));
        this.state.set(this.me() ? 'ready' : 'failed');
        return null;
      }
    })();
    this.inflight = run;
    void run.finally(() => {
      if (this.inflight === run) this.inflight = null;
    });
    return run;
  }

  /** «موافق»: the version the API requires; 409 learn_notice_outdated → `me` again (a newer version), and the error. */
  async accept(): Promise<void> {
    const m = this.me();
    if (!m) return;
    try {
      this.me.set(await this.api.acceptNotice(m.notice.required));
    } catch (e) {
      await this.load(true);
      throw e;
    }
  }

  learner(id: number): LearnLearner | null {
    return this.learners().find((l) => l.id === id) ?? null;
  }
}
