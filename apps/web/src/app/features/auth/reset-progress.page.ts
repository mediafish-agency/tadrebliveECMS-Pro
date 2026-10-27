import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TID } from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { markOwnReset } from '../../core/context/center-resetting';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageTitle } from '../../core/layout/page-title.service';
import { progressDelayMs, progressOf, type ResetProgress } from './reset-progress';

/**
 * /reset-progress (a center host, after the owner's «إعادة تهيئة بيانات المركز» was accepted: 202; center-wipe.ts): the
 * owner is signed out already (locally: the reset ends every session) and waits here while the center answers 503
 * `tenant_resetting`. The page asks for the boot every few seconds; once the center answers, the sign-in page opens with
 * «تمت إعادة تهيئة بيانات المركز. سجّل الدخول بكلمة المرور نفسها.» (`/login?centerReset=1`). A reset that stopped after
 * a failure (`tenant_reset_failed`) says so and is asked for again every minute (the platform's team resumes it).
 */
@Component({
  selector: 'ecms-reset-progress-page',
  imports: [TranslocoPipe, TuiButton, TuiIcon, TuiLoader],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="state-page ecms-canvas">
      <div class="top">
        <button tuiButton type="button" appearance="flat" size="s" iconStart="@tui.languages" (click)="i18n.toggle()"
                [attr.data-testid]="TID.shell.langToggle">{{ i18n.lang() === 'ar' ? 'English' : 'العربية' }}</button>
      </div>
      <section class="progress" role="status" aria-live="polite" [attr.data-testid]="TID.centerReset.progress" [attr.data-state]="state()">
        <img class="mark" src="brand/mark.svg" alt="ECMS Pro" width="40" height="40" />
        <div class="card">
          @if (failed()) {
            <span class="icon warn"><tui-icon icon="@tui.circle-alert" /></span>
            <h1>{{ 'auth.resetProgress.failedTitle' | transloco }}</h1>
            <p>{{ 'auth.boot.tenant_reset_failed.message' | transloco }}</p>
          } @else {
            <span class="icon info"><tui-loader size="l" /></span>
            <h1>{{ 'auth.resetProgress.title' | transloco }}</h1>
            <p>{{ 'auth.resetProgress.message' | transloco }}</p>
          }
          <small class="muted">{{ 'auth.resetProgress.auto' | transloco }}</small>
        </div>
      </section>
    </div>
  `,
  styles: `
    :host { display: block; }
    .state-page { min-block-size: 100dvh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--ecms-space-5);
      padding: var(--ecms-space-5) 16px; box-sizing: border-box; }
    .top { position: absolute; inset-block-start: 16px; inset-inline-end: 16px; }
    .progress { display: flex; flex-direction: column; align-items: center; gap: var(--ecms-space-5); inline-size: 100%; max-inline-size: 480px; }
    .mark { inline-size: 40px; block-size: 40px; }
    .card {
      display: flex; flex-direction: column; align-items: center; text-align: center; gap: var(--ecms-space-3);
      inline-size: 100%; padding: var(--ecms-space-6) var(--ecms-space-5); box-sizing: border-box;
      background: var(--ecms-surface); border-radius: var(--ecms-radius-xl); box-shadow: var(--ecms-elevation-2);
    }
    .icon { display: grid; place-items: center; inline-size: 72px; block-size: 72px; border-radius: 20px; margin-block-end: var(--ecms-space-2);
      tui-icon { font-size: 32px; } }
    .icon.info { background: var(--ecms-info-bg); color: var(--ecms-info); }
    .icon.warn { background: var(--ecms-warn-bg); color: var(--ecms-warn); }
    h1 { font-size: 22px; font-weight: 600; margin: 0; }
    p { font-size: 15px; color: var(--ecms-text-2); max-inline-size: 36ch; line-height: 1.7; margin: 0; }
    .muted { color: var(--ecms-text-3); }
  `,
})
export class ResetProgressPage {
  protected readonly TID = TID;
  protected readonly i18n = inject(I18nService);
  private ctx = inject(AppContext);
  private router = inject(Router);
  private destroyed = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  readonly state = signal<ResetProgress>('waiting');
  readonly failed = computed(() => this.state() === 'failed');

  constructor() {
    inject(PageTitle).setKey('auth.resetProgress.title');
    markOwnReset();
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      if (this.timer) clearTimeout(this.timer);
    });
    this.schedule();
  }

  private schedule(): void {
    if (this.destroyed) return;
    this.timer = setTimeout(() => void this.check(), progressDelayMs(this.state()));
  }

  /** Ask for the boot once: the center answers → the sign-in page; else wait again. */
  private async check(): Promise<void> {
    await this.ctx.load();
    if (this.destroyed) return;
    const next = progressOf(this.ctx.error());
    this.state.set(next);
    if (next === 'done') {
      markOwnReset(false);
      void this.router.navigate(['/login'], { queryParams: { centerReset: '1' }, replaceUrl: true });
    } else this.schedule();
  }
}
