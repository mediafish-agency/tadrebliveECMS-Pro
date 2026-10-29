import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked, type Type } from '@angular/core';
import { NgComponentOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSkeleton } from '@taiga-ui/kit';
import { LEARNING_ERRORS, LEARN_PATHS, LEARN_TID, youtubeLrnEmbed, type LearnLessonView, type LrnEmbed, type LrnFileLink } from '@ecms/shared';
import type { LrnPlayTransport } from '@ecms/client/learn/player-core';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LrnContent, LrnEmbedView } from '../../../shared/learning-content';
import { type PortalMessage } from '@ecms/client/portal/portal-errors';
import { PortalMessagePipe } from '../ui/portal-message.pipe';
import { LearnApi } from './learn-api';
import { learnMessage } from './learn-errors';
import { LearnLoad } from './learn-load';
import { LEARN_KIND_ICONS, WatchRanges, isYoutubeId } from './learn-model';
import { LEARN_STYLES, LearnBack, LearnProblemView, lockText } from './learn-ui';

/** The test ids of a lesson from another platform (web-local: LEARN_TID is step 0's). */
export const LEARN_EMBED_TID = { frame: LEARN_TID.lesson.embed, play: 'learn-embed-play', missing: 'learn-embed-missing' } as const;

/** How often a YouTube lesson's watched ranges are reported (the API coalesces them). */
const FLUSH_MS = 30_000;
/** A PDF link is asked again this long before it expires (it lives 5 minutes). */
const LINK_EARLY_MS = 20_000;

/**
 * OWNER: L-W3. /portal/learn/s/:id/l/:lessonId — one lesson, by its kind:
 *  - text: the body (the content kit: math, chemistry, tables, images) and «تم» when read;
 *  - YouTube: the press-to-load player (the shared facade, shared/learning-content/lrn-embed.ts, listening to the
 *    widget protocol); what was watched is reported every 30 s, when leaving (a keepalive write) and at the end
 *    (completed);
 *  - another platform (Phase 9b, `embed`): the same facade — nothing is asked of the platform before the press, which
 *    names the platform and the host —, then its frame (sandboxed; embed.ts); «تم» when watched (its player tells us
 *    nothing);
 *  - PDF: «فتح الملف» (or «تنزيل الملف» when the center allows downloading) opens the 5-minute link as a page of its
 *    own — the SPA never fetches nor frames the file —, and «تم»;
 *  - quiz: the way to the quiz's page;
 *  - video (P2, Phase 9b W4): the protected player (shared/learning-player/lrn-player.ts, its own lazy chunk; hls.js
 *    another), on the session's per-session playlists and keys; an app-only lesson says so.
 * Then the lesson's notes, and the previous / next lessons. A locked lesson says why (the date, the lesson before).
 */
@Component({
  selector: 'ecms-learn-lesson',
  imports: [
    NgComponentOutlet, RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiIcon, TuiSkeleton, LrnContent, LearnBack, LearnProblemView, LrnEmbedView,
    PortalMessagePipe, ...I18N_PIPES,
  ],
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.lesson.page" [attr.data-kind]="load.data()?.kind">
      @if (load.data(); as v) {
        <ecms-learn-back [link]="['/portal/learn/s', studentId(), 'c', v.courseId]" [label]="t('portal.learn.backToCourse')" />
      } @else {
        <ecms-learn-back [link]="['/portal/learn/s', studentId()]" [label]="t('portal.learn.myCourses')" />
      }
      @switch (load.state()) {
        @case ('loading') {
          <div class="page" aria-busy="true" [attr.aria-label]="t('portal.loading')">
            <span class="sk sk-title" [tuiSkeleton]="true"></span><span class="sk sk-card" [tuiSkeleton]="true"></span>
          </div>
        }
        @case ('failed') {
          <ecms-learn-problem [problem]="load.problem()" [message]="lockMessage()" [back]="['/portal/learn/s', studentId()]" (retry)="reload()" />
        }
        @default {
          @if (load.data(); as v) {
            <header class="head lesson-head">
              <span class="kind" aria-hidden="true"><tui-icon [icon]="icons[v.kind]" /></span>
              <div>
                <h1>{{ v.title | l }}</h1>
                <p class="sub small">{{ t('portal.learn.kind.' + v.kind) }}</p>
              </div>
            </header>

            @switch (v.kind) {
              @case ('text') {
                <article class="card body" [attr.data-testid]="TID.lesson.body">
                  <ecms-lrn-content [doc]="v.body" [docMedia]="v.docMedia" />
                </article>
              }
              @case ('youtube') {
                @if (youtubeEmbed(v); as e) {
                  <ecms-lrn-embed [embed]="e" [title]="v.title | l" [listen]="true" [startAt]="v.progress.positionSec" [testId]="TID.lesson.youtube"
                                  [playTestId]="TID.lesson.youtubePlay" (tick)="watched.tick($event.time, $event.playing)" (ended)="youtubeEnded()" />
                } @else {
                  <p class="note warn"><tui-icon icon="@tui.triangle-alert" />{{ t('portal.learn.youtube.missing') }}</p>
                }
              }
              @case ('embed') {
                @if (v.embed) {
                  <ecms-lrn-embed [embed]="v.embed" [title]="v.title | l" [testId]="EMBED_TID.frame" [playTestId]="EMBED_TID.play" />
                } @else {
                  <p class="note warn" [attr.data-testid]="EMBED_TID.missing"><tui-icon icon="@tui.triangle-alert" />{{ t('portal.learn.youtube.missing') }}</p>
                }
              }
              @case ('pdf') {
                <div class="card pdf">
                  <span class="pdf-ico" aria-hidden="true"><tui-icon icon="@tui.file-type" /></span>
                  <div class="pdf-main">
                    <p>{{ t(v.pdf?.download ? 'portal.learn.pdf.hintDownload' : 'portal.learn.pdf.hint') }}</p>
                    @if (link(); as l) {
                      <a tuiButton appearance="accent" size="m" [iconStart]="v.pdf?.download ? '@tui.download' : '@tui.external-link'" [href]="l.url" target="_blank"
                         rel="noopener noreferrer" [attr.data-testid]="TID.lesson.pdf">{{ t(v.pdf?.download ? 'portal.learn.pdf.download' : 'portal.learn.pdf.open') }}</a>
                    } @else if (linkError(); as err) {
                      <p class="note bad" role="alert"><tui-icon icon="@tui.circle-alert" />{{ err | portalMessage }}</p>
                      <button tuiButton type="button" appearance="secondary" size="m" iconStart="@tui.refresh-cw" (click)="fetchLink()">{{ t('portal.retry') }}</button>
                    } @else {
                      <button tuiButton type="button" appearance="accent" size="m" [loading]="true" disabled>{{ t('portal.learn.pdf.open') }}</button>
                    }
                  </div>
                </div>
              }
              @case ('quiz') {
                <div class="card quiz">
                  <p>{{ t('portal.learn.quizLesson') }}</p>
                  @if (v.quizId) {
                    <a tuiButton appearance="accent" size="m" iconStart="@tui.list-checks" [routerLink]="['/portal/learn/s', studentId(), 'q', v.quizId]"
                       [attr.data-testid]="TID.lesson.quiz">{{ t('portal.learn.openQuiz') }}</a>
                  }
                </div>
              }
              @case ('video') {
                @if (v.video?.appOnly) {
                  <p class="note info" [attr.data-testid]="'learn-video-app-only'"><tui-icon icon="@tui.smartphone" />{{ appOnlyText() }}</p>
                } @else if (player(); as comp) {
                  <ng-container *ngComponentOutlet="comp; inputs: playerInputs()" />
                } @else if (playerFailed()) {
                  <p class="note bad" role="alert"><tui-icon icon="@tui.circle-alert" />{{ t('portal.problem.offline.title') }}</p>
                  <button tuiButton type="button" appearance="secondary" size="m" iconStart="@tui.refresh-cw" (click)="loadPlayer(v)">{{ t('portal.retry') }}</button>
                } @else {
                  <span class="sk sk-card" [tuiSkeleton]="true"></span>
                }
              }
            }

            @if (v.kind !== 'text' && v.body) {
              <section class="card notes" [attr.aria-label]="t('portal.learn.notes')">
                <h2 class="section">{{ t('portal.learn.notes') }}</h2>
                <ecms-lrn-content [doc]="v.body" [docMedia]="v.docMedia" />
              </section>
            }

            @if (v.kind === 'text' || v.kind === 'pdf' || v.kind === 'embed') {
              <div class="done-row">
                @if (completed()) {
                  <p class="note ok" role="status" [attr.data-testid]="TID.lesson.completed"><tui-icon icon="@tui.circle-check" />{{ t('portal.learn.completed') }}</p>
                } @else {
                  @if (doneError(); as err) {
                    <p class="note bad" role="alert"><tui-icon icon="@tui.circle-alert" />{{ err | portalMessage }}</p>
                  }
                  <button tuiButton type="button" appearance="accent" size="l" class="wide" iconStart="@tui.check" [loading]="marking()" (click)="markDone()"
                          [attr.data-testid]="TID.lesson.done">{{ t('portal.learn.markDone') }}</button>
                }
              </div>
            } @else if (v.kind === 'youtube' && completed()) {
              <p class="note ok" role="status" [attr.data-testid]="TID.lesson.completed"><tui-icon icon="@tui.circle-check" />{{ t('portal.learn.completed') }}</p>
            }

            <nav class="pager" [attr.aria-label]="t('portal.learn.pager')">
              @if (v.prevLessonId) {
                <a tuiButton appearance="secondary" size="m" class="prev" [iconStart]="rtl() ? '@tui.arrow-right' : '@tui.arrow-left'" [routerLink]="['/portal/learn/s', studentId(), 'l', v.prevLessonId]"
                   [attr.data-testid]="TID.lesson.prev">{{ t('portal.learn.prev') }}</a>
              }
              @if (v.nextLessonId) {
                <a tuiButton [appearance]="completed() ? 'accent' : 'secondary'" size="m" class="next" [iconEnd]="rtl() ? '@tui.arrow-left' : '@tui.arrow-right'"
                   [routerLink]="['/portal/learn/s', studentId(), 'l', v.nextLessonId]" [attr.data-testid]="TID.lesson.next">{{ t('portal.learn.next') }}</a>
              }
            </nav>
          }
        }
      }
    </section>
  `,
  styles: `
    ${LEARN_STYLES}
    .lesson-head { display: flex; align-items: flex-start; gap: 12px; }
    .kind { display: grid; place-items: center; flex: none; inline-size: 44px; block-size: 44px; border-radius: var(--ecms-radius-m);
      background: var(--portal-primary-tint, var(--ecms-surface-2)); color: var(--portal-primary-on-tint, var(--ecms-text)); tui-icon { font-size: 22px; } }
    .body { padding-block: 20px; }
    .pdf { display: flex; gap: 16px; align-items: flex-start; }
    .pdf-ico { display: grid; place-items: center; flex: none; inline-size: 56px; block-size: 56px; border-radius: 16px; background: var(--ecms-bad-bg); color: var(--ecms-bad);
      tui-icon { font-size: 26px; } }
    .pdf-main { flex: 1 1 auto; min-inline-size: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 12px; }
    .pdf-main p, .quiz p { margin: 0; line-height: 1.7; }
    .quiz { display: flex; flex-direction: column; align-items: flex-start; gap: 12px; }
    .notes h2 { margin: 0 0 8px; }
    .done-row { display: flex; flex-direction: column; gap: 8px; }
    .pager { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; }
    .pager .next { margin-inline-start: auto; }
    @media (min-width: 600px) { .wide { inline-size: auto; align-self: flex-start; min-inline-size: 200px; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearnLessonPage {
  protected readonly TID = LEARN_TID;
  protected readonly icons = LEARN_KIND_ICONS;
  private readonly api = inject(LearnApi);
  private readonly i18n = inject(I18nService);

  readonly id = input.required<string>();
  readonly lessonId = input.required<string>();
  protected readonly studentId = computed(() => Number(this.id()));
  protected readonly load = new LearnLoad<LearnLessonView>();
  protected readonly lockMessage = computed(() => {
    const l = this.load.lock();
    return l ? lockText(this.i18n, l) : null;
  });

  protected readonly completed = signal(false);
  protected readonly marking = signal(false);
  protected readonly doneError = signal<PortalMessage | null>(null);
  protected readonly link = signal<LrnFileLink | null>(null);
  protected readonly linkError = signal<PortalMessage | null>(null);
  protected watched = new WatchRanges();
  protected readonly rtl = computed(() => this.i18n.isRtl());
  private linkTimer: ReturnType<typeof setTimeout> | null = null;
  private seq = 0;

  constructor() {
    effect(() => {
      const sid = this.studentId();
      const lid = Number(this.lessonId());
      this.i18n.lang();
      untracked(() => void this.open(sid, lid));
    });
    // YouTube: what was watched, every 30 s, and once more when leaving (the page or the app)
    const flush = setInterval(() => this.flushWatched(false), FLUSH_MS);
    const onHide = () => this.flushWatched(true);
    const onVisible = () => {
      if (document.visibilityState === 'hidden') this.flushWatched(true);
      else this.refreshLinkIfStale();
    };
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVisible);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(flush);
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVisible);
      if (this.linkTimer) clearTimeout(this.linkTimer);
      this.flushWatched(true);
    });
  }

  protected readonly EMBED_TID = LEARN_EMBED_TID;

  /* ------------------------------------------------------------------ protected video (Phase 9b, W4) */

  /** the player's component (its chunk is loaded for a video lesson only) and its inputs */
  protected readonly player = signal<Type<unknown> | null>(null);
  protected readonly playerInputs = signal<Record<string, unknown>>({});
  protected readonly playerFailed = signal(false);
  protected readonly appOnlyText = computed(() => this.i18n.l(LEARNING_ERRORS.learn_app_only.message));

  protected async loadPlayer(v: LearnLessonView): Promise<void> {
    const run = this.seq;
    this.playerFailed.set(false);
    try {
      const { LrnPlayer } = await import('../../../shared/learning-player/lrn-player');
      if (run !== this.seq) return;
      const sid = this.studentId();
      const transport: LrnPlayTransport = {
        start: (body) => this.api.playStart(sid, v.id, body),
        beat: (session, body) => this.api.playBeat(session, body),
        end: (session, pos) => this.api.playEnd(session, pos),
        bearer: () => this.api.bearer(),
      };
      const video = v.video;
      this.playerInputs.set({
        transport, title: this.i18n.l(v.title), durationSec: video?.durationSec ?? 0, posterUrl: video?.posterUrl ?? null, audience: 'learner',
        views: video?.maxViews ? { used: Math.floor((video.viewsUsed ?? 0) * 10) / 10, max: video.maxViews } : null,
      });
      this.player.set(LrnPlayer);
    } catch {
      if (run === this.seq) this.playerFailed.set(true);
    }
  }

  /** A YouTube lesson's frame: its stored embed (start, title), else the P1 id's (a malformed id: none). */
  protected youtubeEmbed(v: LearnLessonView): LrnEmbed | null {
    if (v.embed?.provider === 'youtube') return v.embed;
    return isYoutubeId(v.youtubeId) ? youtubeLrnEmbed(v.youtubeId) : null;
  }

  protected reload(): void {
    void this.open(this.studentId(), Number(this.lessonId()));
  }

  private async open(sid: number, lid: number): Promise<void> {
    this.flushWatched(true); // the lesson before (a «التالي» within this page)
    this.lessonOpen = null;
    this.watched = new WatchRanges();
    const run = ++this.seq;
    this.link.set(null);
    this.linkError.set(null);
    this.player.set(null);
    this.doneError.set(null);
    if (this.linkTimer) clearTimeout(this.linkTimer);
    const v = await this.load.run(() => this.api.lesson(sid, lid));
    if (!v || run !== this.seq) return;
    this.lessonOpen = { sid, lid: v.id, kind: v.kind };
    this.completed.set(v.progress.status === 'completed');
    if (v.kind === 'pdf') void this.fetchLink();
    if (v.kind === 'video' && !v.video?.appOnly) void this.loadPlayer(v);
  }

  /** the lesson on screen (the target of the progress writes) */
  private lessonOpen: { sid: number; lid: number; kind: LearnLessonView['kind'] } | null = null;

  /* ------------------------------------------------------------------ «تم» (text, PDF) */

  protected async markDone(): Promise<void> {
    const o = this.lessonOpen;
    if (!o || this.marking()) return;
    this.marking.set(true);
    this.doneError.set(null);
    try {
      await this.api.progress(o.sid, o.lid, { position: 0, watched: [], completed: true });
      this.completed.set(true);
    } catch (e) {
      this.doneError.set(learnMessage(e));
    } finally {
      this.marking.set(false);
    }
  }

  /* ------------------------------------------------------------------ YouTube */

  protected youtubeEnded(): void {
    const o = this.lessonOpen;
    if (!o || o.kind !== 'youtube') return;
    const watched = this.watched.take();
    void this.api.progress(o.sid, o.lid, { position: Math.floor(this.watched.position), watched, completed: true }).then(
      () => this.completed.set(true),
      () => undefined,
    );
  }

  /** Report what was watched since the last report (nothing when nothing was). `leaving`: a keepalive write. */
  private flushWatched(leaving: boolean): void {
    const o = this.lessonOpen;
    if (!o || o.kind !== 'youtube') return;
    const watched = this.watched.take();
    if (!watched.length) return;
    const body = { position: Math.floor(this.watched.position), watched };
    if (leaving) this.api.keepalive('POST', LEARN_PATHS.student(o.sid).progress(o.lid), body);
    else void this.api.progress(o.sid, o.lid, body).catch(() => undefined);
  }

  /* ------------------------------------------------------------------ PDF */

  /** The 5-minute link, asked again shortly before it expires while the page is on screen. */
  protected async fetchLink(): Promise<void> {
    const o = this.lessonOpen;
    if (!o || o.kind !== 'pdf') return;
    const run = this.seq;
    this.linkError.set(null);
    try {
      const l = await this.api.pdf(o.sid, o.lid);
      if (run !== this.seq) return;
      this.link.set(l);
      if (this.linkTimer) clearTimeout(this.linkTimer);
      const wait = Date.parse(l.expiresAt) - Date.now() - LINK_EARLY_MS;
      this.linkTimer = setTimeout(() => {
        if (document.visibilityState === 'visible') void this.fetchLink();
      }, Math.max(10_000, Number.isFinite(wait) ? wait : 60_000));
    } catch (e) {
      if (run !== this.seq) return;
      this.link.set(null);
      this.linkError.set(learnMessage(e));
    }
  }

  private refreshLinkIfStale(): void {
    const l = this.link();
    if (this.lessonOpen?.kind === 'pdf' && (!l || Date.parse(l.expiresAt) - Date.now() < LINK_EARLY_MS)) void this.fetchLink();
  }
}
