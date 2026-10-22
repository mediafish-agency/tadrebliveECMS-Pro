import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiButton, TuiCheckbox, TuiDialog, TuiIcon, TuiRadio } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSkeleton } from '@taiga-ui/kit';
import {
  LEARN_PATHS, LEARN_TID, QUIZ_LIMITS, type AnyQuestionResponse, type AnyQuestionType, type AttemptAnswersRequest, type AttemptItemView, type AttemptResult,
  type AttemptView,
} from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LrnContent } from '../../../shared/learning-content';
import { errorCode, isOffline, type PortalMessage } from '@ecms/client/portal/portal-errors';
import { PortalMessagePipe } from '../ui/portal-message.pipe';
import { LearnApi } from './learn-api';
import { learnMessage } from './learn-errors';
import { LearnLoad } from './learn-load';
import { AttemptWatch } from './learn-anticheat';
import {
  CHOICE_LETTERS, clockText, isAnswered, isP3Type, isPicked, remainingMs, responseToSend, tapChoice, unanswered, warningDue, TIMER_WARNINGS_MIN,
} from './learn-model';
import { LearnP3Taker } from './learn-p3';
import { LEARN_P3_TID } from './learn-p3-tids';
import { LEARN_STYLES, LearnBack, LearnProblemView } from './learn-ui';

type SaveState = 'idle' | 'saving' | 'saved' | 'offline' | 'failed';

/**
 * OWNER: L-W3. /portal/learn/s/:id/a/:attemptId — the quiz taker (docs/PHASE9-LMS-PLAN.md §9.2):
 *  - a top bar with the time left, counted from the SERVER's clock (AttemptView.serverNow, never the device's alone),
 *    with a polite warning at 5 and 1 minutes; at zero the answers are saved and the attempt submitted;
 *  - the questions with their math (the content kit), the choices as large tap targets, «السؤال 3 من 10»; every
 *    question on one page, or one per page with a question map (allowBack), or one at a time with «التالي» and no way
 *    back (the API's cursor: `next` saves the current one and gives the next);
 *  - autosave: the changed answers every 10 s, on a page change, when the tab hides, when the page goes away (a
 *    keepalive write) and when the connection is back — «تم الحفظ» / «جارٍ الحفظ…» / «غير متصل: سيتم الحفظ عند عودة
 *    الاتصال»; a reload resumes where it was (the saved answers come back with the attempt);
 *  - «تسليم» with a confirmation listing the questions without an answer; then the result as the quiz shows it.
 * An attempt that ended meanwhile (409 learn_attempt_closed: the time is over and the answers were kept) shows its result.
 * L-T (Phase 9b quiz2): the P3 types answer through learn-p3.ts (typed, matched, ordered, written; an empty answer is
 * saved as null), and the anti-cheat counters (learn-anticheat.ts: the page hidden, the window blurred, fullscreen left,
 * copy / paste / the context menu prevented in the quiz area, another tab of the attempt) travel as `events` deltas with
 * the next save — the autosave also sends when only they are pending, a failed save keeps them, the keepalive save on
 * pagehide carries them. They are flags for the teacher: nothing here blocks or ends the attempt because of them.
 */
@Component({
  selector: 'ecms-learn-attempt',
  imports: [
    FormsModule, RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiCheckbox, TuiDialog, TuiIcon, TuiRadio, TuiSkeleton, LrnContent, LearnBack,
    LearnProblemView, LearnP3Taker, PortalMessagePipe, ...I18N_PIPES,
  ],
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.quiz.taker" [attr.data-mode]="mode()">
      @switch (load.state()) {
        @case ('loading') {
          <div class="page" aria-busy="true" [attr.aria-label]="t('portal.loading')">
            <span class="sk sk-title" [tuiSkeleton]="true"></span><span class="sk sk-card" [tuiSkeleton]="true"></span>
          </div>
        }
        @case ('failed') {
          <ecms-learn-back [link]="['/portal/learn/s', studentId()]" [label]="t('portal.learn.myCourses')" />
          <ecms-learn-problem [problem]="load.problem()" [back]="['/portal/learn/s', studentId()]" (retry)="reload()" />
        }
        @default {
          @if (result(); as r) {
            <!-- the result, as the quiz's review mode shows it -->
            <div class="card result" [attr.data-testid]="TID.quiz.result" [attr.data-status]="r.status">
              <span class="result-ico" aria-hidden="true"><tui-icon [icon]="r.passed === false ? '@tui.circle-x' : '@tui.circle-check'" /></span>
              <h1 tabindex="-1" id="learn-result-title">{{ t(endedByTime() ? 'portal.learn.attempt.timeUp' : 'portal.learn.attempt.submitted') }}</h1>
              @if (r.score !== undefined && r.maxScore !== undefined) {
                <p class="score" [attr.data-testid]="TID.quiz.score">{{ t('portal.learn.quiz.score', { score: (r.score | num), max: (r.maxScore | num) }) }}</p>
                @if (r.passed !== undefined) {
                  <p class="pill" [class.ok]="r.passed" [class.warn]="!r.passed">{{ t(r.passed ? 'portal.learn.attempt.passed' : 'portal.learn.attempt.notPassed') }}</p>
                }
              } @else {
                <p class="muted">{{ t('portal.learn.attempt.noScore') }}</p>
              }
              @if (r.pendingGrading) { <p class="note info"><tui-icon icon="@tui.hourglass" />{{ t('portal.learn.attempt.pending') }}</p> }
              <div class="actions center">
                @if (r.review === 'answers_after_submit' || r.review === 'full_after_close') {
                  <a tuiButton appearance="accent" size="m" [routerLink]="['/portal/learn/s', studentId(), 'a', attemptId(), 'review']" [attr.data-testid]="TID.quiz.openReview">
                    {{ t('portal.learn.quiz.openReview') }}</a>
                }
                @if (quizId(); as qid) {
                  <a tuiButton appearance="secondary" size="m" [routerLink]="['/portal/learn/s', studentId(), 'q', qid]">{{ t('portal.learn.attempt.backToQuiz') }}</a>
                }
                <a tuiButton appearance="flat" size="m" [routerLink]="['/portal/learn/s', studentId()]">{{ t('portal.learn.myCourses') }}</a>
              </div>
            </div>
          } @else if (view()?.status === 'void') {
            <div class="card result" [attr.data-testid]="TID.quiz.result" data-status="void">
              <h1 tabindex="-1" id="learn-result-title">{{ t('portal.learn.attempt.ended') }}</h1>
              @if (closedMessage(); as m) { <p class="muted">{{ m | portalMessage }}</p> }
              <div class="actions center">
                @if (quizId(); as qid) {
                  <a tuiButton appearance="secondary" size="m" [routerLink]="['/portal/learn/s', studentId(), 'q', qid]">{{ t('portal.learn.attempt.backToQuiz') }}</a>
                }
                <a tuiButton appearance="flat" size="m" [routerLink]="['/portal/learn/s', studentId()]">{{ t('portal.learn.myCourses') }}</a>
              </div>
            </div>
          } @else if (view(); as v) {
            <h1 class="sr-only">{{ t('portal.learn.attempt.title') }}</h1>
            <!-- the top bar: progress, the save state, the time left -->
            <div class="bar" role="group" [attr.aria-label]="t('portal.learn.attempt.status')">
              <span class="bar-count">{{ t('portal.learn.attempt.answered', { n: (answeredCount() | num), total: (v.total | num) }) }}</span>
              <span class="save" [attr.data-save]="saveState()" [attr.data-testid]="TID.quiz.save">
                @switch (saveState()) {
                  @case ('saving') { <tui-icon icon="@tui.loader" />{{ t('portal.learn.attempt.saving') }} }
                  @case ('saved') { <tui-icon icon="@tui.cloud-check" />{{ t('portal.learn.attempt.saved') }} }
                  @case ('offline') { <tui-icon icon="@tui.wifi-off" />{{ t('portal.learn.attempt.offline') }} }
                  @case ('failed') { <tui-icon icon="@tui.cloud-alert" />{{ t('portal.learn.attempt.saveFailed') }} }
                  @default { }
                }
              </span>
              @if (left() !== null) {
                <span class="timer" [class.warn]="left()! <= warnMs" [class.bad]="left()! <= lastMs" [attr.data-testid]="TID.quiz.timer" role="timer"
                      [attr.aria-label]="t('portal.learn.attempt.timeLeft')">
                  <tui-icon icon="@tui.timer" aria-hidden="true" /><bdi dir="ltr" class="num">{{ clock() }}</bdi>
                </span>
              }
            </div>
            <p class="sr-only" aria-live="polite" [attr.data-testid]="TID.quiz.warning">{{ announcement() }}</p>
            @if (clipboardNote()) {
              <p class="note info" [attr.data-testid]="P3TID.clipboardNote"><tui-icon icon="@tui.clipboard-x" />{{ t('portal.learn.p3.noClipboard') }}</p>
            }
            @if (closedMessage(); as m) { <p class="note bad" role="alert"><tui-icon icon="@tui.circle-alert" />{{ m | portalMessage }}</p> }

            @if (mode() !== 'cursor') {
              <nav class="map" [attr.aria-label]="t('portal.learn.attempt.map')">
                @for (it of v.items; track it.itemNo) {
                  <button type="button" class="map-item" [class.answered]="answered(it.itemNo)" [class.current]="mode() === 'paged' && it.itemNo === shown()[0]?.itemNo"
                          [attr.aria-current]="mode() === 'paged' && it.itemNo === shown()[0]?.itemNo ? 'step' : null" (click)="goTo(it.itemNo)"
                          [attr.aria-label]="t(answered(it.itemNo) ? 'portal.learn.attempt.mapAnswered' : 'portal.learn.attempt.mapOpen', { n: it.itemNo })">
                    <span class="num">{{ it.itemNo | num }}</span>
                  </button>
                }
              </nav>
            }

            @for (it of shown(); track it.itemNo) {
              <section class="card item" [id]="'learn-item-' + it.itemNo" [attr.data-testid]="TID.quiz.item" [attr.data-item]="it.itemNo" [attr.data-type]="it.type">
                <h2 class="qno" [id]="'learn-q-' + it.itemNo + '-title'">{{ t('portal.learn.attempt.question', { i: (it.itemNo | num), n: (v.total | num) }) }}</h2>
                <ecms-lrn-content class="stem" [doc]="it.stem" [docMedia]="v.docMedia" />
                @if (isP3(it.type)) {
                  <ecms-learn-p3-taker role="group" [attr.aria-labelledby]="'learn-q-' + it.itemNo + '-title'" [item]="it" [response]="responseOf(it.itemNo)"
                                       [docMedia]="v.docMedia" [disabled]="busy()" (changed)="answer(it, $event)" />
                } @else {
                  @if (it.type === 'mcq_multi') { <p class="muted small">{{ t('portal.learn.attempt.multi') }}</p> }
                  <div class="choices" [attr.role]="it.type === 'mcq_multi' ? 'group' : 'radiogroup'" [attr.aria-labelledby]="'learn-q-' + it.itemNo + '-title'">
                    @if (it.type === 'true_false') {
                      @for (b of [true, false]; track b) {
                        <label class="choice" [class.on]="picked(it.itemNo, b)">
                          <input tuiRadio type="radio" [name]="'learn-q-' + it.itemNo" [value]="b" [ngModel]="valueOf(it.itemNo)" (ngModelChange)="tap(it, b)"
                                 [disabled]="busy()" [attr.data-testid]="TID.quiz.choice" />
                          <span class="choice-text">{{ t(b ? 'portal.learn.attempt.true' : 'portal.learn.attempt.false') }}</span>
                        </label>
                      }
                    } @else {
                      @for (c of it.choices; track c.id; let i = $index) {
                        <label class="choice" [class.on]="picked(it.itemNo, c.id)">
                          @if (it.type === 'mcq_multi') {
                            <input tuiCheckbox type="checkbox" [ngModel]="picked(it.itemNo, c.id)" (ngModelChange)="tap(it, c.id)" [disabled]="busy()" [attr.data-testid]="TID.quiz.choice" />
                          } @else {
                            <input tuiRadio type="radio" [name]="'learn-q-' + it.itemNo" [value]="c.id" [ngModel]="choiceOf(it.itemNo)" (ngModelChange)="tap(it, c.id)"
                                   [disabled]="busy()" [attr.data-testid]="TID.quiz.choice" />
                          }
                          <span class="letter" aria-hidden="true">{{ letter(i) }}</span>
                          <ecms-lrn-content class="choice-text" [doc]="c.doc" [docMedia]="v.docMedia" [compact]="true" />
                        </label>
                      }
                    }
                  </div>
                }
              </section>
            } @empty {
              @if (mode() === 'cursor') {
                <div class="card all-done"><tui-icon icon="@tui.circle-check" aria-hidden="true" /><p>{{ t('portal.learn.attempt.allDone') }}</p></div>
              }
            }

            <div class="nav">
              @switch (mode()) {
                @case ('paged') {
                  <button tuiButton type="button" appearance="secondary" size="m" [disabled]="index() === 0" (click)="goTo(v.items[index() - 1]!.itemNo)"
                          [attr.data-testid]="TID.quiz.prev">{{ t('portal.learn.prev') }}</button>
                  @if (index() < v.items.length - 1) {
                    <button tuiButton type="button" appearance="accent" size="m" (click)="goTo(v.items[index() + 1]!.itemNo)" [attr.data-testid]="TID.quiz.next">{{ t('portal.learn.next') }}</button>
                  }
                }
                @case ('cursor') {
                  @if (v.items.length && v.cursor < v.total) {
                    <button tuiButton type="button" appearance="accent" size="m" [loading]="advancing()" (click)="advance()" [attr.data-testid]="TID.quiz.next">{{ t('portal.learn.next') }}</button>
                  }
                }
              }
              <button tuiButton type="button" size="m" class="submit" [appearance]="lastStep() ? 'accent' : 'secondary'" [loading]="submitting()" (click)="askSubmit()"
                      [attr.data-testid]="TID.quiz.submit">{{ t('portal.learn.attempt.submit') }}</button>
            </div>
            @if (mode() === 'cursor') { <p class="muted small">{{ t('portal.learn.attempt.noBackHint') }}</p> }

            <ng-template [tuiDialog]="confirmOpen()" (tuiDialogChange)="confirmOpen.set($event)" [tuiDialogOptions]="{ label: t('portal.learn.attempt.confirmTitle'), size: 's' }">
              <div class="confirm" [attr.data-testid]="TID.quiz.confirm">
                @if (missing().length) {
                  <p class="note warn"><tui-icon icon="@tui.triangle-alert" />{{ t('portal.learn.attempt.missing', { list: missingText() }) }}</p>
                } @else if (mode() !== 'cursor') {
                  <p>{{ t('portal.learn.attempt.allAnswered') }}</p>
                }
                <p class="muted">{{ t('portal.learn.attempt.confirmText') }}</p>
                <div class="actions">
                  <button tuiButton type="button" appearance="accent" size="m" [loading]="submitting()" (click)="submit()" [attr.data-testid]="TID.quiz.confirmYes">
                    {{ t('portal.learn.attempt.submitNow') }}</button>
                  <button tuiButton type="button" appearance="flat" size="m" (click)="confirmOpen.set(false)">{{ t('portal.learn.attempt.keepGoing') }}</button>
                </div>
              </div>
            </ng-template>
          }
        }
      }
    </section>
  `,
  styles: `
    ${LEARN_STYLES}
    .bar { position: sticky; inset-block-start: 0; z-index: 2; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; padding: 10px 12px;
      margin-inline: -4px; background: var(--ecms-surface); border-radius: var(--ecms-radius-m); box-shadow: var(--ecms-elevation-1); font-size: 14px; }
    .bar-count { font-weight: 600; }
    .save { display: inline-flex; align-items: center; gap: 4px; color: var(--ecms-text-2); font-size: 13px; tui-icon { font-size: 16px; } }
    .save[data-save='offline'], .save[data-save='failed'] { color: var(--ecms-warn); }
    .timer { margin-inline-start: auto; display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border-radius: 999px; font-weight: 700; font-size: 16px;
      background: var(--ecms-surface-2); tui-icon { font-size: 18px; } }
    .timer.warn { background: var(--ecms-warn-bg); color: var(--ecms-warn); }
    .timer.bad { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    .map { display: flex; flex-wrap: wrap; gap: 6px; }
    .map-item { inline-size: 40px; block-size: 40px; border-radius: 50%; border: 1px solid var(--ecms-border); background: var(--ecms-surface); color: var(--ecms-text);
      font: inherit; font-weight: 600; cursor: pointer; }
    .map-item.answered { background: var(--portal-primary-tint, var(--ecms-info-bg)); color: var(--portal-primary-on-tint, var(--ecms-info)); border-color: transparent; }
    .map-item.current { outline: 2px solid var(--portal-primary, var(--ecms-ink)); outline-offset: 2px; }
    .map-item:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .item { margin: 0; display: flex; flex-direction: column; gap: 12px; scroll-margin-block-start: 72px; }
    .qno { margin: 0; font-weight: 700; color: var(--ecms-text-2); font-size: 14px; }
    .stem { font-size: 17px; }
    .choices { display: flex; flex-direction: column; gap: 8px; }
    .choice { display: flex; align-items: center; gap: 12px; min-block-size: 56px; padding: 10px 14px; box-sizing: border-box; border: 1px solid var(--ecms-border);
      border-radius: var(--ecms-radius-m); cursor: pointer; background: var(--ecms-surface); transition: border-color var(--ecms-dur) var(--ecms-ease); }
    .choice:hover { border-color: var(--ecms-text-3); }
    .choice.on { border-color: var(--portal-primary, var(--ecms-ink)); background: var(--portal-primary-tint, var(--ecms-surface-2)); color: var(--portal-primary-on-tint, var(--ecms-text)); }
    .choice input { flex: none; }
    .letter { flex: none; font-weight: 700; min-inline-size: 1.2em; text-align: center; }
    .choice-text { flex: 1 1 auto; min-inline-size: 0; }
    .nav { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .nav .submit { margin-inline-start: auto; }
    .all-done { display: flex; align-items: center; gap: 10px; tui-icon { font-size: 24px; color: var(--ecms-ok); } p { margin: 0; } }
    .result { display: flex; flex-direction: column; align-items: center; gap: 10px; text-align: center; padding-block: 28px; }
    .result h1 { margin: 0; font: var(--ecms-font-title); outline: none; }
    .result p { margin: 0; }
    .result-ico { display: grid; place-items: center; inline-size: 60px; block-size: 60px; border-radius: 50%; background: var(--ecms-ok-bg); color: var(--ecms-ok);
      tui-icon { font-size: 30px; } }
    .score { font-size: 22px; font-weight: 700; }
    .center { justify-content: center; }
    .confirm { display: flex; flex-direction: column; gap: 12px; }
    .confirm p { margin: 0; line-height: 1.7; }
    .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    @media (prefers-reduced-motion: reduce) { .choice { transition: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearnAttemptPage {
  protected readonly TID = LEARN_TID;
  protected readonly P3TID = LEARN_P3_TID;
  protected readonly warnMs = TIMER_WARNINGS_MIN[0] * 60_000;
  protected readonly lastMs = TIMER_WARNINGS_MIN[1] * 60_000;
  private readonly api = inject(LearnApi);
  private readonly i18n = inject(I18nService);

  readonly id = input.required<string>();
  readonly attemptIdParam = input.required<string>({ alias: 'attemptId' });
  protected readonly studentId = computed(() => Number(this.id()));
  protected readonly attemptId = computed(() => Number(this.attemptIdParam()));

  protected readonly load = new LearnLoad<AttemptView>();
  protected readonly view = signal<AttemptView | null>(null);
  protected readonly result = signal<AttemptResult | null>(null);
  protected readonly quizId = signal<number | null>(null);
  protected readonly responses = signal<ReadonlyMap<number, AnyQuestionResponse | null>>(new Map());
  protected readonly saveState = signal<SaveState>('idle');
  protected readonly index = signal(0);
  protected readonly now = signal(Date.now());
  protected readonly announcement = signal('');
  protected readonly closedMessage = signal<PortalMessage | null>(null);
  protected readonly confirmOpen = signal(false);
  protected readonly submitting = signal(false);
  protected readonly advancing = signal(false);
  protected readonly endedByTime = signal(false);
  /** a copy / paste / context menu was prevented: the note stays */
  protected readonly clipboardNote = signal(false);
  protected readonly busy = computed(() => this.submitting() || this.advancing() || !!this.result());

  /** all on one page, one per page with the map, or one at a time with no way back (the API's cursor) */
  protected readonly mode = computed<'all' | 'paged' | 'cursor'>(() => {
    const v = this.view();
    if (!v?.onePerPage) return 'all';
    return v.allowBack ? 'paged' : 'cursor';
  });
  protected readonly shown = computed<AttemptItemView[]>(() => {
    const v = this.view();
    if (!v) return [];
    if (this.mode() === 'paged') return v.items[this.index()] ? [v.items[this.index()]!] : [];
    return v.items;
  });
  protected readonly answeredCount = computed(() => {
    const v = this.view();
    if (!v) return 0;
    // the cursor's earlier questions were saved when «التالي» moved on (counted as seen)
    const before = this.mode() === 'cursor' ? Math.max(0, v.cursor - 1) : 0;
    return before + v.items.filter((it) => isAnswered(this.responses().get(it.itemNo))).length;
  });
  protected readonly left = computed(() => {
    const v = this.view();
    return v ? remainingMs(v.deadlineAt, v.serverNow, this.receivedAt, this.now()) : null;
  });
  protected readonly clock = computed(() => {
    const ms = this.left();
    if (ms === null) return '';
    const s = clockText(ms);
    return this.i18n.lang() === 'ar' && this.i18n.numerals() === 'arab' ? s.replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]!) : s;
  });
  protected readonly missing = computed(() => {
    const v = this.view();
    return v && this.mode() !== 'cursor' ? unanswered(v.items, this.responses()) : [];
  });
  protected readonly missingText = computed(() => {
    const nf = new Intl.NumberFormat(this.i18n.locale());
    return this.missing().map((n) => nf.format(n)).join(this.i18n.lang() === 'ar' ? '، ' : ', ');
  });
  /** the last step: the submit button leads */
  protected readonly lastStep = computed(() => {
    const v = this.view();
    if (!v) return false;
    if (this.mode() === 'cursor') return !v.items.length || v.cursor >= v.total;
    if (this.mode() === 'paged') return this.index() >= v.items.length - 1;
    return true;
  });

  private receivedAt = Date.now();
  /** item numbers changed since the last save */
  private dirty = new Set<number>();
  private saving: Promise<void> | null = null;
  private said = new Set<number>();
  private finishing = false;
  /** the anti-cheat counters (flags only) and their DOM listeners */
  private readonly watch = new AttemptWatch({
    area: inject<ElementRef<HTMLElement>>(ElementRef).nativeElement,
    active: () => this.inProgress(),
    onClipboard: (first) => {
      if (!first) return;
      this.clipboardNote.set(true);
      this.announcement.set(this.i18n.t('portal.learn.p3.noClipboard'));
    },
  });

  constructor() {
    effect(() => {
      const sid = this.studentId();
      const aid = this.attemptId();
      untracked(() => void this.open(sid, aid));
    });
    const clock = setInterval(() => this.onTick(), 1000);
    const autosave = setInterval(() => void this.save(), QUIZ_LIMITS.autosaveSec * 1000);
    const onVisibility = () => {
      const hidden = document.visibilityState === 'hidden';
      this.watch.visibility(hidden);
      // hidden (another tab, or the page going away): the answers waiting, counters only with them — a write of counters
      // alone here would be cut by an unload (WebKit logs that); the 10-s autosave carries them otherwise
      if (hidden) void this.save({ countersAlone: false });
      else this.now.set(Date.now());
    };
    const onHide = () => this.saveOnLeave();
    const onOnline = () => void this.save();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onHide);
    window.addEventListener('online', onOnline);
    this.watch.start();
    inject(DestroyRef).onDestroy(() => {
      clearInterval(clock);
      clearInterval(autosave);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('online', onOnline);
      this.saveOnLeave();
      this.watch.stop();
    });
  }

  protected reload(): void {
    void this.open(this.studentId(), this.attemptId());
  }

  private async open(sid: number, aid: number): Promise<void> {
    this.result.set(null);
    this.closedMessage.set(null);
    this.dirty.clear();
    this.said.clear();
    this.finishing = false;
    const v = await this.load.run(() => this.api.attempt(sid, aid));
    if (!v) return;
    this.quizId.set(v.quizId);
    if (v.status !== 'in_progress') {
      await this.showResult();
      return;
    }
    this.take(v);
  }

  /** A view from the API: its clock and the saved answers (local edits not yet saved win). */
  private take(v: AttemptView): void {
    this.receivedAt = Date.now();
    this.now.set(this.receivedAt);
    const map = new Map<number, AnyQuestionResponse | null>(this.responses());
    for (const it of v.items) if (!this.dirty.has(it.itemNo)) map.set(it.itemNo, it.response);
    this.responses.set(map);
    if (this.view()?.attemptId !== v.attemptId) this.index.set(0);
    this.view.set(v);
    if (v.savedAt && this.saveState() === 'idle') this.saveState.set('saved');
    if (v.status === 'in_progress') this.watch.join(v.attemptId);
  }

  /** An attempt is being taken here (the counters count only then). */
  private inProgress(): boolean {
    const v = this.view();
    return !!v && v.status === 'in_progress' && !this.result() && !this.finishing;
  }

  /* ------------------------------------------------------------------ answers */

  protected answered(no: number): boolean {
    return isAnswered(this.responses().get(no));
  }

  protected isP3(type: AnyQuestionType): boolean {
    return isP3Type(type);
  }

  protected responseOf(no: number): AnyQuestionResponse | null {
    return this.responses().get(no) ?? null;
  }

  /** A P3 taker's new response (kept as typed; a save sends it through responseToSend). */
  protected answer(it: AttemptItemView, r: AnyQuestionResponse | null): void {
    if (this.busy()) return;
    const map = new Map(this.responses());
    map.set(it.itemNo, r);
    this.responses.set(map);
    this.dirty.add(it.itemNo);
  }

  protected picked(no: number, choice: string | boolean): boolean {
    return isPicked(this.responses().get(no), choice);
  }

  protected valueOf(no: number): boolean | null {
    const r = this.responses().get(no);
    return r && 'value' in r ? r.value : null;
  }

  protected choiceOf(no: number): string | null {
    const r = this.responses().get(no);
    return r && 'choice' in r ? r.choice : null;
  }

  protected letter(i: number): string {
    return CHOICE_LETTERS[this.i18n.lang()][i] ?? String(i + 1);
  }

  protected tap(it: AttemptItemView, choice: string | boolean): void {
    if (this.busy()) return;
    const next = tapChoice(it.type, this.responses().get(it.itemNo) ?? null, choice);
    const map = new Map(this.responses());
    map.set(it.itemNo, next);
    this.responses.set(map);
    this.dirty.add(it.itemNo);
  }

  /** The map / «السابق» / «التالي» of the paged mode (a page change saves); the map in the list scrolls to the question. */
  protected goTo(no: number): void {
    const v = this.view();
    if (!v) return;
    if (this.mode() === 'paged') {
      const i = v.items.findIndex((it) => it.itemNo === no);
      if (i >= 0) this.index.set(i);
      void this.save();
    }
    setTimeout(() => {
      const el = document.getElementById(`learn-item-${no}`);
      el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      el?.querySelector<HTMLElement>('input, select, textarea, button')?.focus({ preventScroll: true });
    });
  }

  /* ------------------------------------------------------------------ saving */

  /**
   * The changed answers and the anti-cheat counters since the last save (one write; a newer change during it waits for
   * the next). Counters alone are sent too, quietly (the save state shows answers only); a failed write keeps both.
   */
  private save(o: { countersAlone?: boolean } = {}): Promise<void> {
    if (this.saving) return this.saving;
    const v = this.view();
    const countersDue = o.countersAlone !== false && this.watch.counters.any;
    if (!v || v.status !== 'in_progress' || this.result() || (!this.dirty.size && !countersDue)) return Promise.resolve();
    const items = [...this.dirty];
    this.dirty.clear();
    const counters = this.watch.counters;
    const events = counters.take(Date.now());
    const body: AttemptAnswersRequest = { answers: items.map((item) => ({ item, response: responseToSend(this.responses().get(item)) })), ...(events ? { events } : {}) };
    if (items.length) this.saveState.set('saving');
    this.saving = (async () => {
      try {
        await this.api.saveAnswers(this.studentId(), v.attemptId, body);
        if (items.length) this.saveState.set(this.dirty.size ? 'idle' : 'saved');
      } catch (e) {
        for (const i of items) this.dirty.add(i);
        counters.giveBack(events);
        if (errorCode(e) === 'learn_attempt_closed') {
          this.dirty.clear();
          await this.closed(e);
        } else if (items.length) {
          this.saveState.set(isOffline(e) ? 'offline' : 'failed');
        }
      } finally {
        this.saving = null;
      }
    })();
    return this.saving;
  }

  /** The page goes away: the unsaved answers and the counters in one keepalive write. */
  private saveOnLeave(): void {
    const v = this.view();
    if (!v || v.status !== 'in_progress' || this.result()) return;
    // a keepalive write only when answers wait (as before Q2): the counters ride along then, never alone — WebKit
    // reports a keepalive PUT cut by the page's unload as a console error, and the counters are signals, not answers
    if (!this.dirty.size) return;
    const events = this.watch.counters.take(Date.now());
    const answers = [...this.dirty].map((item) => ({ item, response: responseToSend(this.responses().get(item)) }));
    this.dirty.clear();
    const body: AttemptAnswersRequest = { answers, ...(events ? { events } : {}) };
    this.api.keepalive('PUT', LEARN_PATHS.student(this.studentId()).answers(v.attemptId), body);
  }

  /* ------------------------------------------------------------------ one at a time (cursor) */

  /** «التالي»: saves the current question and moves on (no way back). */
  protected async advance(): Promise<void> {
    const v = this.view();
    const it = v?.items[0];
    if (!v || !it || this.advancing()) return;
    this.advancing.set(true);
    try {
      const next = await this.api.next(this.studentId(), v.attemptId, { item: it.itemNo, response: responseToSend(this.responses().get(it.itemNo)) });
      this.dirty.delete(it.itemNo);
      this.saveState.set('saved');
      this.take(next);
      if (next.status !== 'in_progress') await this.showResult();
      else setTimeout(() => document.getElementById(`learn-item-${next.cursor}`)?.scrollIntoView({ block: 'start' }));
    } catch (e) {
      if (errorCode(e) === 'learn_attempt_closed') await this.closed(e);
      else this.saveState.set(isOffline(e) ? 'offline' : 'failed');
    } finally {
      this.advancing.set(false);
    }
  }

  /* ------------------------------------------------------------------ the clock and submitting */

  private onTick(): void {
    if (!this.view() || this.result()) return;
    this.now.set(Date.now());
    const ms = this.left();
    if (ms === null) return;
    const due = warningDue(ms, this.said);
    if (due !== null) {
      for (const m of TIMER_WARNINGS_MIN) if (m >= due) this.said.add(m);
      this.announcement.set(this.i18n.t(due === 1 ? 'portal.learn.attempt.warnLast' : 'portal.learn.attempt.warn', { n: due }));
    }
    if (ms <= 0 && !this.finishing) {
      this.endedByTime.set(true);
      void this.submit();
    }
  }

  protected askSubmit(): void {
    if (this.busy()) return;
    void this.save();
    this.confirmOpen.set(true);
  }

  /** «تسليم الآن» (or the time is over): the last answers, then the attempt; the result as the quiz shows it. */
  protected async submit(): Promise<void> {
    const v = this.view();
    if (!v || this.finishing) return;
    this.finishing = true;
    this.submitting.set(true);
    try {
      await this.save();
      if (this.result()) return;
      const r = await this.api.submit(this.studentId(), v.attemptId);
      this.finish(r);
    } catch (e) {
      this.finishing = false;
      if (errorCode(e) === 'learn_attempt_closed') await this.closed(e);
      else this.closedMessage.set(learnMessage(e));
    } finally {
      this.submitting.set(false);
    }
  }

  /** 409 learn_attempt_closed: the time is over, the saved answers were kept — the result (or why not). */
  private async closed(e: unknown): Promise<void> {
    this.closedMessage.set(learnMessage(e));
    this.endedByTime.set(true);
    await this.showResult();
  }

  /** The result of an attempt that is no longer in progress (submit is idempotent once submitted). */
  private async showResult(): Promise<void> {
    const v = this.view() ?? this.load.data();
    if (!v) return;
    try {
      this.finish(await this.api.submit(this.studentId(), v.attemptId));
    } catch (e) {
      if (e instanceof HttpErrorResponse && errorCode(e) === 'learn_attempt_closed') {
        // a voided attempt: nothing to show but the way back
        this.closedMessage.set(learnMessage(e));
        this.view.set({ ...v, status: 'void', items: [] });
        this.dirty.clear();
        this.watch.leave();
      } else {
        this.closedMessage.set(learnMessage(e));
      }
    }
  }

  private finish(r: AttemptResult): void {
    this.confirmOpen.set(false);
    this.dirty.clear();
    this.watch.leave();
    this.result.set(r);
    setTimeout(() => document.getElementById('learn-result-title')?.focus());
  }
}
