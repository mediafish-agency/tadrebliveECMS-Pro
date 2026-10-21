import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import type { HttpErrorResponse } from '@angular/common/http';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { RESULTS_TOKEN_RE, TID, type PublicResultsData } from '@ecms/shared';
import { usePublicLinkMeta } from '../../core/http/public-link';
import { providePublicLinkIcons } from '../../core/http/public-link-icons';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageTitle } from '../../core/layout/page-title.service';
import { EmptyState } from '../../shared/ui/empty-state';
import { MarksApi } from './marks-api';
import { ResultsView } from './results-view';

type LoadState = 'loading' | 'ready' | 'not-found' | 'failed';

/**
 * /s/:token — a student's results «الدرجات» for anyone holding the link (the student, the guardian: it is in the marks
 * WhatsApp messages): no sign-in, no app shell, no session restore (SESSION_FREE_PATH), never indexed and never sending
 * its URL on (usePublicLinkMeta, providePublicLinkIcons; the API and the proxy add their own headers). Read-only, with
 * a language switch. Shows only what the API's whitelist carries: the center, the student's name / code / grade, and one card per subject.
 */
@Component({
  selector: 'ecms-public-results',
  imports: [TuiButton, TuiIcon, TuiSkeleton, TranslocoDirective, EmptyState, ResultsView, ...I18N_PIPES],
  providers: [provideTranslocoScope('marks'), providePublicLinkIcons()],
  template: `
    <main class="page" *transloco="let t">
      <nav class="toolbar">
        <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.languages" (click)="i18n.toggle()"
                [attr.data-testid]="TID.marks.results.lang">
          {{ i18n.lang() === 'ar' ? 'English' : 'العربية' }}
        </button>
      </nav>

      @switch (state()) {
        @case ('ready') {
          @let d = data()!;
          <div class="results enter" [attr.data-testid]="TID.marks.results.page">
            <header class="head">
              @if (d.center.logoUrl) { <img class="logo" [src]="d.center.logoUrl" alt="" /> }
              <p class="center">{{ centerName() }}</p>
              <h1 class="student" [attr.data-testid]="TID.marks.results.student">{{ d.student.name }}</h1>
              <p class="meta">
                <span><tui-icon icon="@tui.id-card" /><bdi dir="ltr" class="num">{{ d.student.code }}</bdi></span>
                @if (d.student.grade) { <span><tui-icon icon="@tui.graduation-cap" />{{ d.student.grade }}</span> }
                <span [attr.data-testid]="TID.marks.results.period"><tui-icon icon="@tui.calendar-range" />
                  {{ t(d.period.academicYear ? 'marks.periodYear' : 'marks.periodRecent', { from: (d.period.from | appDate), to: (d.period.to | appDate) }) }}
                </span>
              </p>
            </header>
            <ecms-results-view [subjects]="d.subjects" ids="results" />
            <footer class="powered">
              <span lang="en" dir="ltr">Powered by</span>
              <img src="brand/tadreb-live.png" alt="tadreb.live" />
            </footer>
          </div>
        }
        @case ('not-found') {
          <div class="state" [attr.data-testid]="TID.marks.results.notFound">
            <ecms-empty-state icon="link-2-off" [title]="t('marks.notFound')" [message]="t('marks.notFoundHint')" />
          </div>
        }
        @case ('failed') {
          <div class="state">
            <ecms-empty-state icon="wifi-off" [title]="t('marks.loadFailed')" message="">
              <button tuiButton type="button" size="m" appearance="secondary" iconStart="@tui.refresh-cw" (click)="retry()">{{ t('marks.retry') }}</button>
            </ecms-empty-state>
          </div>
        }
        @default {
          <div class="state skeleton" aria-busy="true">
            <span class="sk sk-title" [tuiSkeleton]="true">—</span>
            <span class="sk sk-line" [tuiSkeleton]="true">—</span>
            <span class="sk sk-block" [tuiSkeleton]="true">—</span>
            <span class="sk sk-block" [tuiSkeleton]="true">—</span>
          </div>
        }
      }
    </main>
  `,
  styles: `
    :host { display: block; min-block-size: 100dvh; background: var(--ecms-canvas); }
    .page { max-inline-size: 880px; margin-inline: auto; padding: var(--ecms-space-4) var(--ecms-space-4) var(--ecms-space-7); }
    .toolbar { display: flex; justify-content: flex-end; margin-block-end: var(--ecms-space-3); }
    .results { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .head { display: flex; flex-direction: column; align-items: center; gap: var(--ecms-space-1); text-align: center; }
    .logo { block-size: 64px; inline-size: auto; max-inline-size: 200px; object-fit: contain; }
    .center { margin: 0; color: var(--ecms-text-2); font-weight: 600; }
    .student { margin: 0; font: var(--ecms-font-title); font-weight: 600; }
    .meta { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px var(--ecms-space-4); margin: 0; color: var(--ecms-text-2); font-size: 13px;
      span { display: inline-flex; align-items: center; gap: 4px; } tui-icon { font-size: 16px; color: var(--ecms-text-3); } }
    .powered { display: flex; flex-direction: column; align-items: center; gap: 3px; margin-block-start: var(--ecms-space-3); font-size: 10px;
      color: var(--ecms-text-3); img { display: block; block-size: 22px; inline-size: auto; } }
    .state { padding: var(--ecms-space-5); border-radius: var(--ecms-radius-l); background: var(--ecms-surface); border: 1px solid var(--ecms-border); }
    .skeleton { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .sk { display: block; border-radius: var(--ecms-radius-s); }
    .sk-title { block-size: 32px; inline-size: 55%; }
    .sk-line { block-size: 16px; inline-size: 40%; }
    .sk-block { block-size: 140px; }
    @media (max-width: 599.98px) { .page { padding-inline: var(--ecms-space-3); } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PublicResultsPage {
  private api = inject(MarksApi);
  private pageTitle = inject(PageTitle);
  protected i18n = inject(I18nService);
  protected readonly TID = TID;

  /** route param */
  readonly token = input.required<string>();

  readonly data = signal<PublicResultsData | null>(null);
  readonly state = signal<LoadState>('loading');
  private readonly attempt = signal(0);
  readonly centerName = computed(() => {
    const c = this.data()?.center;
    return c ? (this.i18n.lang() === 'en' && c.nameEn ? c.nameEn : c.nameAr) : '';
  });

  constructor() {
    usePublicLinkMeta();
    effect((onCleanup) => {
      const token = this.token();
      this.attempt();
      this.i18n.lang(); // names come in the request's language
      // a link that cannot be a results link is not worth a request
      if (!RESULTS_TOKEN_RE.test(token)) {
        this.state.set('not-found');
        return;
      }
      const sub = this.api.publicResults(token).subscribe({
        next: (d) => {
          this.data.set(d);
          this.state.set('ready');
        },
        error: (e: HttpErrorResponse) => {
          if (this.data()) return; // a language switch that failed keeps the page on screen
          this.state.set(e.status === 404 ? 'not-found' : 'failed');
        },
      });
      onCleanup(() => sub.unsubscribe());
    });
    effect(() => {
      const d = this.data();
      this.pageTitle.set(d ? this.i18n.t('marks.docTitle', { name: d.student.name }) : this.i18n.t('marks.title'));
    });
  }

  retry(): void {
    this.state.set('loading');
    this.attempt.update((n) => n + 1);
  }
}
